//! Artist banners/backgrounds, which Spotify's public API doesn't provide.
//!
//! Spotify ID -> MusicBrainz ID (via the Spotify link on the MusicBrainz
//! artist entry, an exact match) -> TheAudioDB images. If MusicBrainz has no
//! link, fall back to TheAudioDB's name search, accepting only a single exact
//! name match. Results are cached on disk since they rarely change.

use std::{collections::HashMap, sync::Arc, time::Duration};

use axum::{
    Json,
    extract::{Path, Query, State},
    http::StatusCode,
};
use serde::{Deserialize, Serialize};
use tokio::sync::Mutex;

use crate::{
    disk_cache::DiskCache,
    musicbrainz::{MusicBrainz, is_spotify_id},
};

// Re-check artists we found nothing for, as MusicBrainz/TheAudioDB get updated.
const RETRY_MISSING_AFTER: Duration = Duration::from_secs(7 * 24 * 60 * 60);
const FOREVER: Duration = Duration::from_secs(u64::MAX / 4);

#[derive(Clone, Serialize, Deserialize, Default)]
pub struct ArtistImages {
    /// Wide 1280x720 photos, best first. Empty when nothing was found.
    backgrounds: Vec<String>,
    /// Thin 1000x185 strip.
    banner: Option<String>,
    /// "spotify_link" (exact), "name" (exact name match) or null.
    matched_by: Option<String>,
}

impl ArtistImages {
    fn found(&self) -> bool {
        !self.backgrounds.is_empty() || self.banner.is_some()
    }
}

pub struct ArtistImageService {
    http: reqwest::Client,
    musicbrainz: Arc<MusicBrainz>,
    audiodb_key: String,
    cache: DiskCache<ArtistImages>,
    /// Per-artist locks so concurrent requests (hover prefetch + click) share one lookup.
    in_flight: Mutex<HashMap<String, Arc<Mutex<()>>>>,
}

impl ArtistImageService {
    pub fn new(http: reqwest::Client, musicbrainz: Arc<MusicBrainz>) -> Arc<Self> {
        Arc::new(Self {
            http,
            musicbrainz,
            // "123" is TheAudioDB's public free key.
            audiodb_key: std::env::var("THEAUDIODB_KEY").unwrap_or_else(|_| "123".to_string()),
            cache: DiskCache::load("artist_images.json"),
            in_flight: Mutex::new(HashMap::new()),
        })
    }

    /// Runs the exact MusicBrainz route and the name search concurrently, so a
    /// slow or throttling MusicBrainz doesn't hold the page up. The exact match
    /// wins when available. Also returns whether the result may be cached: a
    /// miss while MusicBrainz was unavailable may not be a real miss.
    async fn lookup(&self, spotify_id: &str, name: Option<&str>) -> reqwest::Result<(ArtistImages, bool)> {
        let exact = async {
            match self.musicbrainz.artist_id(spotify_id, false).await {
                Ok(Some(mbid)) => self.audiodb(&format!("artist-mb.php?i={mbid}"), None).await.map(Some),
                Ok(None) => Ok(Some(ArtistImages::default())),
                Err(e) => {
                    eprintln!("MusicBrainz lookup for {spotify_id} failed, using name search: {e}");
                    Ok(None)
                }
            }
        };
        let by_name = async {
            match name {
                Some(name) => self.audiodb(&format!("search.php?s={}", urlencode(name)), Some(name)).await,
                None => Ok(ArtistImages::default()),
            }
        };
        let (exact, by_name) = tokio::join!(exact, by_name);
        let (exact, by_name) = (exact?, by_name?);
        let checked_exact = exact.is_some();

        if let Some(images) = exact.filter(ArtistImages::found) {
            return Ok((ArtistImages { matched_by: Some("spotify_link".into()), ..images }, true));
        }
        if by_name.found() {
            return Ok((ArtistImages { matched_by: Some("name".into()), ..by_name }, true));
        }
        Ok((ArtistImages::default(), checked_exact))
    }

    /// With `exact_name`, only a single artist with exactly that name counts.
    async fn audiodb(&self, query: &str, exact_name: Option<&str>) -> reqwest::Result<ArtistImages> {
        #[derive(Deserialize)]
        struct Response {
            artists: Option<Vec<HashMap<String, serde_json::Value>>>,
        }

        let url = format!("https://www.theaudiodb.com/api/v1/json/{}/{query}", self.audiodb_key);
        let res: Response = self.http.get(url).send().await?.error_for_status()?.json().await?;
        let mut artists = res.artists.unwrap_or_default();
        if let Some(name) = exact_name {
            artists.retain(|a| field(a, "strArtist").is_some_and(|n| n.eq_ignore_ascii_case(name)));
            if artists.len() != 1 {
                return Ok(ArtistImages::default()); // none, or ambiguous
            }
        }
        let Some(artist) = artists.first() else {
            return Ok(ArtistImages::default());
        };

        let backgrounds = ["strArtistFanart", "strArtistFanart2", "strArtistFanart3", "strArtistFanart4"]
            .iter()
            .filter_map(|key| field(artist, key))
            .collect();
        Ok(ArtistImages { backgrounds, banner: field(artist, "strArtistBanner"), matched_by: None })
    }

    async fn cached(&self, spotify_id: &str) -> Option<ArtistImages> {
        // Found images are kept; misses are re-checked after a while.
        let images = self.cache.get(spotify_id, FOREVER).await?;
        if images.found() { Some(images) } else { self.cache.get(spotify_id, RETRY_MISSING_AFTER).await }
    }
}

fn field(artist: &HashMap<String, serde_json::Value>, key: &str) -> Option<String> {
    artist.get(key)?.as_str().filter(|s| !s.is_empty()).map(str::to_string)
}

fn urlencode(s: &str) -> String {
    s.bytes()
        .map(|b| match b {
            b'A'..=b'Z' | b'a'..=b'z' | b'0'..=b'9' | b'-' | b'_' | b'.' | b'~' => (b as char).to_string(),
            _ => format!("%{b:02X}"),
        })
        .collect()
}

#[derive(Deserialize)]
pub struct ImagesQuery {
    /// Artist name, used for the fallback name search.
    name: Option<String>,
}

/// GET /api/artist/{spotify_id}/images?name=...
pub async fn handler(
    State(service): State<Arc<ArtistImageService>>,
    Path(spotify_id): Path<String>,
    Query(query): Query<ImagesQuery>,
) -> Result<Json<ArtistImages>, StatusCode> {
    // Spotify IDs are 22 base-62 characters; reject anything else up front.
    if !is_spotify_id(&spotify_id) {
        return Err(StatusCode::BAD_REQUEST);
    }

    if let Some(images) = service.cached(&spotify_id).await {
        return Ok(Json(images));
    }

    // Wait for any lookup of this artist already running, then re-check the cache.
    let lock = service.in_flight.lock().await.entry(spotify_id.clone()).or_default().clone();
    let _guard = lock.lock().await;
    if let Some(images) = service.cached(&spotify_id).await {
        return Ok(Json(images));
    }

    let result = service.lookup(&spotify_id, query.name.as_deref()).await;
    service.in_flight.lock().await.remove(&spotify_id);
    let (images, complete) = result.map_err(|e| {
        // Network/upstream trouble: don't cache, so the next visit retries.
        eprintln!("Artist image lookup for {spotify_id} failed: {e}");
        StatusCode::BAD_GATEWAY
    })?;

    if complete {
        service.cache.insert(spotify_id.clone(), images.clone()).await;
    }
    Ok(Json(images))
}
