mod artist_images;
mod beats;
mod credits;
mod discover;
mod disk_cache;
mod genius;
mod lyrics;
mod musicbrainz;
mod playback;
mod mpris;
mod soloist;
mod soloist_link;
mod window;

use std::time::Duration;

use axum::{Router, routing::get};
use tower_http::services::{ServeDir, ServeFile};

#[tokio::main]
async fn main() {
    dotenvy::dotenv().ok();
    // librespot reports through `log`: show its info (and our playback) lines;
    // RUST_LOG overrides, e.g. RUST_LOG=librespot=debug.
    env_logger::Builder::from_env(
        env_logger::Env::default().default_filter_or("librespot=info,myspotify=info"),
    )
    .init();
    // Two TLS engines get compiled in (reqwest brings aws-lc-rs, librespot
    // ring), and rustls won't pick one by itself: choose it up front.
    let _ = rustls::crypto::aws_lc_rs::default_provider().install_default();

    // MusicBrainz asks clients to identify themselves; a contact is optional.
    let user_agent = match std::env::var("MUSICBRAINZ_CONTACT") {
        Ok(contact) if !contact.is_empty() => format!("myspotify/0.1 ( {contact} )"),
        _ => "myspotify/0.1 (personal project)".to_string(),
    };
    // A generous timeout: some MusicBrainz lists (e.g. a prolific producer's) are big.
    let http = reqwest::Client::builder()
        .user_agent(user_agent)
        .timeout(Duration::from_secs(45))
        .build()
        .unwrap();
    let musicbrainz = musicbrainz::MusicBrainz::new(http.clone());

    let frontend = ServeDir::new("web/dist").fallback(ServeFile::new("web/dist/index.html"));

    let images = Router::new()
        .route("/api/artist/{id}/images", get(artist_images::handler))
        .with_state(artist_images::ArtistImageService::new(
            http.clone(),
            musicbrainz.clone(),
        ));
    let credits = Router::new()
        .route("/api/credits/isrc/{isrc}", get(credits::track_handler))
        .route("/api/credits/album-isrcs", get(credits::album_handler))
        .route("/api/artist/{id}/genres", get(credits::genres_handler))
        .with_state(credits::CreditsService::new(musicbrainz.clone()));
    let discover = Router::new()
        .route("/api/analyze/{isrc}", get(discover::analyze_handler))
        .route("/api/similar/{isrc}", get(discover::similar_handler))
        .with_state(discover::DiscoverService::new(http.clone(), musicbrainz));
    let playback = Router::new()
        .route("/api/playback/status", get(playback::status_handler))
        .route(
            "/api/playback/login",
            axum::routing::post(playback::login_handler),
        )
        .route("/api/playback/lyrics/{id}", get(playback::lyrics_handler))
        .with_state(playback::PlaybackService::new(http.clone()));
    let soloist_service = soloist::SoloistService::new(http.clone());
    let window = Router::new()
        .route("/api/window", get(window::handler))
        .with_state(window::Windows::new(soloist_service.clone()));
    let soloist = Router::new()
        .route("/api/soloist/status", get(soloist::status_handler))
        .route("/api/soloist/restart", axum::routing::post(soloist::restart_handler))
        .with_state(soloist_service.clone());
    let soloist_link = Router::new()
        .route("/api/soloist/events", get(soloist_link::events_handler))
        .route(
            "/api/soloist/command",
            axum::routing::post(soloist_link::command_handler),
        )
        .with_state({
            let link = soloist_link::SoloistLink::new(soloist_service);
            mpris::start(std::sync::Arc::clone(&link));
            link
        });
    let lyrics = Router::new()
        .route("/api/lyrics", get(lyrics::handler))
        .with_state(lyrics::LyricsService::new(http.clone()));

    let genius = Router::new()
        .route("/api/genius/song", get(genius::song_handler))
        .route("/api/genius/album", get(genius::album_handler))
        .with_state(genius::GeniusService::new(http.clone()));

    let app = Router::new()
        .route("/api/hello", get(|| async { "Hello, world!" }))
        .merge(images)
        .merge(credits)
        .merge(lyrics)
        .merge(genius)
        .merge(discover)
        .merge(playback)
        .merge(soloist)
        .merge(window)
        .merge(soloist_link)
        .route_service(
            "/api/beats",
            get(beats::handler).with_state(beats::Beats::new()),
        )
        .fallback_service(frontend);

    let port = std::env::var("PORT").unwrap_or_else(|_| "4321".into());
    let addr = format!("127.0.0.1:{port}");
    let listener = tokio::net::TcpListener::bind(&addr).await.unwrap();
    println!("Hello, world! Listening on http://{addr}");
    axum::serve(listener, app).await.unwrap();
}
