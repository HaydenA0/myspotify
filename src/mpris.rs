//! "myspotify" as a media player on this computer's session bus (MPRIS), so
//! `playerctl -p myspotify …`, media keys and desktop widgets see and control
//! what Soloist plays: its song, cover and position from Soloist's own state,
//! and play/pause, next, previous, seek and volume sent straight to it.

use std::sync::Arc;

use mpris_server::{
    LoopStatus, Metadata, PlaybackRate, PlaybackStatus, PlayerInterface, Property, RootInterface, Server, Signal, Time, TrackId, Volume,
    zbus::{Result, fdo},
};
use serde_json::{Value, json};

use crate::soloist_link::SoloistLink;

pub struct Player {
    link: Arc<SoloistLink>,
}

/// Starts the player on the session bus and keeps it in step with Soloist.
/// Without a session bus (e.g. no desktop), it just isn't there.
pub fn start(link: Arc<SoloistLink>) {
    tokio::spawn(async move {
        let server = match Server::new("myspotify", Player { link: Arc::clone(&link) }).await {
            Ok(server) => server,
            Err(e) => return eprintln!("Media player (MPRIS): not available: {e}"),
        };
        println!("Media player (MPRIS): on the session bus as \"myspotify\"");
        let mut updates = link.subscribe();
        // The last song, its position, when, and whether it was playing.
        let mut last: Option<(String, i64, i64, bool)> = None;
        loop {
            let state = match updates.recv().await {
                Ok(("state", data)) => serde_json::from_str::<Value>(&data).unwrap_or_default(),
                Ok(_) => Value::Null, // the link went up or down
                Err(tokio::sync::broadcast::error::RecvError::Lagged(_)) => continue,
                Err(_) => return,
            };
            let song = state["item"]["uri"].as_str().unwrap_or_default().to_string();
            let playing = state["status"] == "playing";
            let position = position_ms(&state);
            let _ = server
                .properties_changed([
                    Property::PlaybackStatus(playback_status(&state)),
                    Property::Metadata(metadata(&state)),
                    Property::Volume(volume(&state)),
                    Property::LoopStatus(loop_status(&state)),
                    Property::Shuffle(state["options"]["shuffle"] == true),
                ])
                .await;
            // A jump within the same song (a seek) is announced, so widgets
            // move their progress there.
            if let Some((last_song, last_position, at, was_playing)) = &last {
                let expected = last_position + if *was_playing { now_ms() - at } else { 0 };
                if *last_song == song && !song.is_empty() && (position - expected).abs() > 2000 {
                    let _ = server.emit(Signal::Seeked { position: Time::from_millis(position) }).await;
                }
            }
            last = Some((song, position, now_ms(), playing));
        }
    });
}

/// Where the song is now: Soloist gives a position as of a moment, which
/// moves on with the clock while it plays.
fn position_ms(state: &Value) -> i64 {
    let p = &state["position"];
    let at = p["position_ms"].as_i64().unwrap_or(0);
    let since = p["timestamp_ms"].as_i64().map(|t| now_ms() - t).unwrap_or(0);
    let speed = p["speed"].as_f64().unwrap_or(0.0);
    let playing = state["status"] == "playing";
    if playing { at + (since as f64 * speed) as i64 } else { at }.max(0)
}

fn now_ms() -> i64 {
    std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).map(|d| d.as_millis() as i64).unwrap_or(0)
}

fn playback_status(state: &Value) -> PlaybackStatus {
    match state["status"].as_str() {
        Some("playing") => PlaybackStatus::Playing,
        Some("paused") => PlaybackStatus::Paused,
        _ => PlaybackStatus::Stopped,
    }
}

fn loop_status(state: &Value) -> LoopStatus {
    match state["options"]["repeat"].as_str() {
        Some("track") => LoopStatus::Track,
        Some("context") => LoopStatus::Playlist,
        _ => LoopStatus::None,
    }
}

fn volume(state: &Value) -> Volume {
    state["volume"].as_f64().unwrap_or(100.0) / 100.0
}

/// The song: title, artists, album, cover, length and its Spotify link.
fn metadata(state: &Value) -> Metadata {
    let item = &state["item"];
    let Some(uri) = item["uri"].as_str() else { return Metadata::new() };
    let name = |v: &Value| v["decorations"]["identity"]["name"].as_str().map(str::to_string);
    let id = uri.rsplit(':').next().unwrap_or_default().replace(|c: char| !c.is_ascii_alphanumeric(), "_");
    let mut m = Metadata::builder()
        .trackid(TrackId::try_from(format!("/org/myspotify/track/{id}")).unwrap_or(TrackId::NO_TRACK))
        .length(Time::from_millis(item["decorations"]["playback"]["duration_ms"].as_i64().unwrap_or(0)))
        .title(name(item).unwrap_or_default())
        .artist(item["decorations"]["creators"].as_array().into_iter().flatten().filter_map(|c| name(&c["entity"])).collect::<Vec<_>>())
        .build();
    m.set_album(name(&item["decorations"]["parent"]["entity"]));
    // The biggest cover Soloist lists.
    let covers = item["decorations"]["visual_identity"]["cover"].as_array();
    m.set_art_url(covers.and_then(|c| c.iter().rev().find_map(|c| c["url"].as_str().map(str::to_string))));
    let mut parts = uri.splitn(3, ':').skip(1);
    if let (Some(kind), Some(id)) = (parts.next(), parts.next()) {
        m.set_url(Some(format!("https://open.spotify.com/{kind}/{id}")));
    }
    m
}

impl Player {
    async fn state(&self) -> Value {
        self.link.current_state().await.unwrap_or_default()
    }

    async fn command(&self, body: Value) -> fdo::Result<()> {
        if self.link.send(body).await { Ok(()) } else { Err(fdo::Error::Failed("myspotify's player isn't running".into())) }
    }
}

impl RootInterface for Player {
    async fn raise(&self) -> fdo::Result<()> {
        Ok(())
    }
    async fn quit(&self) -> fdo::Result<()> {
        Ok(())
    }
    async fn can_quit(&self) -> fdo::Result<bool> {
        Ok(false)
    }
    async fn fullscreen(&self) -> fdo::Result<bool> {
        Ok(false)
    }
    async fn set_fullscreen(&self, _: bool) -> Result<()> {
        Ok(())
    }
    async fn can_set_fullscreen(&self) -> fdo::Result<bool> {
        Ok(false)
    }
    async fn can_raise(&self) -> fdo::Result<bool> {
        Ok(false)
    }
    async fn has_track_list(&self) -> fdo::Result<bool> {
        Ok(false)
    }
    async fn identity(&self) -> fdo::Result<String> {
        Ok("myspotify".into())
    }
    async fn desktop_entry(&self) -> fdo::Result<String> {
        Ok("myspotify".into())
    }
    async fn supported_uri_schemes(&self) -> fdo::Result<Vec<String>> {
        Ok(vec![])
    }
    async fn supported_mime_types(&self) -> fdo::Result<Vec<String>> {
        Ok(vec![])
    }
}

impl PlayerInterface for Player {
    async fn next(&self) -> fdo::Result<()> {
        self.command(json!({ "command": "skip_next" })).await
    }
    async fn previous(&self) -> fdo::Result<()> {
        self.command(json!({ "command": "skip_prev" })).await
    }
    async fn pause(&self) -> fdo::Result<()> {
        self.command(json!({ "command": "pause" })).await
    }
    async fn play_pause(&self) -> fdo::Result<()> {
        let playing = self.state().await["status"] == "playing";
        self.command(json!({ "command": if playing { "pause" } else { "play" } })).await
    }
    async fn stop(&self) -> fdo::Result<()> {
        self.command(json!({ "command": "pause" })).await
    }
    async fn play(&self) -> fdo::Result<()> {
        self.command(json!({ "command": "play" })).await
    }
    async fn seek(&self, offset: Time) -> fdo::Result<()> {
        let state = self.state().await;
        let length = state["item"]["decorations"]["playback"]["duration_ms"].as_i64().unwrap_or(i64::MAX);
        let to = (position_ms(&state) + offset.as_millis()).clamp(0, length);
        self.command(json!({ "command": "seek", "position_ms": to })).await
    }
    async fn set_position(&self, _: TrackId, position: Time) -> fdo::Result<()> {
        self.command(json!({ "command": "seek", "position_ms": position.as_millis().max(0) })).await
    }
    async fn open_uri(&self, _: String) -> fdo::Result<()> {
        Err(fdo::Error::NotSupported("Open songs from the app".into()))
    }
    async fn playback_status(&self) -> fdo::Result<PlaybackStatus> {
        Ok(playback_status(&self.state().await))
    }
    async fn loop_status(&self) -> fdo::Result<LoopStatus> {
        Ok(loop_status(&self.state().await))
    }
    async fn set_loop_status(&self, _: LoopStatus) -> Result<()> {
        Ok(()) // set from the app (R)
    }
    async fn rate(&self) -> fdo::Result<PlaybackRate> {
        Ok(1.0)
    }
    async fn set_rate(&self, _: PlaybackRate) -> Result<()> {
        Ok(())
    }
    async fn shuffle(&self) -> fdo::Result<bool> {
        Ok(self.state().await["options"]["shuffle"] == true)
    }
    async fn set_shuffle(&self, _: bool) -> Result<()> {
        Ok(())
    }
    async fn metadata(&self) -> fdo::Result<Metadata> {
        Ok(metadata(&self.state().await))
    }
    async fn volume(&self) -> fdo::Result<Volume> {
        Ok(volume(&self.state().await))
    }
    async fn set_volume(&self, volume: Volume) -> Result<()> {
        let volume = (volume.clamp(0.0, 1.0) * 100.0).round() as i64;
        let _ = self.command(json!({ "command": "set_volume", "volume": volume })).await;
        Ok(())
    }
    async fn position(&self) -> fdo::Result<Time> {
        Ok(Time::from_millis(position_ms(&self.state().await)))
    }
    async fn minimum_rate(&self) -> fdo::Result<PlaybackRate> {
        Ok(1.0)
    }
    async fn maximum_rate(&self) -> fdo::Result<PlaybackRate> {
        Ok(1.0)
    }
    async fn can_go_next(&self) -> fdo::Result<bool> {
        Ok(true)
    }
    async fn can_go_previous(&self) -> fdo::Result<bool> {
        Ok(true)
    }
    async fn can_play(&self) -> fdo::Result<bool> {
        Ok(true)
    }
    async fn can_pause(&self) -> fdo::Result<bool> {
        Ok(true)
    }
    async fn can_seek(&self) -> fdo::Result<bool> {
        Ok(true)
    }
    async fn can_control(&self) -> fdo::Result<bool> {
        Ok(true)
    }
}
