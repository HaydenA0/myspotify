//! Song lyrics from LRCLIB (lrclib.net), a free, open lyrics database with
//! time-synced lyrics. Proxied so lookups are cached on disk and the app
//! identifies itself, as LRCLIB asks.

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

#[derive(Clone, Serialize, Deserialize, Default)]
pub struct Lyrics {
    found: bool,
    instrumental: bool,
    /// LRC text: "[mm:ss.xx] line" per line.
    synced: Option<String>,
    plain: Option<String>,
}

pub struct LyricsService {
    http: reqwest::Client,
    cache: DiskCache<Lyrics>,
}

impl LyricsService {
    pub fn new(http: reqwest::Client) -> Arc<Self> {
        Arc::new(Self { http, cache: DiskCache::load("lyrics.json") })
    }

    async fn lookup(&self, q: &LyricsQuery) -> reqwest::Result<Lyrics> {
        // Exact match first (title, artist, album, duration within ~2s)...
        let mut params = vec![("track_name", q.track.clone()), ("artist_name", q.artist.clone())];
        if let Some(album) = &q.album {
            params.push(("album_name", album.clone()));
        }
        if let Some(duration) = q.duration {
            params.push(("duration", duration.to_string()));
        }
        let res = self.http.get("https://lrclib.net/api/get").query(&params).send().await?;
        if res.status().is_success() {
            let hit: Value = res.json().await?;
            return Ok(to_lyrics(&hit));
        }

        // ...else search by title and artist (album names often differ), keeping
        // results of about the same length, synced ones first.
        let hits: Vec<Value> = self
            .http
            .get("https://lrclib.net/api/search")
            .query(&[("track_name", &q.track), ("artist_name", &q.artist)])
            .send()
            .await?
            .error_for_status()?
            .json()
            .await?;
        let close = |h: &&Value| match (q.duration, h["duration"].as_f64()) {
            (Some(want), Some(got)) => (want as f64 - got).abs() <= 3.0,
            _ => true,
        };
        let best = hits
            .iter()
            .filter(close)
            .find(|h| h["syncedLyrics"].is_string())
            .or_else(|| hits.iter().filter(close).find(|h| h["plainLyrics"].is_string() || h["instrumental"] == true));
        Ok(best.map(to_lyrics).unwrap_or_default())
    }
}

fn to_lyrics(hit: &Value) -> Lyrics {
    let text = |key: &str| hit[key].as_str().filter(|s| !s.trim().is_empty()).map(str::to_string);
    Lyrics {
        found: true,
        instrumental: hit["instrumental"] == true,
        synced: text("syncedLyrics"),
        plain: text("plainLyrics"),
    }
}

#[derive(Deserialize)]
pub struct LyricsQuery {
    track: String,
    artist: String,
    album: Option<String>,
    /// Seconds.
    duration: Option<u64>,
}

/// GET /api/lyrics?track=…&artist=…&album=…&duration=…
pub async fn handler(
    State(service): State<Arc<LyricsService>>,
    Query(q): Query<LyricsQuery>,
) -> Result<Json<Lyrics>, StatusCode> {
    if q.track.is_empty() || q.artist.is_empty() {
        return Err(StatusCode::BAD_REQUEST);
    }
    let key = format!("{}|{}|{}|{}", q.track, q.artist, q.album.as_deref().unwrap_or(""), q.duration.unwrap_or(0));
    if let Some(l) = service.cache.get(&key, FOREVER).await.filter(|l| l.found) {
        return Ok(Json(l));
    }
    if let Some(l) = service.cache.get(&key, RETRY_MISSING_AFTER).await {
        return Ok(Json(l));
    }
    let lyrics = service.lookup(&q).await.map_err(|e| {
        eprintln!("Lyrics lookup failed: {e}");
        StatusCode::BAD_GATEWAY
    })?;
    service.cache.insert(key, lyrics.clone()).await;
    Ok(Json(lyrics))
}
