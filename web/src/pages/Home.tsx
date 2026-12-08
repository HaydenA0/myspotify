import { useEffect, useState } from 'react'
import { Link } from 'react-router'
import ArtistLink from '../components/ArtistLink'
import { HoldForAbout } from '../components/Genius'
import CrossfadeImage from '../components/CrossfadeImage'
import { HoverBackdrop } from '../components/LibraryTiles'
import { openFullPlayer } from '../lib/events'
import { songState } from '../lib/songLink'
import { playingPath, runPlayingName } from '../lib/run'
import { useSongFont } from '../lib/genreFont'
import { displayTitle } from '../lib/title'
import { currentPosition, useNowPlaying } from '../lib/player'
import { getAlbum, getPlaylist } from '../spotify'

// Home: what's playing, alone in the middle of the window, which is washed
// in its colors. Your playlists are a key away (P), saved albums and artists
// too (S), as are your catalogues (C).
export default function Home() {
  const playing = useNowPlaying()
  const nowCover = playing.track?.album.imageLarge ?? playing.track?.album.image

  return (
    // isolate: lets the fixed backdrop (-z-10) sit above this div's black background.
    <div className="relative isolate min-h-screen bg-black text-white antialiased">
      <HoverBackdrop url={nowCover ?? null} />
      <main className="grid min-h-screen place-items-center px-4 sm:px-8">
        <NowPlayingCard />
      </main>
    </div>
  )
}


// What's playing (or last played): cover, song (to its album), artists, where
// it plays from, and a thin progress line. The cover opens the full player.
function NowPlayingCard() {
  const now = useNowPlaying()
  const { track, paused, context, repeat } = now
  const [contextName, setContextName] = useState<string | null>(null)
  const [fill, setFill] = useState<HTMLDivElement | null>(null)
  // The title's width, followed as it changes (song, window size), for the progress line.
  const font = useSongFont(track) // the song's font, as in the full player
  const [titleEl, setTitleEl] = useState<HTMLParagraphElement | null>(null)
  const [titleWidth, setTitleWidth] = useState(0)
  useEffect(() => {
    if (!titleEl) return
    const observer = new ResizeObserver(() => setTitleWidth(titleEl.getBoundingClientRect().width))
    observer.observe(titleEl)
    return () => observer.disconnect()
  }, [titleEl])

  const [, kind, contextId] = context?.split(':') ?? []
  useEffect(() => {
    setContextName(null)
    if (!contextId || (kind !== 'playlist' && kind !== 'album')) return
    let cancelled = false
    ;(kind === 'playlist' ? getPlaylist(contextId) : getAlbum(contextId))
      .then((x) => !cancelled && setContextName(x.name))
      .catch(() => {})
    return () => {
      cancelled = true
    }
  }, [kind, contextId])

  // Progress without re-rendering every frame.
  useEffect(() => {
    let frame = 0
    const tick = () => {
      if (fill && now.track?.duration) fill.style.width = `${(currentPosition(now) / now.track.duration) * 100}%`
      frame = requestAnimationFrame(tick)
    }
    tick()
    return () => cancelAnimationFrame(frame)
  }, [now, fill])

  if (!track) return null
  const cover = track.album.imageLarge ?? track.album.image
  const { title, tags } = displayTitle(track.name)

  return (
    // Sized to its content and centered as a whole: a big cover filling the
    // empty page, the song beside it (under it in a narrow window).
    <section className="mx-auto flex w-fit max-w-6xl flex-col items-center gap-8 lg:flex-row lg:gap-14">
      <button
        onClick={openFullPlayer}
        aria-label="Open the player"
        className="size-[min(62vh,80vw,36rem)] shrink-0 overflow-hidden rounded-2xl shadow-[0_40px_100px_-20px_rgb(0_0_0/0.85)] ring-1 ring-white/10 transition duration-500 hover:scale-[1.015]"
      >
        <span className={`block size-full transition duration-500 ${paused ? 'brightness-75' : ''}`}>
          <CrossfadeImage
            src={cover}
            className="size-full object-cover"
            fallback={<span className="grid size-full place-items-center bg-white/10 text-8xl text-white/30">♪</span>}
          />
        </span>
      </button>
      <div className="w-full max-w-xl min-w-0 lg:w-auto">
        <div className="flex items-baseline gap-3">
          <p ref={setTitleEl} className="min-w-0 truncate text-4xl font-bold tracking-tight sm:text-5xl" style={font}>
            {track.album.id ? (
              <Link
                to={track.album.catalogue ? `/catalogue/${track.album.catalogue}` : `/album/${track.album.id}`}
                state={songState(track.uri)}
                viewTransition
                className="transition hover:underline underline-offset-4"
              >
                <HoldForAbout track={track}>{title}</HoldForAbout>
              </Link>
            ) : (
              <HoldForAbout track={track}>{title}</HoldForAbout>
            )}
          </p>
          {/* Version tags (LIVE, REMIX…), then R when repeating this song. */}
          {tags.map((tag) => (
            <span key={tag} className="shrink-0 text-xs font-bold tracking-[0.2em] text-white/45">
              {tag}
            </span>
          ))}
          {repeat === 'track' && (
            <span title="Repeating this song" className="shrink-0 text-sm font-bold text-white/70">
              R
            </span>
          )}
        </div>
        <p className="mt-2 truncate text-xl text-white/70">
          {track.artists.map((a, i) => (
            <span key={a.id ?? a.name}>
              {i > 0 && ', '}
              <ArtistLink artist={a} />
            </span>
          ))}
        </p>
        {(runPlayingName(context, track.uri) ?? contextName) && (
          <p className="mt-1 truncate text-sm text-white/45">
            Playing from{' '}
            <Link to={playingPath(context, track.uri) ?? `/${kind}/${contextId}`} state={songState(track.uri)} viewTransition className="text-white/70 transition hover:text-white hover:underline underline-offset-4">
              {runPlayingName(context, track.uri) ?? contextName}
            </Link>
          </p>
        )}
        {/* As long as the title. */}
        <div className="mt-4 h-1 max-w-full overflow-hidden rounded-full bg-white/10" style={{ width: titleWidth || undefined }}>
          <div ref={setFill} className={`h-full rounded-full transition-colors ${paused ? 'bg-white/30' : 'bg-white/80'}`} />
        </div>
      </div>
    </section>
  )
}



