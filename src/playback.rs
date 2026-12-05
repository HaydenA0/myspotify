//! A librespot Spotify session on the server, for Spotify's own lyrics, which
//! the Web API doesn't offer. (Playing through librespot isn't possible for
//! this account: Spotify refuses its audio keys, see `start`. Monthly
//! listeners were tried too; Spotify refuses that request for this session
//! with 403 "Client/request not allowed".)
//!
//! This is an unofficial client (librespot, Spotify's private endpoints), for
//! personal use. It signs in once under Spotify's desktop client identity (the
//! one librespot streams with); Spotify then hands back a reusable credential
//! that librespot keeps in the cache folder, so later starts need no sign-in.

use std::{
    path::PathBuf,
    sync::{
        Arc,
        atomic::{AtomicU32, Ordering},
    },
    time::Duration,
};

use axum::{
    Json,
    extract::{Path, State},
    http::StatusCode,
};
use base64::{Engine as _, engine::general_purpose::URL_SAFE_NO_PAD};
use librespot_core::{Session, SpotifyId, authentication::Credentials, cache::Cache, config::SessionConfig};

use crate::disk_cache::DiskCache;

/// Lyrics don't change: kept for good. A song with none is asked again after a week.
const LYRICS_FOREVER: Duration = Duration::from_secs(u64::MAX / 4);
const RETRY_NO_LYRICS_AFTER: Duration = Duration::from_secs(7 * 24 * 60 * 60);
use rand::RngCore;
use serde::Serialize;
use serde_json::Value;
use sha2::{Digest, Sha256};
use tokio::{
    io::{AsyncReadExt, AsyncWriteExt},
    net::TcpListener,
    sync::Mutex,
};


/// Names the session's device id (it doesn't appear as a player).
pub const DEVICE_NAME: &str = "myspotify";
/// Spotify's desktop client identity, the one librespot streams with, and the
/// loopback redirect it accepts.
const PLAYBACK_CLIENT_ID: &str = "65b708073fc0480ea92a077233ca87bd";
const REDIRECT_PORT: u16 = 8898;
const REDIRECT_URI: &str = "http://127.0.0.1:8898/login";

#[derive(Clone, Serialize)]
#[serde(tag = "status", rename_all = "snake_case")]
pub enum Status {
    /// No saved credential: sign in once.
    NeedsLogin,
    /// Waiting for the browser sign-in to come back.
    LoggingIn,
    Connecting,
    Ready { device_name: String },
    Failed { error: String },
}

struct Engine {
    session: Session,
}

pub struct PlaybackService {
    http: reqwest::Client,
    dir: PathBuf,
    status: Mutex<Status>,
    engine: Mutex<Option<Engine>>,
    failures: AtomicU32, // sign-in attempts failed in a row (for the retry wait)
    /// Spotify's lyrics by track id (null: it has none), so they show offline too.
    lyrics: DiskCache<Value>,
}

impl PlaybackService {
    pub fn new(http: reqwest::Client) -> Arc<Self> {
        let service = Arc::new(Self {
            http,
            dir: PathBuf::from("cache/playback"),
            status: Mutex::new(Status::NeedsLogin),
            engine: Mutex::new(None),
            failures: AtomicU32::new(0),
            lyrics: DiskCache::load("spotify_lyrics.json"),
        });
        // Signed in before: connect with the saved credential straight away.
        if let Some(credentials) = service.cache().and_then(|c| c.credentials()) {
            tokio::spawn(Arc::clone(&service).start(credentials));
        }
        service
    }

    /// The saved credential, under cache/playback.
    fn cache(&self) -> Option<Cache> {
        Cache::new(Some(&self.dir), None, None, None)
            .inspect_err(|e| eprintln!("Couldn't open the playback cache: {e}"))
            .ok()
    }

    async fn set_status(&self, status: Status) {
        *self.status.lock().await = status;
    }

    /// Connects a librespot session, used for Spotify's own lyrics.
    ///
    /// It doesn't join Spotify Connect as a player: Spotify refuses librespot
    /// the audio keys for newer accounts (every song fails with "error audio
    /// key 0 1"; librespot issue #1649), so it would be a silent speaker.
    /// When the connection drops, it reconnects with the saved credential.
    async fn start(self: Arc<Self>, credentials: Credentials) {
        self.set_status(Status::Connecting).await;
        let Some(cache) = self.cache() else {
            return self.set_status(Status::Failed { error: "couldn't open the cache folder".into() }).await;
        };
        let device_id = hex::encode(Sha256::digest(DEVICE_NAME.as_bytes()))[..40].to_string();
        let session = Session::new(SessionConfig { device_id, ..SessionConfig::default() }, Some(cache));
        // Signs in and saves the reusable credential. Given up on after a
        // while: on a network that's half there (e.g. just after waking up),
        // connecting can otherwise hang for good, leaving it "connecting".
        let connected = match tokio::time::timeout(Duration::from_secs(30), session.connect(credentials, true)).await {
            Ok(result) => result.map_err(|e| e.to_string()),
            Err(_) => Err("timed out".to_string()),
        };
        if let Err(e) = connected {
            eprintln!("Spotify session sign-in failed: {e}");
            // With a saved credential, a failure is almost always the network
            // (e.g. the computer just started or woke up): try again shortly,
            // backing off to every 5 minutes, instead of asking to sign in.
            let Some(saved) = self.cache().and_then(|c| c.credentials()) else {
                return self.set_status(Status::NeedsLogin).await;
            };
            let failures = self.failures.fetch_add(1, Ordering::SeqCst) + 1;
            let wait = (10 * 2u64.pow(failures.min(5) - 1)).min(300);
            eprintln!("Spotify session: trying again in {wait} s");
            tokio::time::sleep(Duration::from_secs(wait)).await;
            return Box::pin(Arc::clone(&self).start(saved)).await;
        }
        self.failures.store(0, Ordering::SeqCst);
        *self.engine.lock().await = Some(Engine { session: session.clone() });
        self.set_status(Status::Ready { device_name: DEVICE_NAME.into() }).await;
        println!("Spotify session connected (lyrics)");

        // Reconnect when the session ends.
        while !session.is_invalid() {
            tokio::time::sleep(Duration::from_secs(10)).await;
        }
        *self.engine.lock().await = None;
        eprintln!("Spotify session ended; reconnecting shortly");
        self.set_status(Status::Connecting).await;
        tokio::time::sleep(Duration::from_secs(5)).await;
        match self.cache().and_then(|c| c.credentials()) {
            Some(credentials) => Box::pin(Arc::clone(&self).start(credentials)).await,
            None => self.set_status(Status::NeedsLogin).await,
        }
    }

    async fn session(&self) -> Option<Session> {
        self.engine.lock().await.as_ref().map(|e| e.session.clone())
    }

    /// Starts the one-time sign-in: returns Spotify's authorize URL and waits
    /// (in the background) for its redirect on the loopback port.
    async fn begin_login(self: &Arc<Self>) -> Result<String, String> {
        let listener = TcpListener::bind(("127.0.0.1", REDIRECT_PORT))
            .await
            .map_err(|e| format!("port {REDIRECT_PORT} is busy ({e}); is a sign-in already open?"))?;
        let mut bytes = [0u8; 48];
        rand::thread_rng().fill_bytes(&mut bytes);
        let verifier = URL_SAFE_NO_PAD.encode(bytes);
        let challenge = URL_SAFE_NO_PAD.encode(Sha256::digest(verifier.as_bytes()));
        let url = format!(
            "https://accounts.spotify.com/authorize?client_id={PLAYBACK_CLIENT_ID}&response_type=code&redirect_uri={}&code_challenge_method=S256&code_challenge={challenge}&scope=streaming",
            urlencode(REDIRECT_URI)
        );
        self.set_status(Status::LoggingIn).await;
        let service = Arc::clone(self);
        tokio::spawn(async move {
            match service.finish_login(listener, &verifier).await {
                Ok(token) => service.start(Credentials::with_access_token(token)).await,
                Err(error) => {
                    eprintln!("Player sign-in failed: {error}");
                    service.set_status(Status::Failed { error }).await;
                }
            }
        });
        Ok(url)
    }

    /// Takes Spotify's redirect (one request), thanks the browser, and trades
    /// the code for an access token.
    async fn finish_login(&self, listener: TcpListener, verifier: &str) -> Result<String, String> {
        let wait = tokio::time::timeout(Duration::from_secs(300), listener.accept());
        let (mut stream, _) = wait.await.map_err(|_| "sign-in timed out".to_string())?.map_err(|e| e.to_string())?;
        let mut buf = vec![0u8; 8192];
        let n = stream.read(&mut buf).await.map_err(|e| e.to_string())?;
        let request = String::from_utf8_lossy(&buf[..n]);
        let path = request.split_whitespace().nth(1).unwrap_or("");
        let code = path
            .split_once('?')
            .map(|(_, q)| q)
            .unwrap_or("")
            .split('&')
            .find_map(|kv| kv.strip_prefix("code="))
            .map(str::to_string);
        let page = if code.is_some() {
            "<h2 style='font-family:sans-serif'>myspotify's player is signed in. You can close this tab.</h2>"
        } else {
            "<h2 style='font-family:sans-serif'>Sign-in was cancelled. You can close this tab.</h2>"
        };
        let reply = format!("HTTP/1.1 200 OK\r\nContent-Type: text/html; charset=utf-8\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{page}", page.len());
        let _ = stream.write_all(reply.as_bytes()).await;
        let code = code.ok_or("sign-in was cancelled")?;

        let res: Value = self
            .http
            .post("https://accounts.spotify.com/api/token")
            .form(&[
                ("grant_type", "authorization_code"),
                ("code", &code),
                ("redirect_uri", REDIRECT_URI),
                ("client_id", PLAYBACK_CLIENT_ID),
                ("code_verifier", verifier),
            ])
            .send()
            .await
            .map_err(|e| e.to_string())?
            .json()
            .await
            .map_err(|e| e.to_string())?;
        res["access_token"].as_str().map(str::to_string).ok_or_else(|| format!("no token: {res}"))
    }

    /// Spotify's own lyrics for a track (JSON as Spotify sends it), or None.
    /// Saved on disk, so songs heard before have lyrics with no internet.
    async fn lyrics(&self, track_id: &str) -> Result<Option<Value>, String> {
        if let Some(saved) = self.lyrics.get(track_id, LYRICS_FOREVER).await.filter(|l| !l.is_null()) {
            return Ok(Some(saved));
        }
        if let Some(Value::Null) = self.lyrics.get(track_id, RETRY_NO_LYRICS_AFTER).await {
            return Ok(None);
        }
        let session = self.session().await.ok_or("the player isn't connected")?;
        SpotifyId::from_base62(track_id).map_err(|e| e.to_string())?; // valid id
        let endpoint = format!("/color-lyrics/v2/track/{track_id}?format=json&vocalRemoval=false&market=from_token");
        let found = match session.spclient().request_as_json(&reqwest::Method::GET, &endpoint, None, None).await {
            Ok(bytes) => serde_json::from_slice::<Value>(&bytes).ok(),
            Err(e) if e.kind == librespot_core::error::ErrorKind::NotFound => None,
            Err(e) => return Err(e.to_string()), // e.g. offline: not saved as "none"
        };
        self.lyrics.insert(track_id.to_string(), found.clone().unwrap_or(Value::Null)).await;
        Ok(found)
    }
}

fn urlencode(s: &str) -> String {
    s.bytes()
        .map(|b| match b {
            b'A'..=b'Z' | b'a'..=b'z' | b'0'..=b'9' | b'-' | b'_' | b'.' | b'~' => (b as char).to_string(),
            _ => format!("%{b:02X}"),
        })
        .collect()
}

fn valid_id(id: &str) -> bool {
    id.len() == 22 && id.bytes().all(|b| b.is_ascii_alphanumeric())
}

/// GET /api/playback/status
pub async fn status_handler(State(s): State<Arc<PlaybackService>>) -> Json<Status> {
    Json(s.status.lock().await.clone())
}

/// POST /api/playback/login -> { url } to open in the browser.
pub async fn login_handler(State(s): State<Arc<PlaybackService>>) -> Result<Json<Value>, (StatusCode, String)> {
    s.begin_login().await.map(|url| Json(serde_json::json!({ "url": url }))).map_err(|e| (StatusCode::CONFLICT, e))
}

/// GET /api/playback/lyrics/{track_id}: Spotify's lyrics JSON, 404 if none,
/// 503 if the player isn't connected.
pub async fn lyrics_handler(State(s): State<Arc<PlaybackService>>, Path(id): Path<String>) -> Result<Json<Value>, StatusCode> {
    if !valid_id(&id) {
        return Err(StatusCode::BAD_REQUEST);
    }
    match s.lyrics(&id).await {
        Ok(Some(json)) => Ok(Json(json)),
        Ok(None) => Err(StatusCode::NOT_FOUND),
        Err(e) => {
            eprintln!("Spotify lyrics for {id}: {e}");
            Err(StatusCode::SERVICE_UNAVAILABLE)
        }
    }
}
