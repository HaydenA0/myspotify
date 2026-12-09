//! The app's direct line to Soloist on this computer, through Soloist's local
//! WebSocket API, without going through Spotify's servers. The window gets
//! Soloist's playback state pushed the moment it changes, and play/pause,
//! skip, seek and repeat go straight to it. So it stays in sync and keeps
//! working when the internet drops (Soloist plays from its cache meanwhile).
//! Starting a playlist or album at a given song still goes through the Web API.
//! https://developer.spotify.com/documentation/soloist/reference/websocket-api

use std::{
    convert::Infallible,
    path::PathBuf,
    sync::{
        Arc,
        atomic::{AtomicBool, Ordering},
    },
    time::Duration,
};

use axum::{
    Json,
    extract::State,
    http::StatusCode,
    response::sse::{Event, KeepAlive, Sse},
};
use futures_util::{SinkExt, Stream, StreamExt, stream};
use serde_json::{Value, json};
use tokio::sync::{Mutex, RwLock, broadcast, mpsc};
use tokio_tungstenite::tungstenite::Message;

use crate::soloist::SoloistService;

/// What the window may ask Soloist to do (documented Soloist commands only).
const ALLOWED: &[&str] = &["play", "pause", "skip_next", "skip_prev", "seek", "set_repeat_track", "set_repeat_context", "set_shuffle", "set_volume", "activate"];

pub struct SoloistLink {
    data_dir: PathBuf,
    connected: AtomicBool,
    /// The latest playback_state from Soloist.
    state: RwLock<Option<Value>>,
    /// To every open window: ("link", {connected}) or ("state", playback_state).
    updates: broadcast::Sender<(&'static str, String)>,
    commands: Mutex<Option<mpsc::Sender<Value>>>,
    soloist: Arc<SoloistService>,
    /// An "activate" is being watched (one at a time).
    watching: AtomicBool,
}

impl SoloistLink {
    pub fn new(soloist: Arc<SoloistService>) -> Arc<Self> {
        let (updates, _) = broadcast::channel(64);
        let link = Arc::new(Self {
            data_dir: PathBuf::from("cache/soloist/data"),
            connected: AtomicBool::new(false),
            state: RwLock::new(None),
            updates,
            commands: Mutex::new(None),
            soloist,
            watching: AtomicBool::new(false),
        });
        tokio::spawn(Arc::clone(&link).keep_connected());
        link
    }

    fn announce_link(&self, connected: bool) {
        self.connected.store(connected, Ordering::SeqCst);
        let _ = self.updates.send(("link", json!({ "connected": connected }).to_string()));
    }

    /// Connects whenever Soloist is up; its port changes with every start, so
    /// it's read again from Soloist's ws.addr / ws.port files each time.
    async fn keep_connected(self: Arc<Self>) {
        loop {
            if let Err(e) = self.session().await {
                if self.connected.load(Ordering::SeqCst) {
                    eprintln!("Soloist link: {e}");
                }
            }
            if self.connected.load(Ordering::SeqCst) {
                self.announce_link(false);
            }
            *self.commands.lock().await = None;
            tokio::time::sleep(Duration::from_secs(2)).await;
        }
    }

    /// Soloist's latest playback_state, if the link has one.
    pub async fn current_state(&self) -> Option<Value> {
        self.state.read().await.clone()
    }

    /// Sends Soloist a command (as the window does); false when it isn't up.
    pub async fn send(&self, body: Value) -> bool {
        let Some(tx) = self.commands.lock().await.clone() else { return false };
        tx.send(body).await.is_ok()
    }

    /// ("link", {connected}) and ("state", playback_state) as they happen.
    pub fn subscribe(&self) -> broadcast::Receiver<(&'static str, String)> {
        self.updates.subscribe()
    }

    async fn is_active(&self) -> bool {
        self.state.read().await.as_ref().is_some_and(|s| s["is_active"] == true)
    }

    /// After "activate": a Soloist still connected to Spotify becomes the
    /// active player within moments. One that doesn't has lost Spotify
    /// (e.g. after the Wi-Fi was down a while) and won't get it back by
    /// itself, so it's restarted.
    async fn restart_unless_active(self: Arc<Self>) {
        let mut updates = self.updates.subscribe();
        let became_active = async {
            while let Ok((name, data)) = updates.recv().await {
                if name == "state" && serde_json::from_str::<Value>(&data).is_ok_and(|s| s["is_active"] == true) {
                    return;
                }
            }
        };
        if tokio::time::timeout(Duration::from_secs(15), became_active).await.is_err() && !self.is_active().await {
            eprintln!("Soloist link: Soloist didn't respond to \"activate\"; restarting it");
            self.soloist.restart().await;
        }
        self.watching.store(false, Ordering::SeqCst);
    }

    async fn session(&self) -> Result<(), String> {
        let read = |name: &str| std::fs::read_to_string(self.data_dir.join(name)).map(|s| s.trim().to_string());
        let (addr, port) = (read("ws.addr").map_err(|e| e.to_string())?, read("ws.port").map_err(|e| e.to_string())?);
        let (socket, _) = tokio::time::timeout(Duration::from_secs(5), tokio_tungstenite::connect_async(format!("ws://{addr}:{port}")))
            .await
            .map_err(|_| "connecting timed out".to_string())?
            .map_err(|e| e.to_string())?;
        let (mut out, mut incoming) = socket.split();
        let (tx, mut rx) = mpsc::channel::<Value>(32);
        *self.commands.lock().await = Some(tx.clone());
        self.announce_link(true);
        println!("Soloist link: connected");

        let command = |name: &str| Message::Text(json!({ "type": "command", "command": name }).to_string().into());
        out.send(command("get_state")).await.map_err(|e| e.to_string())?;
        loop {
            tokio::select! {
                message = incoming.next() => {
                    let text = match message.ok_or("Soloist closed the link")?.map_err(|e| e.to_string())? {
                        Message::Text(text) => text,
                        Message::Close(_) => return Err("Soloist closed the link".into()),
                        _ => continue,
                    };
                    let Ok(event) = serde_json::from_str::<Value>(&text) else { continue };
                    match event["type"].as_str().unwrap_or_default() {
                        "playback_state" => {
                            let _ = self.updates.send(("state", event.to_string()));
                            *self.state.write().await = Some(event);
                        }
                        "command_result" | "error" => {
                            if event["type"] == "error" || event["success"] == false {
                                eprintln!("Soloist link: {event}");
                            }
                        }
                        // Anything else changed (song, position, queue, volume): ask for the full state.
                        _ => out.send(command("get_state")).await.map_err(|e| e.to_string())?,
                    }
                }
                Some(mut body) = rx.recv() => {
                    body["type"] = json!("command");
                    out.send(Message::Text(body.to_string().into())).await.map_err(|e| e.to_string())?;
                }
            }
        }
    }
}

/// GET /api/soloist/events: whether the link is up, then Soloist's playback
/// state each time it changes (server-sent events).
pub async fn events_handler(State(link): State<Arc<SoloistLink>>) -> Sse<impl Stream<Item = Result<Event, Infallible>>> {
    let mut first = vec![Event::default().event("link").data(json!({ "connected": link.connected.load(Ordering::SeqCst) }).to_string())];
    if let Some(state) = link.state.read().await.as_ref() {
        first.push(Event::default().event("state").data(state.to_string()));
    }
    let updates = stream::unfold(link.updates.subscribe(), |mut rx| async move {
        loop {
            match rx.recv().await {
                Ok((name, data)) => return Some((Ok(Event::default().event(name).data(data)), rx)),
                Err(broadcast::error::RecvError::Lagged(_)) => continue, // only the latest state matters
                Err(broadcast::error::RecvError::Closed) => return None,
            }
        }
    });
    Sse::new(stream::iter(first.into_iter().map(Ok)).chain(updates)).keep_alive(KeepAlive::default())
}

/// POST /api/soloist/command {command, ...}: sent straight to Soloist.
pub async fn command_handler(State(link): State<Arc<SoloistLink>>, Json(body): Json<Value>) -> StatusCode {
    if !body["command"].as_str().is_some_and(|c| ALLOWED.contains(&c)) {
        return StatusCode::BAD_REQUEST;
    }
    let Some(tx) = link.commands.lock().await.clone() else { return StatusCode::SERVICE_UNAVAILABLE };
    if body["command"] == "activate" && !link.is_active().await && !link.watching.swap(true, Ordering::SeqCst) {
        tokio::spawn(Arc::clone(&link).restart_unless_active());
    }
    match tx.send(body).await {
        Ok(()) => StatusCode::ACCEPTED,
        Err(_) => StatusCode::SERVICE_UNAVAILABLE,
    }
}
