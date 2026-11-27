//! A small JSON-file-backed map for lookups that rarely change.

use std::{
    collections::HashMap,
    path::PathBuf,
    time::{Duration, SystemTime, UNIX_EPOCH},
};

use serde::{Deserialize, Serialize, de::DeserializeOwned};
use tokio::sync::Mutex;

#[derive(Serialize, Deserialize)]
struct Entry<V> {
    value: V,
    fetched_at: u64,
}

pub struct DiskCache<V> {
    path: PathBuf,
    entries: Mutex<HashMap<String, Entry<V>>>,
}

pub fn now() -> u64 {
    SystemTime::now().duration_since(UNIX_EPOCH).unwrap().as_secs()
}

impl<V: Serialize + DeserializeOwned + Clone> DiskCache<V> {
    pub fn load(file: &str) -> Self {
        let path = PathBuf::from("cache").join(file);
        let entries = std::fs::read(&path)
            .ok()
            .and_then(|bytes| serde_json::from_slice(&bytes).ok())
            .unwrap_or_default();
        Self { path, entries: Mutex::new(entries) }
    }

    /// The cached value, if it's younger than `max_age`.
    pub async fn get(&self, key: &str, max_age: Duration) -> Option<V> {
        let entries = self.entries.lock().await;
        let entry = entries.get(key)?;
        (now() - entry.fetched_at < max_age.as_secs()).then(|| entry.value.clone())
    }

    pub async fn insert(&self, key: String, value: V) {
        let mut entries = self.entries.lock().await;
        entries.insert(key, Entry { value, fetched_at: now() });
        let Ok(json) = serde_json::to_vec(&*entries) else { return };
        if let Some(dir) = self.path.parent() {
            let _ = tokio::fs::create_dir_all(dir).await;
        }
        if let Err(e) = tokio::fs::write(&self.path, json).await {
            eprintln!("Couldn't write {}: {e}", self.path.display());
        }
    }
}
