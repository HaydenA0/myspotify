//! Song credits (producers, writers, performers, engineers) and artist
//! genres from MusicBrainz, which Spotify's public API doesn't provide.
//!
//! Songs are matched exactly by ISRC (the industry ID of a recording).
//! Album tracks from Spotify come without ISRCs, so for albums the ISRCs are
//! read from the matching MusicBrainz release (found by barcode, else by
//! title + artist). Everything is cached on disk.

use std::{sync::Arc, time::Duration};

use axum::{
    Json,
    extract::{Path, Query, State},
    http::StatusCode,
};
use serde::{Deserialize, Serialize};
use serde_json::Value;

use crate::{
    disk_cache::DiskCache,
    musicbrainz::{MusicBrainz, is_spotify_id},
};

const FOREVER: Duration = Duration::from_secs(u64::MAX / 4);
const RETRY_MISSING_AFTER: Duration = Duration::from_secs(30 * 24 * 60 * 60);
const GENRES_MAX_AGE: Duration = Duration::from_secs(30 * 24 * 60 * 60);

#[derive(Clone, Serialize, Deserialize, PartialEq)]
pub struct Credit {
    name: String,
    /// MusicBrainz relationship type: "producer", "writer", "vocal", "mix", …
    role: String,
    /// Details such as "guitar", "background vocals" or "assistant".
    attributes: Vec<String>,
}

#[derive(Clone, Serialize, Deserialize, Default)]
pub struct TrackCredits {
    found: bool,
    credits: Vec<Credit>,
    /// The songwriter lookup failed; the rest is shown but not cached.
    #[serde(default)]
    partial: bool,
}

#[derive(Clone, Serialize, Deserialize, Default)]
pub struct AlbumTrack {
    title: String,
    isrc: Option<String>,
}

#[derive(Clone, Serialize, Deserialize, Default)]
pub struct AlbumIsrcs {
    found: bool,
    tracks: Vec<AlbumTrack>,
}

pub struct CreditsService {
    musicbrainz: Arc<MusicBrainz>,
    tracks: DiskCache<TrackCredits>,
    albums: DiskCache<AlbumIsrcs>,
    genres: DiskCache<Vec<String>>,
}

impl CreditsService {
    pub fn new(musicbrainz: Arc<MusicBrainz>) -> Arc<Self> {
        Arc::new(Self {
            musicbrainz,
            tracks: DiskCache::load("credits_tracks.json"),
            albums: DiskCache::load("credits_album_isrcs.json"),
            genres: DiskCache::load("artist_genres.json"),
        })
    }

    async fn track_credits(&self, isrc: &str) -> reqwest::Result<TrackCredits> {
        let mb = &self.musicbrainz;
        let Some(result) = mb.get(&format!("isrc/{isrc}"), &[("inc", "artist-rels+work-rels")], true).await? else {
            return Ok(TrackCredits::default());
        };
        // Several recordings can share an ISRC; the best-documented one wins.
        let artist_rels = |r: &Value| r["relations"].as_array().map_or(0, |rels| rels.iter().filter(|x| x["artist"].is_object()).count());
        let Some(recording) = result["recordings"].as_array().and_then(|recs| recs.iter().max_by_key(|r| artist_rels(r))) else {
            return Ok(TrackCredits::default());
        };

        let mut credits = Vec::new();
        collect_artist_credits(&recording["relations"], &mut credits);

        // Songwriters are credited on the "work" (the composition), not the recording.
        let work_id = recording["relations"]
            .as_array()
            .and_then(|rels| rels.iter().find_map(|r| r["work"]["id"].as_str()))
            .map(str::to_string);
        let mut partial = false;
        if let Some(work_id) = work_id {
            match mb.get(&format!("work/{work_id}"), &[("inc", "artist-rels")], true).await {
                Ok(Some(work)) => collect_artist_credits(&work["relations"], &mut credits),
                Ok(None) => {}
                Err(e) => {
                    eprintln!("Songwriter lookup for {isrc} failed: {e}");
                    partial = true;
                }
            }
        }
        Ok(TrackCredits { found: true, credits, partial })
    }

    async fn album_isrcs(&self, q: &AlbumQuery) -> reqwest::Result<AlbumIsrcs> {
        let mb = &self.musicbrainz;
        let mut release_id = None;

        // Barcodes are stored with and without leading zeros; try both.
        if let Some(upc) = q.upc.as_deref().filter(|u| u.bytes().all(|b| b.is_ascii_digit())) {
            let trimmed = upc.trim_start_matches('0');
            let query = format!("barcode:{upc} OR barcode:{trimmed} OR barcode:0{trimmed}");
            if let Some(found) = mb.get("release", &[("query", &query), ("limit", "1")], true).await? {
                release_id = found["releases"][0]["id"].as_str().map(str::to_string);
            }
        }
        // Otherwise an exact title match by the same artist, preferring the same track count.
        if release_id.is_none() {
            if let (Some(title), Some(artist)) = (q.title.as_deref(), q.artist.as_deref()) {
                let query = format!("release:\"{}\" AND artist:\"{}\"", lucene_escape(title), lucene_escape(artist));
                if let Some(found) = mb.get("release", &[("query", &query), ("limit", "10")], true).await? {
                    let releases = found["releases"].as_array().cloned().unwrap_or_default();
                    let exact: Vec<_> =
                        releases.iter().filter(|r| r["title"].as_str().is_some_and(|t| t.eq_ignore_ascii_case(title))).collect();
                    let best = exact
                        .iter()
                        .find(|r| q.tracks.is_some_and(|n| r["track-count"].as_u64() == Some(n)))
                        .or(exact.first());
                    release_id = best.and_then(|r| r["id"].as_str()).map(str::to_string);
                }
            }
        }
        let Some(release_id) = release_id else { return Ok(AlbumIsrcs::default()) };

        let Some(release) = mb.get(&format!("release/{release_id}"), &[("inc", "recordings+isrcs")], true).await? else {
            return Ok(AlbumIsrcs::default());
        };
        let tracks = release["media"]
            .as_array()
            .into_iter()
            .flatten()
            .flat_map(|m| m["tracks"].as_array().cloned().unwrap_or_default())
            .map(|t| AlbumTrack {
                title: t["title"].as_str().unwrap_or_default().to_string(),
                isrc: t["recording"]["isrcs"][0].as_str().map(str::to_string),
            })
            .collect();
        Ok(AlbumIsrcs { found: true, tracks })
    }

    async fn artist_genres(&self, spotify_id: &str) -> reqwest::Result<Vec<String>> {
        let Some(mbid) = self.musicbrainz.artist_id(spotify_id, true).await? else { return Ok(Vec::new()) };
        let Some(artist) = self.musicbrainz.get(&format!("artist/{mbid}"), &[("inc", "genres")], true).await? else {
            return Ok(Vec::new());
        };
        let mut genres: Vec<(u64, String)> = artist["genres"]
            .as_array()
            .into_iter()
            .flatten()
            .filter_map(|g| Some((g["count"].as_u64().unwrap_or(0), g["name"].as_str()?.to_string())))
            .collect();
        genres.sort_by(|a, b| b.0.cmp(&a.0)); // most-voted first
        Ok(genres.into_iter().take(8).map(|(_, name)| name).collect())
    }
}

fn collect_artist_credits(relations: &Value, out: &mut Vec<Credit>) {
    for rel in relations.as_array().into_iter().flatten() {
        let (Some(name), Some(role)) = (rel["artist"]["name"].as_str(), rel["type"].as_str()) else { continue };
        let attributes = rel["attributes"]
            .as_array()
            .into_iter()
            .flatten()
            .filter_map(|a| a.as_str().map(str::to_string))
            .collect();
        let credit = Credit { name: name.to_string(), role: role.to_string(), attributes };
        if !out.contains(&credit) {
            out.push(credit);
        }
    }
}

fn lucene_escape(s: &str) -> String {
    s.chars().filter(|c| *c != '"' && *c != '\\').collect()
}

fn upstream_error(what: &str) -> impl FnOnce(reqwest::Error) -> StatusCode + '_ {
    move |e| {
        // Network/upstream trouble: not cached, so the next request retries.
        eprintln!("{what} failed: {e}");
        StatusCode::BAD_GATEWAY
    }
}

/// GET /api/credits/isrc/{isrc}
pub async fn track_handler(
    State(service): State<Arc<CreditsService>>,
    Path(isrc): Path<String>,
) -> Result<Json<TrackCredits>, StatusCode> {
    // ISRCs are 12 letters/digits.
    if isrc.len() != 12 || !isrc.bytes().all(|b| b.is_ascii_alphanumeric()) {
        return Err(StatusCode::BAD_REQUEST);
    }
    let isrc = isrc.to_ascii_uppercase();
    if let Some(c) = service.tracks.get(&isrc, FOREVER).await.filter(|c| c.found) {
        return Ok(Json(c));
    }
    if let Some(c) = service.tracks.get(&isrc, RETRY_MISSING_AFTER).await {
        return Ok(Json(c));
    }
    let credits = service.track_credits(&isrc).await.map_err(upstream_error("Credits lookup"))?;
    if !credits.partial {
        service.tracks.insert(isrc, credits.clone()).await;
    }
    Ok(Json(credits))
}

#[derive(Deserialize)]
pub struct AlbumQuery {
    upc: Option<String>,
    title: Option<String>,
    artist: Option<String>,
    tracks: Option<u64>,
}

/// GET /api/credits/album-isrcs?upc=…&title=…&artist=…&tracks=…
pub async fn album_handler(
    State(service): State<Arc<CreditsService>>,
    Query(query): Query<AlbumQuery>,
) -> Result<Json<AlbumIsrcs>, StatusCode> {
    let key = format!(
        "{}|{}|{}",
        query.upc.as_deref().unwrap_or(""),
        query.title.as_deref().unwrap_or(""),
        query.artist.as_deref().unwrap_or("")
    );
    if let Some(a) = service.albums.get(&key, FOREVER).await.filter(|a| a.found) {
        return Ok(Json(a));
    }
    if let Some(a) = service.albums.get(&key, RETRY_MISSING_AFTER).await {
        return Ok(Json(a));
    }
    let album = service.album_isrcs(&query).await.map_err(upstream_error("Album lookup"))?;
    service.albums.insert(key, album.clone()).await;
    Ok(Json(album))
}

/// GET /api/artist/{spotify_id}/genres
pub async fn genres_handler(
    State(service): State<Arc<CreditsService>>,
    Path(spotify_id): Path<String>,
) -> Result<Json<Vec<String>>, StatusCode> {
    if !is_spotify_id(&spotify_id) {
        return Err(StatusCode::BAD_REQUEST);
    }
    if let Some(g) = service.genres.get(&spotify_id, GENRES_MAX_AGE).await {
        return Ok(Json(g));
    }
    let genres = service.artist_genres(&spotify_id).await.map_err(upstream_error("Genre lookup"))?;
    service.genres.insert(spotify_id, genres.clone()).await;
    Ok(Json(genres))
}
