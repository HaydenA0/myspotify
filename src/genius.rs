//! What Genius says about songs and albums: a song's "about" text and its
//! line annotations, an album's "about" text. Through Genius's official API,
//! with a client access token in .env (GENIUS_TOKEN, made at
//! https://genius.com/api-clients). Only the song / album name and artist
//! are sent. Cached on disk, so each is asked once.

use std::{sync::Arc, time::Duration};

use axum::{
    Json,
    extract::{Query, State},
    http::StatusCode,
};
use serde::{Deserialize, Serialize};
use serde_json::Value;

use crate::disk_cache::DiskCache;

const FOREVER: Duration = Duration::from_secs(u64::MAX / 4);
const RETRY_MISSING_AFTER: Duration = Duration::from_secs(7 * 24 * 60 * 60);
const API: &str = "https://api.genius.com";

#[derive(Clone, Serialize, Deserialize, Default)]
pub struct Annotation {
    /// The lyric it explains (may span several lines, joined with "\n").
    fragment: String,
    body: String,
}

#[derive(Clone, Serialize, Deserialize, Default)]
pub struct About {
    found: bool,
    title: Option<String>,
    url: Option<String>,
    about: Option<String>,
    /// Songs only.
    #[serde(default)]
    annotations: Vec<Annotation>,
}

pub struct GeniusService {
    http: reqwest::Client,
    token: Option<String>,
    songs: DiskCache<About>,
    albums: DiskCache<About>,
}

impl GeniusService {
    pub fn new(http: reqwest::Client) -> Arc<Self> {
        let token = std::env::var("GENIUS_TOKEN").ok().filter(|t| !t.trim().is_empty());
        if token.is_none() {
            eprintln!("Genius: no GENIUS_TOKEN in .env, so no song notes");
        }
        Arc::new(Self { http, token, songs: DiskCache::load("genius_songs.json"), albums: DiskCache::load("genius_albums.json") })
    }

    async fn get(&self, path: &str, query: &[(&str, &str)]) -> reqwest::Result<Value> {
        let token = self.token.as_deref().unwrap_or_default();
        let body: Value = self
            .http
            .get(format!("{API}{path}"))
            .bearer_auth(token)
            .query(query)
            .query(&[("text_format", "plain")])
            .send()
            .await?
            .error_for_status()?
            .json()
            .await?;
        Ok(body["response"].clone())
    }

    /// The Genius song for this title and artist: the first search hit whose
    /// artist matches (so a same-named song by someone else isn't used).
    async fn find_song(&self, title: &str, artist: &str) -> reqwest::Result<Option<u64>> {
        let found = self.get("/search", &[("q", &format!("{title} {artist}"))]).await?;
        let (title, artist) = (simple(title), simple(artist));
        let hits = found["hits"].as_array().cloned().unwrap_or_default();
        let by_artist = |h: &&Value| {
            let r = &h["result"];
            let names = simple(r["artist_names"].as_str().or(r["primary_artist"]["name"].as_str()).unwrap_or(""));
            names.contains(&artist) || (!names.is_empty() && artist.contains(&names))
        };
        let titled = |h: &&Value| {
            let t = simple(h["result"]["title"].as_str().unwrap_or(""));
            t == title || t.starts_with(&title) || title.starts_with(&t)
        };
        Ok(hits
            .iter()
            .filter(|h| h["type"] == "song")
            .filter(by_artist)
            .find(titled)
            .and_then(|h| h["result"]["id"].as_u64()))
    }

    async fn song(&self, q: &SongQuery) -> reqwest::Result<About> {
        let Some(id) = self.find_song(&q.title, &q.artist).await? else { return Ok(About::default()) };
        let song = &self.get(&format!("/songs/{id}"), &[]).await?["song"];

        let mut annotations = Vec::new();
        for page in 1..=5 {
            let id = id.to_string();
            let page_s = page.to_string();
            let found = self.get("/referents", &[("song_id", &id), ("per_page", "50"), ("page", &page_s)]).await?;
            let referents = found["referents"].as_array().cloned().unwrap_or_default();
            for r in &referents {
                let fragment = r["fragment"].as_str().unwrap_or("").trim();
                let body = r["annotations"][0]["body"]["plain"].as_str().unwrap_or("").trim();
                if !fragment.is_empty() && !body.is_empty() && body != "?" {
                    annotations.push(Annotation { fragment: fragment.to_string(), body: body.to_string() });
                }
            }
            if referents.len() < 50 {
                break;
            }
        }

        Ok(About {
            found: true,
            title: song["full_title"].as_str().map(str::to_string),
            url: song["url"].as_str().map(str::to_string),
            about: plain(&song["description"]["plain"]),
            annotations,
        })
    }

    /// The album, found through one of its songs (search finds songs, not
    /// albums), checked by name.
    async fn album(&self, q: &AlbumQuery) -> reqwest::Result<About> {
        let Some(song_id) = self.find_song(&q.track, &q.artist).await? else { return Ok(About::default()) };
        let song = &self.get(&format!("/songs/{song_id}"), &[]).await?["song"];
        let album_name = simple(song["album"]["name"].as_str().unwrap_or(""));
        let want = simple(&q.name);
        let same = !album_name.is_empty() && (album_name == want || album_name.starts_with(&want) || want.starts_with(&album_name));
        let Some(id) = song["album"]["id"].as_u64().filter(|_| same) else { return Ok(About::default()) };
        let album = &self.get(&format!("/albums/{id}"), &[]).await?["album"];
        Ok(About {
            found: true,
            title: album["full_title"].as_str().or(album["name"].as_str()).map(str::to_string),
            url: album["url"].as_str().map(str::to_string),
            about: plain(&album["description_annotation"]["annotations"][0]["body"]["plain"]),
            annotations: Vec::new(),
        })
    }
}

/// Genius writes "?" for "nothing written yet".
fn plain(v: &Value) -> Option<String> {
    v.as_str().map(str::trim).filter(|s| !s.is_empty() && *s != "?").map(str::to_string)
}

/// Lowercase letters and digits only, for comparing names.
fn simple(s: &str) -> String {
    s.to_lowercase().chars().filter(|c| c.is_alphanumeric()).collect()
}

#[derive(Deserialize)]
pub struct SongQuery {
    title: String,
    artist: String,
}

#[derive(Deserialize)]
pub struct AlbumQuery {
    name: String,
    artist: String,
    /// One of its songs, to find it by.
    track: String,
}

async fn cached<F: Future<Output = reqwest::Result<About>>>(
    cache: &DiskCache<About>,
    key: String,
    lookup: F,
) -> Result<Json<About>, StatusCode> {
    if let Some(a) = cache.get(&key, FOREVER).await.filter(|a| a.found) {
        return Ok(Json(a));
    }
    if let Some(a) = cache.get(&key, RETRY_MISSING_AFTER).await {
        return Ok(Json(a));
    }
    let about = lookup.await.map_err(|e| {
        eprintln!("Genius lookup failed: {e}");
        StatusCode::BAD_GATEWAY
    })?;
    cache.insert(key, about.clone()).await;
    Ok(Json(about))
}

/// GET /api/genius/song?title=…&artist=…
pub async fn song_handler(
    State(service): State<Arc<GeniusService>>,
    Query(q): Query<SongQuery>,
) -> Result<Json<About>, StatusCode> {
    if service.token.is_none() {
        return Err(StatusCode::SERVICE_UNAVAILABLE);
    }
    let key = format!("{}|{}", q.title, q.artist);
    cached(&service.songs, key, service.song(&q)).await
}

/// GET /api/genius/album?name=…&artist=…&track=…
pub async fn album_handler(
    State(service): State<Arc<GeniusService>>,
    Query(q): Query<AlbumQuery>,
) -> Result<Json<About>, StatusCode> {
    if service.token.is_none() {
        return Err(StatusCode::SERVICE_UNAVAILABLE);
    }
    let key = format!("{}|{}", q.name, q.artist);
    cached(&service.albums, key, service.album(&q)).await
}
