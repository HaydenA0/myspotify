//! Spotify Soloist: Spotify's official headless player, run by this server as
//! the "myspotify" Spotify Connect device. It plays through this computer's
//! audio (PipeWire), keeps a bounded audio cache so songs start without
//! waiting on the network, and the web app controls it like any Connect
//! device. https://developer.spotify.com/documentation/soloist
//!
//! Needs SOLOIST_API_KEY in .env (personal, from the developer dashboard).
//! Spotify's build is downloaded from its CDN (never redistributed) and
//! replaced before it expires (builds stop working after 90 days). Pairing is
//! once: choose "myspotify" in a Spotify app on this network.

use std::{path::PathBuf, process::Stdio, sync::Arc, time::Duration};

use axum::{Json, extract::State};
use serde::Serialize;
use tokio::{
    process::Command,
    sync::{Mutex, Notify},
};

const DEVICE_NAME: &str = "myspotify";
const ARCHIVE_URL: &str = "https://soloist-builds.spotifycdn.com/soloist_release_x86_64.tar.gz";
/// Replace a build this many days old (they expire at 90).
const REFRESH_AFTER_DAYS: u64 = 80;
const DEFAULT_CACHE_MB: u64 = 10 * 1024;

#[derive(Clone, Serialize)]
#[serde(tag = "status", rename_all = "snake_case")]
pub enum Status {
    /// SOLOIST_API_KEY isn't set.
    NoKey,
    Downloading,
    Starting,
    Running { version: String },
    Failed { error: String },
}

pub struct SoloistService {
    http: reqwest::Client,
    dir: PathBuf,
    status: Mutex<Status>,
    /// Asks the running Soloist to be restarted (see `restart`).
    restart: Notify,
    last_restart: Mutex<Option<std::time::Instant>>,
}

impl SoloistService {
    pub fn new(http: reqwest::Client) -> Arc<Self> {
        let service = Arc::new(Self { http, dir: PathBuf::from("cache/soloist"), status: Mutex::new(Status::NoKey), restart: Notify::new(), last_restart: Mutex::new(None) });
        match std::env::var("SOLOIST_API_KEY").ok().filter(|k| !k.trim().is_empty()) {
            Some(key) => {
                tokio::spawn(Arc::clone(&service).supervise(key.trim().to_string()));
            }
            None => println!("Soloist: no SOLOIST_API_KEY in .env, so no local player"),
        }
        service
    }

    /// Restarts Soloist: it can lose its connection to Spotify (e.g. when the
    /// Wi-Fi drops for a while) and not get it back, staying up but deaf.
    /// Only a Soloist running now is restarted (nothing is kept for a later
    /// one), and not again within a minute of the last restart.
    pub async fn restart(&self) {
        let mut last = self.last_restart.lock().await;
        if last.is_some_and(|at| at.elapsed() < Duration::from_secs(60)) {
            return;
        }
        *last = Some(std::time::Instant::now());
        self.restart.notify_waiters();
    }

    /// Restarts Soloist now, asked from the app (the "Restart player"
    /// button): no cooldown, and if it's waiting to retry after failing, it
    /// tries again right away.
    pub async fn restart_now(&self) {
        *self.last_restart.lock().await = Some(std::time::Instant::now());
        self.restart.notify_waiters();
    }

    async fn set(&self, status: Status) {
        *self.status.lock().await = status;
    }

    fn executable(&self) -> PathBuf {
        self.dir.join("build/soloist")
    }

    /// Keeps Soloist running: (re)downloads the build when needed, starts it,
    /// and restarts it if it exits, backing off when it keeps failing.
    async fn supervise(self: Arc<Self>, key: String) {
        let mut failures = 0u32;
        loop {
            match self.run_once(&key).await {
                Ok(()) => failures = 0,
                Err(error) => {
                    failures += 1;
                    eprintln!("Soloist: {error}");
                    self.set(Status::Failed { error }).await;
                }
            }
            // After a restart asked for, right away; after a failure 5s, 10s, …
            // up to 5 minutes, unless a restart is asked for meanwhile.
            let wait = if failures == 0 { 1 } else { (5 * 2u64.pow(failures.min(6))).min(300) };
            tokio::select! {
                () = tokio::time::sleep(Duration::from_secs(wait)) => {}
                () = self.restart.notified() => println!("Soloist: trying again now, as asked"),
            }
        }
    }

    /// One run: make sure a fresh build is there, start it and wait for it to exit.
    async fn run_once(&self, key: &str) -> Result<(), String> {
        let version = match self.build_version().await {
            Some((version, age_days)) if age_days < REFRESH_AFTER_DAYS => version,
            _ => {
                self.set(Status::Downloading).await;
                self.download().await?;
                self.build_version().await.ok_or("the downloaded build doesn't run")?.0
            }
        };

        self.set(Status::Starting).await;
        self.stop_leftover().await;
        let cache_mb = std::env::var("SOLOIST_CACHE_MB").ok().and_then(|v| v.parse().ok()).unwrap_or(DEFAULT_CACHE_MB);
        let log = std::fs::File::create(self.dir.join("soloist.log")).map_err(|e| e.to_string())?;
        let mut command = Command::new(self.executable());
        // Ends with this server even when it's killed outright (a plain
        // kill_on_drop doesn't run then), so a restart never finds an orphan
        // still holding Soloist's data folder.
        unsafe {
            command.pre_exec(|| {
                libc::prctl(libc::PR_SET_PDEATHSIG, libc::SIGTERM);
                Ok(())
            });
        }
        let mut child = command
            .args(["--device-name", DEVICE_NAME, "--api-key", key, "--ws", "127.0.0.1:0"])
            .args(["--cache-size", &cache_mb.to_string()])
            .arg("--data-dir")
            .arg(self.dir.join("data"))
            .arg("--cache-dir")
            .arg(self.dir.join("cache"))
            .stdin(Stdio::null())
            .stdout(log.try_clone().map_err(|e| e.to_string())?)
            .stderr(log)
            .kill_on_drop(true) // stops with this server
            .spawn()
            .map_err(|e| format!("couldn't start Soloist: {e}"))?;
        println!("Soloist {version} started as \"{DEVICE_NAME}\" (log: cache/soloist/soloist.log)");
        self.set(Status::Running { version }).await;

        // Soloist doesn't retry a failed sign-in (it happens now and then when
        // Spotify is slow), so it's restarted instead of left without music.
        let log_path = self.dir.join("soloist.log");
        let login_failed = async {
            loop {
                tokio::time::sleep(Duration::from_secs(3)).await;
                let log = tokio::fs::read_to_string(&log_path).await.unwrap_or_default();
                if log.lines().rev().find(|l| l.contains("logged in as") || l.contains("login failed")).is_some_and(|l| l.contains("login failed")) {
                    return;
                }
            }
        };
        tokio::select! {
            exit = child.wait() => {
                let exit = exit.map_err(|e| e.to_string())?;
                Err(format!("Soloist stopped ({exit}); see cache/soloist/soloist.log"))
            }
            () = login_failed => {
                let _ = child.kill().await;
                Err("Soloist couldn't sign in to Spotify; restarting it".into())
            }
            () = self.restart.notified() => {
                let _ = child.kill().await;
                println!("Soloist: restarted");
                Ok(())
            }
        }
    }

    /// Pauses Soloist if it's playing and is the active player (so music
    /// moved to another device is left alone). Uses Soloist's own `ctl`.
    pub async fn pause_if_playing_here(&self) {
        let ctl = |args: &[&str]| {
            let mut command = Command::new(self.executable());
            command.arg("ctl").args(args).arg("--data-dir").arg(self.dir.join("data"));
            tokio::time::timeout(Duration::from_secs(10), command.output())
        };
        let Ok(Ok(now)) = ctl(&["now", "--json"]).await else { return };
        let Ok(state) = serde_json::from_slice::<serde_json::Value>(&now.stdout) else { return };
        if state["status"] != "playing" || state["is_active"] != true {
            return;
        }
        match ctl(&["pause"]).await {
            Ok(Ok(out)) if out.status.success() => println!("Soloist: paused, the app's window was closed"),
            _ => eprintln!("Soloist: couldn't pause after the window closed"),
        }
    }

    /// Ends a Soloist left running by an earlier server (Soloist refuses to
    /// start while another one holds the data folder). Soloist writes its
    /// process id to data/soloist.pid; it's only acted on if that process
    /// really is a Soloist.
    async fn stop_leftover(&self) {
        let pid_file = self.dir.join("data/soloist.pid");
        let Some(pid) = tokio::fs::read_to_string(&pid_file).await.ok().and_then(|p| p.trim().parse::<i32>().ok()) else {
            return;
        };
        let cmdline = std::fs::read(format!("/proc/{pid}/cmdline")).unwrap_or_default();
        if !String::from_utf8_lossy(&cmdline).contains("soloist") {
            return; // stale file; that process is gone (or isn't Soloist)
        }
        unsafe { libc::kill(pid, libc::SIGTERM) };
        // Give it a moment to let go of the data folder, then insist.
        for _ in 0..30 {
            if !std::path::Path::new(&format!("/proc/{pid}")).exists() {
                println!("Soloist: stopped one left over from an earlier run");
                return;
            }
            tokio::time::sleep(Duration::from_millis(100)).await;
        }
        unsafe { libc::kill(pid, libc::SIGKILL) };
        tokio::time::sleep(Duration::from_millis(300)).await;
        println!("Soloist: force-stopped one left over from an earlier run");
    }

    /// The installed build's version and age in days, from `soloist --version`
    /// ("soloist 1.4.0.23 build 1795802503 (...)", the build time in Unix seconds).
    async fn build_version(&self) -> Option<(String, u64)> {
        let out = Command::new(self.executable()).arg("--version").output().await.ok()?;
        let text = String::from_utf8_lossy(&out.stdout).to_string();
        let mut words = text.split_whitespace();
        let version = words.nth(1)?.to_string();
        let built: u64 = words.skip_while(|w| *w != "build").nth(1)?.parse().ok()?;
        let now = std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).ok()?.as_secs();
        Some((version, now.saturating_sub(built) / 86_400))
    }

    /// Downloads Spotify's current build and unpacks it into build/.
    async fn download(&self) -> Result<(), String> {
        let bytes = self
            .http
            .get(ARCHIVE_URL)
            .send()
            .await
            .and_then(|r| r.error_for_status())
            .map_err(|e| format!("download failed: {e}"))?
            .bytes()
            .await
            .map_err(|e| format!("download failed: {e}"))?;
        let build = self.dir.join("build");
        let _ = tokio::fs::remove_dir_all(&build).await;
        tokio::fs::create_dir_all(&build).await.map_err(|e| e.to_string())?;
        let archive = build.join("soloist.tar.gz");
        tokio::fs::write(&archive, &bytes).await.map_err(|e| e.to_string())?;
        let ok = Command::new("tar")
            .arg("-xzf")
            .arg(&archive)
            .arg("-C")
            .arg(&build)
            .status()
            .await
            .map_err(|e| e.to_string())?
            .success();
        if !ok {
            return Err("couldn't unpack the build".into());
        }
        println!("Soloist: downloaded the current build");
        Ok(())
    }
}

/// GET /api/soloist/status
pub async fn status_handler(State(s): State<Arc<SoloistService>>) -> Json<Status> {
    Json(s.status.lock().await.clone())
}

/// POST /api/soloist/restart: the app's "Restart player" button.
pub async fn restart_handler(State(s): State<Arc<SoloistService>>) -> axum::http::StatusCode {
    s.restart_now().await;
    axum::http::StatusCode::NO_CONTENT
}
