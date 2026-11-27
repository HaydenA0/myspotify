mod artist_images;
mod credits;
mod disk_cache;
mod musicbrainz;

use std::time::Duration;

use axum::{Router, routing::get};
use tower_http::services::{ServeDir, ServeFile};

#[tokio::main]
async fn main() {
    dotenvy::dotenv().ok();

    // MusicBrainz asks clients to identify themselves; a contact is optional.
    let user_agent = match std::env::var("MUSICBRAINZ_CONTACT") {
        Ok(contact) if !contact.is_empty() => format!("myspotify/0.1 ( {contact} )"),
        _ => "myspotify/0.1 (personal project)".to_string(),
    };
    let http = reqwest::Client::builder().user_agent(user_agent).timeout(Duration::from_secs(15)).build().unwrap();
    let musicbrainz = musicbrainz::MusicBrainz::new(http.clone());

    let frontend = ServeDir::new("web/dist").fallback(ServeFile::new("web/dist/index.html"));

    let images = Router::new()
        .route("/api/artist/{id}/images", get(artist_images::handler))
        .with_state(artist_images::ArtistImageService::new(http, musicbrainz.clone()));
    let credits = Router::new()
        .route("/api/credits/isrc/{isrc}", get(credits::track_handler))
        .route("/api/credits/album-isrcs", get(credits::album_handler))
        .route("/api/artist/{id}/genres", get(credits::genres_handler))
        .with_state(credits::CreditsService::new(musicbrainz));

    let app = Router::new()
        .route("/api/hello", get(|| async { "Hello, world!" }))
        .merge(images)
        .merge(credits)
        .fallback_service(frontend);

    let port = std::env::var("PORT").unwrap_or_else(|_| "4321".into());
    let addr = format!("127.0.0.1:{port}");
    let listener = tokio::net::TcpListener::bind(&addr).await.unwrap();
    println!("Hello, world! Listening on http://{addr}");
    axum::serve(listener, app).await.unwrap();
}
