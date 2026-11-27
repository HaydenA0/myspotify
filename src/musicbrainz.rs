//! Shared MusicBrainz client: one rate limit (~1 request/second, which
//! MusicBrainz asks of every client) for everything that uses it.

use std::{
    sync::Arc,
    time::{Duration, Instant},
};

use reqwest::StatusCode;
use serde_json::Value;
use tokio::sync::Mutex;

use crate::disk_cache::DiskCache;

const INTERVAL: Duration = Duration::from_millis(1100);
const FOREVER: Duration = Duration::from_secs(u64::MAX / 4);

pub struct MusicBrainz {
    http: reqwest::Client,
    last_call: Mutex<Option<Instant>>,
    /// Spotify artist ID -> MusicBrainz artist ID ("" = no MusicBrainz entry links to it).
    artist_ids: DiskCache<String>,
}

impl MusicBrainz {
    pub fn new(http: reqwest::Client) -> Arc<Self> {
        Arc::new(Self { http, last_call: Mutex::new(None), artist_ids: DiskCache::load("musicbrainz_artist_ids.json") })
    }

    /// GET a MusicBrainz web-service path as JSON; None on 404. With
    /// `patient`, a "busy, slow down" 503 is retried with growing pauses.
    pub async fn get(&self, path: &str, query: &[(&str, &str)], patient: bool) -> reqwest::Result<Option<Value>> {
        let mut attempt = 0;
        loop {
            {
                let mut last = self.last_call.lock().await;
                if let Some(at) = *last {
                    tokio::time::sleep(INTERVAL.saturating_sub(at.elapsed())).await;
                }
                *last = Some(Instant::now());
            }
            let res = self
                .http
                .get(format!("https://musicbrainz.org/ws/2/{path}"))
                .query(query)
                .query(&[("fmt", "json")])
                .send()
                .await?;
            match res.status() {
                StatusCode::NOT_FOUND => return Ok(None),
                StatusCode::SERVICE_UNAVAILABLE if patient && attempt < 4 => {
                    attempt += 1;
                    tokio::time::sleep(Duration::from_secs(2 * attempt)).await;
                }
                _ => return Ok(Some(res.error_for_status()?.json().await?)),
            }
        }
    }

    /// The MusicBrainz artist linking to this Spotify artist (an exact match).
    pub async fn artist_id(&self, spotify_id: &str, patient: bool) -> reqwest::Result<Option<String>> {
        if let Some(id) = self.artist_ids.get(spotify_id, FOREVER).await {
            return Ok(Some(id).filter(|id| !id.is_empty()));
        }
        let resource = format!("https://open.spotify.com/artist/{spotify_id}");
        let entry = self.get("url", &[("resource", &resource), ("inc", "artist-rels")], patient).await?;
        let id = entry
            .as_ref()
            .and_then(|e| e["relations"].as_array())
            .and_then(|rels| rels.iter().find_map(|r| r["artist"]["id"].as_str()))
            .map(str::to_string);
        self.artist_ids.insert(spotify_id.to_string(), id.clone().unwrap_or_default()).await;
        Ok(id)
    }
}

pub fn is_spotify_id(id: &str) -> bool {
    id.len() == 22 && id.bytes().all(|b| b.is_ascii_alphanumeric())
}
