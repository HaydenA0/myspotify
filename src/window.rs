//! Pauses this computer's player (Soloist) when the app's window closes.
//!
//! Each open window holds a connection to GET /api/window (server-sent
//! events). When the last one drops and none comes back within a few seconds
//! (a refresh reconnects within one), Soloist is paused, but only if it's
//! playing and is the active player: music moved to a phone keeps going.

use std::{
    convert::Infallible,
    sync::{
        Arc,
        atomic::{AtomicU64, AtomicUsize, Ordering},
    },
    time::Duration,
};

use axum::{
    extract::State,
    response::sse::{Event, KeepAlive, Sse},
};
use futures_util::{Stream, stream};

use crate::soloist::SoloistService;

/// How long a closed window may take to come back (a refresh) before pausing.
const GRACE: Duration = Duration::from_secs(5);

pub struct Windows {
    open: AtomicUsize,
    /// Bumped on every connection, so a pause planned before a reconnect is dropped.
    generation: AtomicU64,
    soloist: Arc<SoloistService>,
}

impl Windows {
    pub fn new(soloist: Arc<SoloistService>) -> Arc<Self> {
        Arc::new(Self { open: AtomicUsize::new(0), generation: AtomicU64::new(0), soloist })
    }
}

/// Lives as long as a window's connection; dropping the last one plans the pause.
struct OpenWindow(Arc<Windows>);

impl Drop for OpenWindow {
    fn drop(&mut self) {
        let windows = Arc::clone(&self.0);
        if windows.open.fetch_sub(1, Ordering::SeqCst) != 1 {
            return; // other windows are still open
        }
        let generation = windows.generation.load(Ordering::SeqCst);
        tokio::spawn(async move {
            tokio::time::sleep(GRACE).await;
            if windows.open.load(Ordering::SeqCst) == 0 && windows.generation.load(Ordering::SeqCst) == generation {
                windows.soloist.pause_if_playing_here().await;
            }
        });
    }
}

/// GET /api/window: held open by each app window. Sends nothing but
/// keep-alives, which also reveal a vanished window quickly.
pub async fn handler(State(windows): State<Arc<Windows>>) -> Sse<impl Stream<Item = Result<Event, Infallible>>> {
    windows.open.fetch_add(1, Ordering::SeqCst);
    windows.generation.fetch_add(1, Ordering::SeqCst);
    let guard = OpenWindow(windows);
    // Never yields an event; it only keeps `guard` alive until the connection ends.
    let events = stream::unfold(guard, |guard| async move {
        std::future::pending::<()>().await;
        Some((Ok(Event::default()), guard))
    });
    Sse::new(events).keep_alive(KeepAlive::new().interval(Duration::from_secs(2)))
}
