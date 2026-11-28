//! Beats and energy of what Soloist is playing, for the full player's
//! background and lyrics to move with the music.
//!
//! While a window listens (GET /api/beats), the server taps Soloist's own
//! PipeWire stream (found by Soloist's process id, so nothing else this
//! computer plays is heard) with `pw-record`, in mono. Each ~46 ms of sound
//! becomes a handful of numbers (see `Analysis`): the kick, snare and
//! hi-hats as hits, the bass, loudness and brightness as levels, and the
//! song's shape (building up, a drop, a quiet stretch). The sound itself is
//! dropped as it's read; nothing is kept or saved.

use std::{collections::VecDeque, convert::Infallible, path::PathBuf, process::Stdio, sync::Arc, time::Duration};

use axum::{
    extract::State,
    response::sse::{Event, KeepAlive, Sse},
};
use futures_util::{Stream, stream};
use serde_json::{Value, json};
use tokio::{io::AsyncReadExt, process::Command, sync::broadcast};

const RATE: u32 = 22_050; // up to ~11 kHz: enough for hi-hats
const FRAME: usize = 1024; // samples: ~46 ms

pub struct Beats {
    pid_file: PathBuf,
    events: broadcast::Sender<String>,
}

impl Beats {
    pub fn new() -> Arc<Self> {
        let (events, _) = broadcast::channel(64);
        let beats = Arc::new(Self { pid_file: PathBuf::from("cache/soloist/data/soloist.pid"), events });
        tokio::spawn(Arc::clone(&beats).listen());
        beats
    }

    /// Taps Soloist's stream whenever someone listens and Soloist is playing.
    async fn listen(self: Arc<Self>) {
        loop {
            if self.events.receiver_count() > 0 {
                if let Some(ports) = self.soloist_ports().await {
                    if let Err(e) = self.analyse(&ports).await {
                        eprintln!("Beats: {e}");
                    }
                }
            }
            tokio::time::sleep(Duration::from_secs(2)).await;
        }
    }

    /// The output ports (PipeWire ids) of Soloist's sound stream, which
    /// exists only while it plays.
    async fn soloist_ports(&self) -> Option<Vec<u64>> {
        let pid = tokio::fs::read_to_string(&self.pid_file).await.ok()?.trim().to_string();
        let dump = Command::new("pw-dump").output().await.ok()?;
        let objects: Vec<Value> = serde_json::from_slice(&dump.stdout).ok()?;
        let is = |o: &Value, kind: &str| o["type"].as_str().is_some_and(|t| t.ends_with(kind));
        // Soloist's PipeWire client (by its process id), then that client's sound stream.
        let client = objects.iter().find_map(|o| {
            let process = &o["info"]["props"]["application.process.id"];
            let ours = process.as_str().map(str::to_string).or_else(|| process.as_u64().map(|n| n.to_string()))? == pid;
            (is(o, "Client") && ours).then(|| o["id"].as_u64()).flatten()
        })?;
        let node = objects.iter().find_map(|o| {
            let props = &o["info"]["props"];
            let output = props["media.class"].as_str()?.starts_with("Stream/Output/Audio");
            (is(o, "Node") && output && props["client.id"].as_u64() == Some(client)).then(|| o["id"].as_u64()).flatten()
        })?;
        let ports: Vec<u64> = objects
            .iter()
            .filter(|o| o["type"].as_str().is_some_and(|t| t.ends_with("Port")))
            .filter(|o| o["info"]["direction"] == "output" && o["info"]["props"]["node.id"].as_u64() == Some(node))
            .filter(|o| !o["info"]["props"]["port.monitor"].as_bool().unwrap_or(false))
            .filter_map(|o| o["id"].as_u64())
            .collect();
        (!ports.is_empty()).then_some(ports)
    }

    async fn analyse(&self, soloist_ports: &[u64]) -> Result<(), String> {
        // Started connected to nothing (so never to the microphone or any
        // other input), then linked by hand to Soloist's ports only.
        let mut record = Command::new("pw-record")
            .args(["--rate", &RATE.to_string(), "--channels", "1", "--format", "s16"])
            .args(["-P", "{ node.autoconnect = false node.dont-reconnect = true node.name = myspotify-beats }", "-"])
            .stdout(Stdio::piped())
            .stderr(Stdio::null())
            .kill_on_drop(true)
            .spawn()
            .map_err(|e| format!("couldn't start pw-record: {e}"))?;
        let mut sound = record.stdout.take().ok_or("no sound from pw-record")?;
        tokio::time::sleep(Duration::from_millis(400)).await;
        for port in soloist_ports {
            let _ = Command::new("pw-link").args([&port.to_string(), "myspotify-beats:input_MONO"]).output().await;
        }
        // Check it really is linked to Soloist's stream, and only to it, before using a sample.
        tokio::time::sleep(Duration::from_millis(200)).await;
        if !linked_to_soloist().await {
            return Err("not linked to Soloist's stream; not listening".into());
        }
        let mut detector = Detector::default();
        let mut bytes = vec![0u8; FRAME * 2];
        let mut quiet_frames = 0;
        // Until Soloist's stream ends (pause, stop) or nobody listens.
        while self.events.receiver_count() > 0 {
            if sound.read_exact(&mut bytes).await.is_err() {
                break;
            }
            let samples: Vec<f32> = bytes.chunks_exact(2).map(|b| i16::from_le_bytes([b[0], b[1]]) as f32 / 32768.0).collect();
            let a = detector.frame(&samples);
            // Paused streams can keep sending silence; stop after ~5 s of it.
            quiet_frames = if a.silent { quiet_frames + 1 } else { 0 };
            if quiet_frames > 110 {
                break;
            }
            let r = |v: f32| (v * 1000.0).round() / 1000.0;
            let hit = |v: Option<f32>| v.map(|b| (b * 100.0).round() / 100.0);
            let _ = self.events.send(
                json!({
                    "energy": r(a.energy), "beat": hit(a.kick), "snare": hit(a.snare), "hat": r(a.hat),
                    "bass": r(a.bass), "bright": r(a.bright), "build": r(a.build), "drop": a.drop, "quiet": r(a.quiet),
                })
                .to_string(),
            );
        }
        Ok(())
    }
}

/// Whether our capture's inputs come from Soloist's stream ("spotify" in
/// PipeWire) and nothing else.
async fn linked_to_soloist() -> bool {
    let Ok(out) = Command::new("pw-link").args(["-l", "-I"]).output().await else { return false };
    let text = String::from_utf8_lossy(&out.stdout);
    let mut sources = Vec::new();
    let mut ours = false;
    for line in text.lines() {
        let line = line.trim_start_matches(|c: char| c.is_ascii_digit() || c == ' ');
        if let Some(from) = line.strip_prefix("|<-") {
            // "  97 spotify:output_FL": the port's id, then its name.
            let name = from.trim_start().trim_start_matches(|c: char| c.is_ascii_digit()).trim_start();
            if ours {
                sources.push(name.to_string());
            }
        } else if !line.starts_with("|->") {
            ours = line.starts_with("myspotify-beats:");
        }
    }
    !sources.is_empty() && sources.iter().all(|s| s.starts_with("spotify:"))
}

/// One frame's reading.
struct Analysis {
    energy: f32,       // loudness within the last ~9 s range, 0..1
    kick: Option<f32>, // a kick drum just landed (strength 0.3..1)
    snare: Option<f32>,
    hat: f32,     // how much hi-hat/cymbal shimmer there is, 0..1 (it ticks too steadily for hits)
    bass: f32,    // how much bass is sounding, 0..1
    bright: f32,  // dark/warm 0 .. bright/airy 1
    build: f32,   // energy climbing over the last few seconds, 0..1
    drop: bool,   // the moment a build-up breaks into something loud
    quiet: f32,   // how far below the song's usual loudness, 0..1
    silent: bool, // nothing playing at all
}

/// A hit detector for one band: the band's energy stands out from its last
/// second (above the mean by a standard deviation, and by at least `ratio`).
struct Onsets {
    history: VecDeque<f32>,
    since: Duration,
    gap: Duration,
    ratio: f32,
}

impl Onsets {
    fn new(gap_ms: u64, ratio: f32) -> Self {
        Self { history: VecDeque::new(), since: Duration::from_secs(1), gap: Duration::from_millis(gap_ms), ratio }
    }

    fn frame(&mut self, value: f32) -> Option<f32> {
        self.since += FRAME_TIME;
        let mut hit = None;
        if self.history.len() >= 8 {
            let n = self.history.len() as f32;
            let mean = self.history.iter().sum::<f32>() / n;
            let std = (self.history.iter().map(|b| (b - mean).powi(2)).sum::<f32>() / n).sqrt();
            if value > mean + std && value > mean * self.ratio && value > 1e-7 && self.since >= self.gap {
                self.since = Duration::ZERO;
                hit = Some(((value - mean) / (3.0 * std.max(1e-12))).clamp(0.3, 1.0));
            }
        }
        push(&mut self.history, value, 22);
        hit
    }
}

const FRAME_TIME: Duration = Duration::from_micros(FRAME as u64 * 1_000_000 / RATE as u64);

/// Splits each frame into bands with an FFT (Hann window).
struct Detector {
    fft: Arc<dyn rustfft::Fft<f32>>,
    window: Vec<f32>,
    kick: Onsets,
    snare: Onsets,
    hats: VecDeque<f32>,     // ~9 s, to scale the shimmer
    loudness: VecDeque<f32>, // ~9 s, for energy
    long: VecDeque<f32>,     // ~45 s, the song's usual loudness, for quiet
    bass: VecDeque<f32>,     // ~9 s, to scale the bass level
    trend: VecDeque<f32>,    // ~6 s of smoothed loudness, for build-ups
    smooth: f32,
    building: f32,
    since_drop: Duration,
}

impl Default for Detector {
    fn default() -> Self {
        let window = (0..FRAME).map(|i| 0.5 - 0.5 * (2.0 * std::f32::consts::PI * i as f32 / FRAME as f32).cos()).collect();
        Self {
            fft: rustfft::FftPlanner::new().plan_fft_forward(FRAME),
            window,
            kick: Onsets::new(250, 1.12),
            snare: Onsets::new(180, 1.3),
            hats: VecDeque::new(),
            loudness: VecDeque::new(),
            long: VecDeque::new(),
            bass: VecDeque::new(),
            trend: VecDeque::new(),
            smooth: 0.0,
            building: 0.0,
            since_drop: Duration::from_secs(60),
        }
    }
}

impl Detector {
    fn frame(&mut self, samples: &[f32]) -> Analysis {
        let mut spectrum: Vec<rustfft::num_complex::Complex<f32>> =
            samples.iter().zip(&self.window).map(|(s, w)| rustfft::num_complex::Complex::new(s * w, 0.0)).collect();
        self.fft.process(&mut spectrum);
        let hz_per_bin = RATE as f32 / FRAME as f32;
        let band = |lo: f32, hi: f32| -> f32 {
            let (a, b) = ((lo / hz_per_bin) as usize, ((hi / hz_per_bin) as usize).min(FRAME / 2));
            spectrum[a.max(1)..b.max(a + 1)].iter().map(|c| c.norm_sqr()).sum::<f32>() / (b - a).max(1) as f32
        };
        let kick_band = band(40.0, 120.0);
        let bass_band = band(60.0, 250.0);
        let snare_band = band(1800.0, 4500.0);
        let hat_band = band(6000.0, 10_500.0);

        // Brightness: where the sound's weight sits (spectral centroid), 500 Hz–9 kHz on a log scale.
        let (mut weighted, mut total) = (0.0, 0.0);
        for (i, c) in spectrum[1..FRAME / 2].iter().enumerate() {
            let power = c.norm_sqr();
            weighted += power * (i + 1) as f32 * hz_per_bin;
            total += power;
        }
        let centroid = if total > 0.0 { weighted / total } else { 0.0 };
        let bright = ((centroid.max(500.0) / 500.0).ln() / (9000.0f32 / 500.0).ln()).clamp(0.0, 1.0);

        let rms = (samples.iter().map(|s| s * s).sum::<f32>() / samples.len() as f32).sqrt();
        push(&mut self.loudness, rms, 200);
        push(&mut self.long, rms, 1000);
        push(&mut self.bass, bass_band, 200);
        push(&mut self.hats, hat_band, 200);
        let range = |h: &VecDeque<f32>| h.iter().fold((f32::MAX, 0.0f32), |(lo, hi), &v| (lo.min(v), hi.max(v)));
        let (lo, hi) = range(&self.loudness);
        let energy = if hi - lo > 1e-4 { (rms - lo) / (hi - lo) } else { 0.5 };
        let (_, bass_hi) = range(&self.bass);
        let bass = if bass_hi > 0.0 { (bass_band / bass_hi).sqrt().min(1.0) } else { 0.0 };
        let (_, hat_hi) = range(&self.hats);
        let hat = if hat_hi > 0.0 { (hat_band / hat_hi).sqrt().min(1.0) } else { 0.0 };

        // Quiet: well below the song's usual loudness (its typical level over ~45 s).
        let mut sorted: Vec<f32> = self.long.iter().copied().collect();
        sorted.sort_by(|a, b| a.total_cmp(b));
        let usual = sorted.get(sorted.len() * 7 / 10).copied().unwrap_or(rms).max(1e-4);
        // Also in absolute terms, so a soft intro counts as quiet from its first
        // second (before the song has a "usual" level to compare with):
        // full-on music sits around -12 dBFS, a whisper or a soft pad well below -24.
        let db = 20.0 * rms.max(1e-6).log10();
        let quiet = (1.0 - rms / (usual * 0.6)).max((-20.0 - db) / 12.0).clamp(0.0, 1.0);

        // Build-up: smoothed loudness rising steadily over ~6 s; a drop: a build-up breaking into something loud.
        self.smooth += (rms - self.smooth) * 0.15;
        push(&mut self.trend, self.smooth, 130);
        let rise = if self.trend.len() > 60 {
            let first = self.trend.iter().take(20).sum::<f32>() / 20.0;
            let last = self.trend.iter().rev().take(20).sum::<f32>() / 20.0;
            ((last - first) / usual).clamp(0.0, 1.0)
        } else {
            0.0
        };
        self.building += ((rise * 2.0).min(1.0) - self.building) * 0.05;
        self.since_drop += FRAME_TIME;
        // A kick needs real low end behind it, not a bump in a quiet passage.
        let kick = self.kick.frame(kick_band).filter(|_| quiet < 0.6);
        let drop = self.building > 0.35 && rms > usual * 1.1 && kick.is_some() && self.since_drop > Duration::from_secs(8);
        if drop {
            self.since_drop = Duration::ZERO;
            self.building = 0.0;
        }

        Analysis {
            energy,
            kick,
            snare: self.snare.frame(snare_band),
            hat,
            bass,
            bright,
            build: self.building,
            drop,
            quiet,
            silent: rms < 1e-3,
        }
    }
}

fn push(history: &mut VecDeque<f32>, value: f32, keep: usize) {
    history.push_back(value);
    if history.len() > keep {
        history.pop_front();
    }
}

/// GET /api/beats: {energy, beat} about 20 times a second while Soloist plays.
pub async fn handler(State(beats): State<Arc<Beats>>) -> Sse<impl Stream<Item = Result<Event, Infallible>>> {
    let updates = stream::unfold(beats.events.subscribe(), |mut rx| async move {
        loop {
            match rx.recv().await {
                Ok(data) => return Some((Ok(Event::default().data(data)), rx)),
                Err(broadcast::error::RecvError::Lagged(_)) => continue, // only the latest matters
                Err(broadcast::error::RecvError::Closed) => return None,
            }
        }
    });
    Sse::new(updates).keep_alive(KeepAlive::default())
}
