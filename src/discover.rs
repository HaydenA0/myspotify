//! Song analysis and discovery without Spotify's (retired) recommendations:
//! what MusicBrainz knows about a song (genres, who made it) and songs related
//! to it through listening habits, the people behind it and its tags
//! (ListenBrainz). Every candidate is scored by how well its style fits the
//! song (shared tags, weighted song > album > artist, plus era), poor fits
//! are dropped and the rest ranked. It's not sound matching: the audio isn't
//! available. Every suggestion comes with an ISRC, so the web app can find it
//! on Spotify. Results are cached on disk.

use std::{
    collections::{HashMap, HashSet},
    sync::Arc,
    time::Duration,
};

use axum::{
    Json,
    extract::{Path, Query, State},
    http::StatusCode,
};
use serde::{Deserialize, Serialize};
use serde_json::Value;

use crate::{disk_cache::DiskCache, musicbrainz::MusicBrainz};

const KEEP: Duration = Duration::from_secs(7 * 24 * 60 * 60);
const PRODUCED_KEEP: Duration = Duration::from_secs(30 * 24 * 60 * 60);
const PER_GROUP: usize = 6;

#[derive(Clone, Serialize, Deserialize, Default)]
pub struct Analysis {
    found: bool,
    recording: Option<String>,
    /// The original recording when this one is a later re-release (remaster,
    /// anniversary edition): listening data and tags mostly live there.
    #[serde(default)]
    original: Option<String>,
    title: String,
    /// Most-voted first, from the recording and its album.
    genres: Vec<String>,
    /// True when the song had too few genres and these are its artist's.
    #[serde(default)]
    genres_from_artist: bool,
    artists: Vec<Person>,
    producers: Vec<Person>,
}

#[derive(Clone, Serialize, Deserialize)]
struct Person {
    id: String,
    name: String,
}

#[derive(Clone, Copy, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum Source {
    Listeners,
    Producers,
    Artists,
    Sound,
}

#[derive(Clone, Serialize, Deserialize)]
pub struct Group {
    /// Why these songs: "Listeners also play", "Also produced by Max Martin", …
    reason: String,
    songs: Vec<Song>,
}

#[derive(Clone, Serialize, Deserialize)]
struct Song {
    title: String,
    artist: String,
    isrc: Option<String>,
    /// Tags it shares with the analyzed song, most telling first.
    #[serde(default)]
    shared: Vec<String>,
    year: Option<u32>,
}

pub struct DiscoverService {
    http: reqwest::Client,
    musicbrainz: Arc<MusicBrainz>,
    listenbrainz_token: Option<String>,
    analyses: DiskCache<Analysis>,
    suggestions: DiskCache<Vec<Group>>,
    produced: DiskCache<Vec<(String, String)>>,
}

impl DiscoverService {
    pub fn new(http: reqwest::Client, musicbrainz: Arc<MusicBrainz>) -> Arc<Self> {
        Arc::new(Self {
            http,
            musicbrainz,
            listenbrainz_token: std::env::var("LISTENBRAINZ_TOKEN").ok().filter(|t| !t.trim().is_empty()),
            analyses: DiskCache::load("analyses.json"),
            suggestions: DiskCache::load("suggestions.json"),
            produced: DiskCache::load("produced_by.json"),
        })
    }

    async fn analysis(&self, isrc: &str) -> reqwest::Result<Analysis> {
        if let Some(a) = self.analyses.get(isrc, KEEP).await {
            return Ok(a);
        }
        let a = self.analyze(isrc).await?;
        self.analyses.insert(isrc.to_string(), a.clone()).await;
        Ok(a)
    }

    async fn analyze(&self, isrc: &str) -> reqwest::Result<Analysis> {
        let mb = &self.musicbrainz;
        let Some(found) = mb.get(&format!("isrc/{isrc}"), &[("inc", "artist-rels")], true).await? else {
            return Ok(Analysis::default());
        };
        // Several recordings can share an ISRC; the best-documented one wins.
        let rel_count = |r: &Value| r["relations"].as_array().map_or(0, Vec::len);
        let Some(id) = found["recordings"].as_array().and_then(|r| r.iter().max_by_key(|r| rel_count(r))).and_then(|r| r["id"].as_str())
        else {
            return Ok(Analysis::default());
        };
        let Some(rec) = mb
            .get(&format!("recording/{id}"), &[("inc", "genres+artist-rels+artist-credits+releases+release-groups")], true)
            .await?
        else {
            return Ok(Analysis::default());
        };

        // Genres from the recording, then its album and artist, by votes.
        let mut genres: Vec<(u64, String)> = Vec::new();
        add_genres(&mut genres, &rec["genres"], 3);
        add_genres(&mut genres, &rec["releases"][0]["release-group"]["genres"], 2);
        let artists: Vec<Person> = rec["artist-credit"]
            .as_array()
            .into_iter()
            .flatten()
            .filter_map(|c| Some(Person { id: c["artist"]["id"].as_str()?.into(), name: c["artist"]["name"].as_str()?.into() }))
            .collect();
        // The artist's genres describe their whole career, not this song: only
        // used when the song and its album have hardly any.
        let genres_from_artist = genres.len() < 3;
        if genres_from_artist {
            if let Some(main) = artists.first() {
                if let Some(artist) = mb.get(&format!("artist/{}", main.id), &[("inc", "genres")], true).await? {
                    add_genres(&mut genres, &artist["genres"], 1);
                }
            }
        }
        genres.sort_by(|a, b| b.0.cmp(&a.0));

        let producers = rec["relations"]
            .as_array()
            .into_iter()
            .flatten()
            .filter(|r| r["type"] == "producer")
            .filter_map(|r| Some(Person { id: r["artist"]["id"].as_str()?.into(), name: r["artist"]["name"].as_str()?.into() }))
            .fold(Vec::<Person>::new(), |mut acc, p| {
                if !acc.iter().any(|q| q.id == p.id) {
                    acc.push(p);
                }
                acc
            });

        let title = rec["title"].as_str().unwrap_or_default().to_string();
        let original = match artists.first() {
            Some(main) => self.original_recording(id, &title, &main.id).await,
            None => None,
        };
        Ok(Analysis {
            found: true,
            recording: Some(id.to_string()),
            original,
            title,
            genres: genres.into_iter().take(8).map(|(_, n)| n).collect(),
            genres_from_artist,
            artists,
            producers,
        })
    }

    /// The version of this song listening data is attached to, when it isn't
    /// this recording (e.g. for a 2023 anniversary re-release): the
    /// most-listened version on ListenBrainz (needs a token), else the
    /// earliest-released one on MusicBrainz.
    async fn original_recording(&self, id: &str, title: &str, artist_id: &str) -> Option<String> {
        let base = title_base(title);
        let url = format!("https://api.listenbrainz.org/1/popularity/top-recordings-for-artist/{artist_id}");
        if let Ok(res) = self.lb(&url).send().await {
            let top: Vec<Value> = res.json().await.unwrap_or_default();
            let most_played = top
                .iter()
                .filter(|r| r["recording_name"].as_str().is_some_and(|t| title_base(t).eq_ignore_ascii_case(&base) && !is_remix(t)))
                .max_by_key(|r| r["total_listen_count"].as_u64().unwrap_or(0))
                .and_then(|r| r["recording_mbid"].as_str());
            if let Some(rid) = most_played {
                return Some(rid.to_string()).filter(|rid| rid != id);
            }
        }
        let query = format!("recording:\"{}\" AND arid:{artist_id}", base.replace('"', ""));
        let found = self.musicbrainz.get("recording", &[("query", &query), ("limit", "25")], true).await.ok()??;
        found["recordings"]
            .as_array()?
            .iter()
            .filter(|r| r["title"].as_str().is_some_and(|t| title_base(t).eq_ignore_ascii_case(&base) && !is_remix(t)))
            .filter_map(|r| Some((r["first-release-date"].as_str().filter(|d| !d.is_empty())?, r["id"].as_str()?)))
            .min_by(|a, b| a.0.cmp(b.0))
            .map(|(_, rid)| rid.to_string())
            .filter(|rid| rid != id)
    }

    /// Suggestions from one source, each loaded (and cached) on its own so a
    /// slow or failing source doesn't hold up or sink the others. Each source
    /// gathers plenty of candidates; the style score then picks the few that fit.
    async fn suggestions(&self, isrc: &str, source: Source) -> reqwest::Result<Vec<Group>> {
        let a = self.analysis(isrc).await?;
        let Some(this) = a.recording.clone() else { return Ok(Vec::new()) };
        // Listening data and tags mostly sit on the original recording.
        let recording = a.original.clone().unwrap_or_else(|| this.clone());
        // Tags from every version we know (e.g. the original on its first album
        // and a re-release on a compilation), merged: each album adds its tags.
        let versions: Vec<String> = if recording == this { vec![this.clone()] } else { vec![recording.clone(), this.clone()] };
        let seed_meta = self.metadata(&versions).await;
        let mut profiles_of_seed = versions.iter().filter_map(|v| seed_meta.get(v)).map(Profile::of_seed);
        let Some(first) = profiles_of_seed.next() else { return Ok(Vec::new()) };
        let seed = profiles_of_seed.fold(first, Profile::merge).core(CORE_TAGS);
        let main_artist = a.artists.first().map(|p| p.name.to_lowercase()).unwrap_or_default();

        // Candidates as (group, recording mbid).
        let mut candidates: Vec<(String, String)> = Vec::new();
        // For "similar artists": each artist's candidates, to keep only their best fit.
        let mut one_per: HashMap<String, String> = HashMap::new(); // recording -> artist key

        match source {
            Source::Listeners => {
                let similar = self
                    .listenbrainz_labs(
                        "similar-recordings",
                        &[
                            ("recording_mbids", recording.as_str()),
                            ("algorithm", "session_based_days_9000_session_300_contribution_5_threshold_15_limit_50_skip_30"),
                        ],
                    )
                    .await;
                for r in similar.iter().flatten().take(50) {
                    if let Some(id) = r["recording_mbid"].as_str() {
                        candidates.push(("Listeners also play".into(), id.into()));
                    }
                }
            }
            Source::Producers => {
                for producer in a.producers.iter().filter(|p| p.name.to_lowercase() != main_artist).take(2) {
                    let group = format!("Also produced by {}", producer.name);
                    // Spread across their whole (alphabetical) list.
                    let all = self.produced_by(&producer.id).await;
                    let step = (all.len() / 40).max(1);
                    for (id, _) in all.into_iter().step_by(step).take(40) {
                        candidates.push((group.clone(), id));
                    }
                }
            }
            Source::Artists => {
                let Some(main) = a.artists.first() else { return Ok(Vec::new()) };
                let similar = self
                    .listenbrainz_labs(
                        "similar-artists",
                        &[
                            ("artist_mbids", main.id.as_str()),
                            ("algorithm", "session_based_days_7500_session_300_contribution_5_threshold_10_limit_100_filter_True_skip_30"),
                        ],
                    )
                    .await;
                for artist in similar.iter().flatten().take(8) {
                    let Some(id) = artist["artist_mbid"].as_str() else { continue };
                    let url = format!("https://api.listenbrainz.org/1/popularity/top-recordings-for-artist/{id}");
                    let Ok(res) = self.lb(&url).send().await else { continue };
                    let top: Vec<Value> = res.json().await.unwrap_or_default();
                    // Their 10 best-known songs; the best-fitting one is kept below.
                    for r in top.iter().take(10) {
                        if let Some(rid) = r["recording_mbid"].as_str() {
                            candidates.push(("From similar artists".into(), rid.into()));
                            one_per.insert(rid.into(), id.into());
                        }
                    }
                }
            }
            Source::Sound => {
                // Songs sharing the song's most telling tags, from the middle of
                // the popularity range so it isn't all mega-hits.
                let tags: Vec<&String> = seed.top_tags(3);
                if tags.is_empty() {
                    return Ok(Vec::new());
                }
                let mut found = self.tag_radio(&tags[..tags.len().min(2)], "and").await;
                if found.len() < 15 {
                    found.extend(self.tag_radio(&tags, "or").await);
                }
                for id in found.into_iter().take(80) {
                    candidates.push(("Same sound".into(), id));
                }
            }
        }

        // Tags, year and names for every candidate, in batches.
        let mut ids: Vec<String> = candidates.iter().map(|(_, id)| id.clone()).collect();
        ids.sort();
        ids.dedup();
        ids.retain(|id| *id != recording && *id != this);
        let meta = self.metadata(&ids).await;

        // How telling each of the song's tags is here: broad tags count less,
        // and so do tags most candidates share.
        let profiles: HashMap<&String, Profile> = meta.iter().map(|(id, m)| (id, Profile::of(m, ARTIST_WEIGHT))).collect();
        let spec = seed.specificity(profiles.values());

        // A song with hardly any tags of its own can't be judged by style (its
        // profile would be its artist's); then "listeners also play" is shown
        // in ListenBrainz's own order instead of being filtered.
        let weak_seed = seed.song_level.len() < 3;
        let trust_listeners = weak_seed && matches!(source, Source::Listeners);

        // Score, drop poor fits, then keep one song per similar artist.
        let mut scored: Vec<(String, String, f64, Profile)> = candidates
            .into_iter()
            .enumerate()
            .filter_map(|(i, (group, id))| {
                let profile = Profile::of(meta.get(&id)?, ARTIST_WEIGHT);
                if trust_listeners {
                    return Some((group, id, 1.0 - i as f64 * 0.001, profile));
                }
                // A slow, dark song and a club track can share tags; tags for
                // energy keep them apart.
                if seed.clashes_in_energy(&profile) {
                    return None;
                }
                let score = seed.fit(&profile, &spec);
                // Thinly tagged songs get a lower bar; the song-level and energy
                // checks above still keep the bad matches out.
                let bar = if seed.song_level.len() < 5 { MIN_FIT * 0.6 } else { MIN_FIT };
                (score >= bar).then_some((group, id, score, profile))
            })
            .collect();
        scored.sort_by(|x, y| y.2.total_cmp(&x.2));
        let mut kept_artist: HashSet<String> = HashSet::new();
        scored.retain(|(_, id, ..)| one_per.get(id).is_none_or(|artist| kept_artist.insert(artist.clone())));

        // Best fits per group, no repeats, at most two per artist, and none by
        // the analyzed song's own artist (this is for discovering others).
        let mut seen: HashSet<String> = HashSet::from([norm(&a.title, &main_artist)]);
        let mut per_artist: HashMap<(String, String), usize> = HashMap::new();
        let mut chosen: Vec<(String, String, Profile)> = Vec::new();
        let seed_is_remix = is_remix(&a.title);
        for (group, id, _, profile) in scored {
            if !main_artist.is_empty() && profile.artist.to_lowercase().contains(&main_artist) {
                continue;
            }
            // Originals, not remixes, edits or mashups (unless a remix is being analyzed).
            if !seed_is_remix && (is_remix(&profile.title) || profile.artist.to_lowercase().contains(" vs")) {
                continue;
            }
            if chosen.iter().filter(|(g, ..)| *g == group).count() >= PER_GROUP {
                continue;
            }
            // One song per artist for "Same sound" (variety), two elsewhere.
            let cap = if group == "Same sound" { 1 } else { 2 };
            let n = per_artist.entry((group.clone(), lead_artist(&profile.artist))).or_default();
            if *n >= cap || !seen.insert(norm(&profile.title, &profile.artist)) {
                continue;
            }
            *n += 1;
            chosen.push((group, id, profile));
        }

        // ISRCs only for the picks (MusicBrainz, 10 per search; a failed batch
        // just leaves those out).
        let mut isrcs: HashMap<String, String> = HashMap::new();
        let mut first_year: HashMap<String, u32> = HashMap::new(); // original release, not a reissue
        let pick_ids: Vec<&str> = chosen.iter().map(|(_, id, _)| id.as_str()).collect();
        for batch in pick_ids.chunks(10) {
            let query = batch.iter().map(|id| format!("rid:{id}")).collect::<Vec<_>>().join(" OR ");
            match self.musicbrainz.get("recording", &[("query", &query), ("limit", "10")], true).await {
                Ok(Some(found)) => {
                    for r in found["recordings"].as_array().into_iter().flatten() {
                        let Some(id) = r["id"].as_str() else { continue };
                        if let Some(isrc) = r["isrcs"][0].as_str() {
                            isrcs.insert(id.to_string(), isrc.to_string());
                        }
                        if let Some(year) = r["first-release-date"].as_str().and_then(|d| d.get(..4)?.parse().ok()) {
                            first_year.insert(id.to_string(), year);
                        }
                    }
                }
                Ok(None) => {}
                Err(e) => eprintln!("ISRC lookup batch failed: {e}"),
            }
        }

        let mut groups: Vec<Group> = Vec::new();
        for (mut group, id, profile) in chosen {
            if trust_listeners {
                group = "Listeners also play (not style-checked: this song has few tags)".into();
            }
            let song = Song {
                shared: seed.shared_with(&profile, &spec, 3),
                year: first_year.get(&id).copied().or(profile.year),
                title: profile.title,
                artist: profile.artist,
                isrc: isrcs.get(&id).cloned(), // the web app falls back to title + artist
            };
            match groups.iter_mut().find(|g| g.reason == group) {
                Some(g) => g.songs.push(song),
                None => groups.push(Group { reason: group, songs: vec![song] }),
            }
        }
        Ok(groups)
    }

    /// ListenBrainz details (tags, year, names) for recordings, 40 per request.
    async fn metadata(&self, ids: &[String]) -> HashMap<String, Value> {
        let mut out = HashMap::new();
        for batch in ids.chunks(40) {
            let url = format!(
                "https://api.listenbrainz.org/1/metadata/recording/?recording_mbids={}&inc=tag%20release%20artist",
                batch.join(",")
            );
            let Ok(res) = self.lb(&url).send().await else { continue };
            if let Ok(Value::Object(map)) = res.json::<Value>().await {
                out.extend(map);
            }
        }
        out
    }

    /// ListenBrainz tag radio: recordings carrying these tags, mid-popularity.
    async fn tag_radio(&self, tags: &[&String], operator: &str) -> Vec<String> {
        let mut query: Vec<(&str, &str)> = tags.iter().map(|t| ("tag", t.as_str())).collect();
        query.extend([("operator", operator), ("pop_begin", "25"), ("pop_end", "85"), ("count", "60")]);
        let Ok(res) = self.lb("https://api.listenbrainz.org/1/lb-radio/tags").query(&query).send().await else {
            return Vec::new();
        };
        let mut found: Vec<Value> = res.json().await.unwrap_or_default();
        // Songs that carry the tags themselves first; matches through their
        // album or artist only after.
        found.sort_by_key(|r| match r["source"].as_str() {
            Some("recording") => 0,
            Some("release-group") => 1,
            _ => 2,
        });
        found.iter().filter_map(|r| r["recording_mbid"].as_str().map(str::to_string)).collect()
    }

    /// Recordings a person produced (newest relations first as MusicBrainz
    /// lists them). Prolific producers have thousands, which is slow to fetch,
    /// so the list is cached for a month; a failure gives an empty list.
    async fn produced_by(&self, artist_id: &str) -> Vec<(String, String)> {
        if let Some(list) = self.produced.get(artist_id, PRODUCED_KEEP).await {
            return list;
        }
        let artist = match self.musicbrainz.get(&format!("artist/{artist_id}"), &[("inc", "recording-rels")], true).await {
            Ok(Some(a)) => a,
            Ok(None) => return Vec::new(),
            Err(e) => {
                eprintln!("Producer lookup for {artist_id} failed: {e}");
                return Vec::new();
            }
        };
        let list: Vec<(String, String)> = artist["relations"]
            .as_array()
            .into_iter()
            .flatten()
            .filter(|r| r["type"] == "producer")
            .filter_map(|r| Some((r["recording"]["id"].as_str()?.to_string(), r["recording"]["title"].as_str()?.to_string())))
            .take(200)
            .collect();
        self.produced.insert(artist_id.to_string(), list.clone()).await;
        list
    }

    /// A ListenBrainz request, with the user token when one is set
    /// (LISTENBRAINZ_TOKEN in .env): ListenBrainz now refuses some data, like
    /// an artist's most-played songs, without one.
    fn lb(&self, url: &str) -> reqwest::RequestBuilder {
        let request = self.http.get(url);
        match &self.listenbrainz_token {
            Some(token) => request.header("Authorization", format!("Token {token}")),
            None => request,
        }
    }

    /// ListenBrainz "labs" datasets; failures just mean no suggestions from them.
    async fn listenbrainz_labs(&self, dataset: &str, query: &[(&str, &str)]) -> Option<Vec<Value>> {
        let res = self.lb(&format!("https://labs.api.listenbrainz.org/{dataset}/json")).query(query).send().await.ok()?;
        res.json::<Vec<Value>>().await.ok()
    }
}

/// Adds MusicBrainz genres (votes × weight) to a running tally.
fn add_genres(genres: &mut Vec<(u64, String)>, list: &Value, weight: u64) {
    for g in list.as_array().into_iter().flatten() {
        if let Some(name) = g["name"].as_str() {
            let votes = g["count"].as_u64().unwrap_or(1) * weight;
            match genres.iter_mut().find(|(_, n)| n == name) {
                Some(entry) => entry.0 += votes,
                None => genres.push((votes, name.to_string())),
            }
        }
    }
}

/// Below this, a candidate shares too little of the song's style to suggest.
const MIN_FIT: f64 = 0.22;
/// How many of the song's tags it's judged by (its most telling ones).
const CORE_TAGS: usize = 8;

/// Tags that say nothing about how music sounds.
const NOISE_TAGS: &[&str] = &[
    "english", "seen live", "favorites", "favourite", "usa", "american", "british", "uk", "canadian", "canada",
    "male vocalists", "female vocalists", "spotify", "albums i own", "under 2000 listeners", "fixme", "laut.de",
    "offizielle charts", "billboard", "hot 100", "top 40", "number one", "single", "radio",
];

/// Also noise: chart, site and internal labels ("5+ wochen", "plattentests.de",
/// "ph_temp_checken") and release decades
/// ("2010s"; era comes from the release year). Short ones like "80s" stay:
/// they usually describe a sound, not a date.
fn is_noise(tag: &str) -> bool {
    NOISE_TAGS.contains(&tag)
        || tag.contains("wochen")
        || tag.contains("chart")
        || tag.contains("top 10")
        || tag.contains('.') // site labels: "laut.de", "plattentests.de"
        || tag.contains('_') // internal labels: "ph_temp_checken"
        || (tag.len() == 5 && tag.ends_with('s') && tag[..4].bytes().all(|b| b.is_ascii_digit()))
}

/// Weight of artist-level tags: they describe a whole career, not one song
/// (The Weeknd is "dance-pop", "The Birds Pt. 2" isn't).
const ARTIST_WEIGHT: f64 = 0.3;

/// A song's style: weighted tags, release year and energy. A tag weighs by
/// where it was given (the song itself 3, its album 1.5, its artist a little,
/// added up) and by how many people gave it (a single vote counts 0.4:
/// one-off tags are often wrong).
struct Profile {
    title: String,
    artist: String,
    year: Option<u32>,
    tags: HashMap<String, f64>,
    /// Tags given to the song or its album (not just its artist).
    song_level: HashSet<String>,
    /// From mood/energy tags: -1 slow and dark .. 1 club and party; None if no such tags.
    energy: Option<f64>,
}

impl Profile {
    /// The analyzed song: its own and its album's tags, with the artist's
    /// only filling in when the song has hardly any.
    fn of_seed(meta: &Value) -> Self {
        let profile = Self::of(meta, ARTIST_WEIGHT);
        if profile.song_level.len() >= 3 { profile } else { Self::of(meta, 1.0) }
    }

    fn of(meta: &Value, artist_weight: f64) -> Self {
        let mut tags = HashMap::new();
        let mut song_level = HashSet::new();
        for (level, weight) in [("recording", 3.0), ("release_group", 1.5), ("artist", artist_weight)] {
            for t in meta["tag"][level].as_array().into_iter().flatten() {
                let Some(name) = t["tag"].as_str().map(|n| n.trim().to_lowercase()) else { continue };
                if name.is_empty() || is_noise(&name) {
                    continue;
                }
                let votes = match t["count"].as_u64().unwrap_or(1) {
                    0 | 1 => 0.4,
                    2 => 0.7,
                    _ => 1.0,
                };
                if level != "artist" {
                    song_level.insert(name.clone());
                }
                // Summed across levels: a tag on the song, its album and its
                // artist is one people agree on.
                *tags.entry(name).or_insert(0.0) += weight * votes;
            }
        }
        let energy = energy_of(&song_level);
        Self {
            title: meta["recording"]["name"].as_str().unwrap_or_default().to_string(),
            artist: meta["artist"]["name"].as_str().unwrap_or_default().to_string(),
            year: meta["release"]["year"].as_u64().map(|y| y as u32),
            tags,
            song_level,
            energy,
        }
    }

    /// Two versions of one song as one profile: tags added up, song-level tags
    /// combined, energy re-read from them.
    fn merge(mut self, other: Profile) -> Profile {
        for (t, w) in other.tags {
            *self.tags.entry(t).or_insert(0.0) += w;
        }
        self.song_level.extend(other.song_level);
        self.energy = energy_of(&self.song_level);
        self.year = match (self.year, other.year) {
            (Some(a), Some(b)) => Some(a.min(b)),
            (a, b) => a.or(b),
        };
        self
    }

    /// Clearly slow/dark against clearly club/party (either way round).
    fn clashes_in_energy(&self, other: &Profile) -> bool {
        matches!((self.energy, other.energy), (Some(a), Some(b)) if (a <= -0.4 && b >= 0.4) || (a >= 0.4 && b <= -0.4))
    }

    /// The song reduced to its most telling tags (weight × breadth), so a song
    /// with dozens of tags, many stray, isn't scored against all of them.
    fn core(&self, n: usize) -> Profile {
        let mut tags: Vec<(&String, &f64)> = self.tags.iter().collect();
        tags.sort_by(|a, b| (b.1 * breadth(b.0)).total_cmp(&(a.1 * breadth(a.0))).then(a.0.cmp(b.0)));
        Profile {
            title: self.title.clone(),
            artist: self.artist.clone(),
            year: self.year,
            tags: tags.into_iter().take(n).map(|(t, w)| (t.clone(), *w)).collect(),
            song_level: self.song_level.clone(),
            energy: self.energy,
        }
    }

    /// How much each of this song's tags says about its sound (0..1): broad
    /// tags are damped, and tags that many of `pool` (the candidates) share
    /// count less than rare ones (inverse document frequency).
    fn specificity<'a>(&self, pool: impl Iterator<Item = &'a Profile>) -> HashMap<String, f64> {
        let pool: Vec<&Profile> = pool.collect();
        let n = pool.len().max(1) as f64;
        self.tags
            .keys()
            .map(|t| {
                let df = pool.iter().filter(|p| p.tags.contains_key(t)).count() as f64;
                let rarity = ((n + 1.0) / (df + 1.0)).ln() / (n + 1.0).ln(); // 0 (everyone has it) .. 1 (nobody)
                (t.clone(), breadth(t) * (0.4 + 0.6 * rarity))
            })
            .collect()
    }

    /// How well `other` fits this song: the share of this song's (specificity
    /// weighted) tag weight that `other` also has (0..1), plus a little for a
    /// nearby year.
    fn fit(&self, other: &Profile, spec: &HashMap<String, f64>) -> f64 {
        let weight = |t: &String, w: f64| w * spec.get(t).copied().unwrap_or(1.0);
        let total: f64 = self.tags.iter().map(|(t, w)| weight(t, *w)).sum();
        if total == 0.0 {
            return 0.0;
        }
        // Matching only through the other's artist tags doesn't count (that's
        // how a Disney-era pop song looked "alternative r&b").
        if !self.tags.keys().any(|t| other.song_level.contains(t)) {
            return 0.0;
        }
        let shared: f64 = self
            .tags
            .iter()
            .filter_map(|(t, w)| other.tags.get(t).map(|ow| weight(t, w.min(*ow))))
            .sum();
        let era = match (self.year, other.year) {
            (Some(a), Some(b)) if a.abs_diff(b) <= 3 => 0.1,
            (Some(a), Some(b)) if a.abs_diff(b) <= 8 => 0.05,
            _ => 0.0,
        };
        shared / total + era
    }

    /// The shared tags that say most about the sound, first.
    fn shared_with(&self, other: &Profile, spec: &HashMap<String, f64>, n: usize) -> Vec<String> {
        let mut shared: Vec<(&String, f64)> = self
            .tags
            .iter()
            .filter_map(|(t, w)| other.tags.get(t).map(|ow| (t, w.min(*ow) * spec.get(t).copied().unwrap_or(1.0))))
            .collect();
        shared.sort_by(|a, b| b.1.total_cmp(&a.1).then(a.0.cmp(b.0)));
        shared.into_iter().take(n).map(|(t, _)| t.clone()).collect()
    }

    /// The most telling tags: the song's own, specific ones first (e.g.
    /// "synth-pop" before "chill"), for finding songs with the same sound.
    fn top_tags(&self, n: usize) -> Vec<&String> {
        let mut tags: Vec<(&String, f64)> = self.tags.iter().map(|(t, w)| (t, w * breadth(t))).collect();
        tags.sort_by(|a, b| b.1.total_cmp(&a.1).then(a.0.cmp(b.0)));
        tags.into_iter().take(n).map(|(t, _)| t).collect()
    }
}

/// How much a tag can say about a sound on its own: very broad genres and
/// moods are damped (1.0 for everything else, e.g. "synth-pop").
fn breadth(tag: &str) -> f64 {
    const BROAD: &[&str] = &[
        "pop", "rock", "r&b", "rnb", "hip hop", "hip-hop", "rap", "dance", "soul", "jazz", "alternative", "indie",
        "chill", "mellow", "sad", "happy", "dark", "love", "party", "summer", "upbeat", "ballad", "classic",
        "singer-songwriter", "acoustic", "instrumental", "experimental", "beautiful", "catchy", "energetic",
    ];
    const MEDIUM: &[&str] = &["electronic", "electronica", "contemporary r&b", "dance-pop", "house", "funk", "disco"];
    if BROAD.contains(&tag) {
        0.35
    } else if MEDIUM.contains(&tag) {
        0.65
    } else {
        1.0
    }
}

/// "Ellie Goulding & Madeon" -> "ellie goulding", so collaborations count
/// toward the lead artist's limit.
fn lead_artist(credit: &str) -> String {
    let lower = credit.to_lowercase();
    let cut = [" & ", " feat", " ft.", ", ", " x ", " with ", " vs"]
        .iter()
        .filter_map(|sep| lower.find(sep))
        .min()
        .unwrap_or(lower.len());
    lower[..cut].trim().to_string()
}

fn is_remix(title: &str) -> bool {
    let t = title.to_lowercase();
    ["remix", " edit)", " edit]", " mix)", "radio edit", "sped up", "slowed", "instrumental", "mashup"].iter().any(|w| t.contains(w))
}

/// Energy from mood tags given to the song or its album: -1 (slow, dark) to
/// 1 (club, party); None when there are no such tags. A stand-in for tempo
/// and energy, which aren't available.
fn energy_of(tags: &HashSet<String>) -> Option<f64> {
    const LOW: &[&str] = &[
        "ballad", "downtempo", "slow", "slowcore", "chill", "chillout", "mellow", "sad", "melancholic", "melancholy",
        "dark", "ambient", "trip hop", "trip-hop", "quiet storm", "sleep", "calm", "relaxed", "relaxing",
        "atmospheric", "lo-fi", "dream pop", "sadcore", "moody", "haunting", "soft",
    ];
    const HIGH: &[&str] = &[
        "dance", "dance-pop", "edm", "electro house", "house", "big room", "club", "party", "upbeat", "energetic",
        "eurodance", "electropop", "dubstep", "drum and bass", "hardstyle", "techno", "trance", "electro", "bounce",
        "festival", "hype", "workout",
    ];
    let low = tags.iter().filter(|t| LOW.contains(&t.as_str())).count() as f64;
    let high = tags.iter().filter(|t| HIGH.contains(&t.as_str())).count() as f64;
    (low + high > 0.0).then(|| (high - low) / (high + low))
}

/// "The Birds, Pt. 2 (2023 Remaster)" -> "The Birds, Pt. 2".
fn title_base(title: &str) -> String {
    title.split(['(', '[']).next().unwrap_or(title).split(" - ").next().unwrap_or(title).trim().to_string()
}

fn norm(title: &str, artist: &str) -> String {
    let t: String = title.to_lowercase().chars().take_while(|c| *c != '(' && *c != '[').filter(|c| c.is_alphanumeric()).collect();
    format!("{t}|{}", artist.to_lowercase())
}

fn valid_isrc(isrc: &str) -> bool {
    isrc.len() == 12 && isrc.bytes().all(|b| b.is_ascii_alphanumeric())
}

fn upstream(what: &'static str) -> impl FnOnce(reqwest::Error) -> StatusCode {
    move |e| {
        eprintln!("{what} failed: {e}");
        StatusCode::BAD_GATEWAY
    }
}

/// GET /api/analyze/{isrc}
pub async fn analyze_handler(State(s): State<Arc<DiscoverService>>, Path(isrc): Path<String>) -> Result<Json<Analysis>, StatusCode> {
    if !valid_isrc(&isrc) {
        return Err(StatusCode::BAD_REQUEST);
    }
    s.analysis(&isrc.to_ascii_uppercase()).await.map(Json).map_err(upstream("Analysis"))
}

#[derive(Deserialize)]
pub struct SimilarQuery {
    source: Source,
}

/// GET /api/similar/{isrc}?source=listeners|producers|artists
pub async fn similar_handler(
    State(s): State<Arc<DiscoverService>>,
    Path(isrc): Path<String>,
    Query(q): Query<SimilarQuery>,
) -> Result<Json<Vec<Group>>, StatusCode> {
    if !valid_isrc(&isrc) {
        return Err(StatusCode::BAD_REQUEST);
    }
    let isrc = isrc.to_ascii_uppercase();
    let key = format!("{isrc}|{}", q.source as u8);
    if let Some(found) = s.suggestions.get(&key, KEEP).await {
        return Ok(Json(found));
    }
    let found = s.suggestions(&isrc, q.source).await.map_err(upstream("Similar songs"))?;
    if !found.is_empty() {
        s.suggestions.insert(key, found.clone()).await; // empty results are retried next time
    }
    Ok(Json(found))
}
