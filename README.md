# myspotify

My own Spotify app for Linux: a minimal, dark player built around the album
covers. A Rust server runs Spotify's official headless player (Soloist) on
this computer and serves a React app that opens in its own window.

![Home](screenshots/home.png)

## Features

### Playing
- Plays on this computer through Spotify Soloist, or on any of your Spotify devices
- Everything works from the keyboard: Space, ← / →, Shift + ← / →, R (repeat), and more (press ? to see them all)
- Volume slider in the settings
- Main and secondary queues: start something else and a "Back to …" button takes you back where you were, and it returns on its own when the detour ends
- Alt + click (or right-click "Play as main") makes a song the main queue
- Small loops: select a few songs, right-click "Repeat these N"
- "Restart player" button, and the player restarts itself when Spotify loses it
- Shows up as "myspotify" to `playerctl` and media keys

### Full player and lyrics
- Full player (F) with synced lyrics and a background that moves with the music
- The song's title font changes with the artist's genre
- Smooth picture transitions between songs
- Genius notes: lines with a note are marked, rest on one to read it
- Click the song name for what Genius says about the song, or the album title for the album

### Epic mode
- Press F twice: the cover fills the screen and the lyrics come word by word, glowing, with motion blur

### Library
- Home shows only what's playing, with a big cover
- Playlists and mixes (P), saved artists and albums (S)
- Save artists
- Edit your playlists: drag to reorder, multi-select, delete, undo / redo
- A bucket to collect songs and drop them into playlists (B)
- Tabs, global search (/), and Spotify links pasted with Ctrl + V
- Artist pages with banners and photos, album pages with credits
- Song discovery and analysis (similar songs, other versions)

### Catalogues
- Your own version of an album: add, remove and reorder its songs, and it still looks and plays like the album (saved as a private playlist, so it works on your phone too)
- All of them on one page (C), by artist
- Catalogue runs: Ctrl + click catalogues to number them, then play through them in order

## Screenshots

| | |
|---|---|
| ![Full player](screenshots/fullplayer.png) | ![Epic mode](screenshots/epicmode.png) |
| Full player | Epic mode |
| ![Artist page](screenshots/artistpage1.png) | ![Artist page](screenshots/artistpage2.png) |
| Artist page | Artist page |
| ![Album](screenshots/album1.png) | ![Catalogues](screenshots/catalogues.png) |
| Album | Catalogues |

## Setup

Needs Spotify Premium, Rust, Node.js and Chromium (Linux, PipeWire).

1. Create an app at the [Spotify developer dashboard](https://developer.spotify.com/dashboard) with the redirect URI `http://127.0.0.1:4321/callback`
2. Copy `.env.example` to `.env` and fill in your client ID (and optionally a Soloist API key and a Genius token)
3. Run `python3 install.py` to build it, start it at login and add it to your app launcher
4. After changing the code, run `python3 update.py`
