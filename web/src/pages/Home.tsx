import { useEffect, useState } from 'react'
import { Link, useNavigate } from 'react-router'
import { AuthError, describeError, logout } from '../auth'
import ArtistLink from '../components/ArtistLink'
import { HoldForAbout } from '../components/Genius'
import CrossfadeImage from '../components/CrossfadeImage'
import { openFullPlayer } from '../lib/events'
import { songState } from '../lib/songLink'
import { playingPath, runPlayingName } from '../lib/run'
import { useSongFont } from '../lib/genreFont'
import { displayTitle } from '../lib/title'
import { hasMixTag } from '../lib/locks'
import { currentPosition, useNowPlaying } from '../lib/player'
import { useDataVersion } from '../lib/useDataVersion'
import { Highlight, useSearch } from '../search'
import { getAlbum, getMe, getMyPlaylists, getPlaylist, getSavedAlbums, type Playlist, type SavedAlbum } from '../spotify'

// Home: what's playing, then your mixes, playlists and saved albums. The
// page is washed in the playing song's colors; hovering a cover tints it
// with that cover's instead.
export default function Home() {
  const navigate = useNavigate()
  const [playlists, setPlaylists] = useState<Playlist[] | null>(null)
  const [albums, setAlbums] = useState<SavedAlbum[] | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [hovered, setHovered] = useState<string | null>(null) // cover under the mouse
  const { matches } = useSearch()
  const version = useDataVersion()
  const playing = useNowPlaying()
  const nowCover = playing.track?.album.imageLarge ?? playing.track?.album.image

  useEffect(() => {
    getMe()
      .then((me) => getMyPlaylists(me.id))
      .then((p) => {
        setPlaylists(p)
        setError(null) // e.g. recovered after a rate-limit block
      })
      .catch((e: Error) => {
        console.error(e)
        if (e instanceof AuthError) {
          logout()
          navigate('/login', { replace: true })
        } else {
          setError(describeError(e))
        }
      })
    getSavedAlbums()
      .then(setAlbums)
      .catch((e: Error) => {
        console.error(e)
        setAlbums([])
      })
  }, [navigate, version])

  const shown = playlists?.filter((p) => matches(p.name))
  const mixes = shown?.filter((p) => hasMixTag(p.description)) ?? []
  const others = shown?.filter((p) => !hasMixTag(p.description)) ?? []
  const shownAlbums = albums?.filter((a) => matches(a.name, ...a.artists.map((ar) => ar.name))) ?? []

  return (
    // isolate: lets the fixed backdrop (-z-10) sit above this div's black background.
    <div className="relative isolate min-h-screen bg-black text-white antialiased">
      {/* The playing song's colors wash the page; a hovered cover takes over. */}
      <HoverBackdrop url={hovered ?? nowCover ?? null} />

      <main className="mx-auto max-w-7xl space-y-14 px-4 pt-20 pb-14 sm:px-8 sm:pt-24">
        <NowPlayingCard />

        {error ? (
          <div className="space-y-4 text-center">
            <p className="text-neutral-400">Couldn't load your playlists: {error}</p>
            <button
              onClick={() => window.location.reload()}
              className="rounded-full border border-neutral-700 px-5 py-2 text-sm transition hover:border-white"
            >
              Retry
            </button>
          </div>
        ) : playlists === null ? (
          <Section title="Your playlists">
            <Grid>
              {Array.from({ length: 10 }, (_, i) => (
                <div key={i} className="space-y-3 animate-pulse">
                  <div className="aspect-square rounded-md bg-neutral-900" />
                  <div className="mx-auto h-4 w-3/4 rounded bg-neutral-900" />
                </div>
              ))}
            </Grid>
          </Section>
        ) : (
          <>
            {mixes.length > 0 && (
              <Section title="Mixes">
                <Grid>
                  {mixes.map((p) => (
                    <PlaylistCard key={p.id} playlist={p} onHover={setHovered} />
                  ))}
                </Grid>
              </Section>
            )}
            <Section title="Your playlists">
              {playlists.length === 0 ? (
                <p className="text-center text-neutral-500">You haven't created any playlists yet.</p>
              ) : others.length === 0 ? (
                <p className="text-center text-neutral-500">{mixes.length ? 'Only mixes match.' : 'No matches.'}</p>
              ) : (
                <Grid>
                  {others.map((p) => (
                    <PlaylistCard key={p.id} playlist={p} onHover={setHovered} />
                  ))}
                </Grid>
              )}
            </Section>
          </>
        )}

        {shownAlbums.length > 0 && (
          <Section title="Saved albums">
            <Grid>
              {shownAlbums.map((a) => (
                <AlbumTile key={a.id} album={a} onHover={setHovered} />
              ))}
            </Grid>
          </Section>
        )}
      </main>
    </div>
  )
}

function Section({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <section>
      <h2 className="mb-8 text-center text-3xl sm:text-4xl font-bold tracking-tight">{title}</h2>
      {children}
    </section>
  )
}

// A cover blurred behind the page; crossfades when it changes.
function HoverBackdrop({ url }: { url: string | null }) {
  const [shown, setShown] = useState<string[]>([])
  useEffect(() => {
    if (url) setShown((prev) => [...prev.filter((u) => u !== url).slice(-1), url])
  }, [url])
  return (
    <div aria-hidden className="pointer-events-none fixed inset-0 -z-10 overflow-hidden">
      {shown.map((u) => (
        <img
          key={u}
          src={u}
          alt=""
          className={`backdrop-wander absolute inset-0 size-full scale-125 object-cover blur-(--backdrop-blur) saturate-150 transition-opacity duration-700 ${
            u === url ? 'opacity-[calc(var(--backdrop-opacity)*0.8)]' : 'opacity-0'
          }`}
        />
      ))}
      <div className="absolute inset-0 bg-gradient-to-b from-black/20 via-black/50 to-black/80 opacity-(--backdrop-shade)" />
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
    // Sized to its content and centered as a whole (cover + text).
    <section className="mx-auto flex w-fit max-w-3xl items-center gap-6 sm:gap-8">
      <button
        onClick={openFullPlayer}
        aria-label="Open the player"
        className="size-28 shrink-0 overflow-hidden rounded-xl shadow-2xl shadow-black/60 ring-1 ring-white/10 transition hover:scale-[1.03] sm:size-40"
      >
        <span className={`block size-full transition duration-500 ${paused ? 'brightness-75' : ''}`}>
          <CrossfadeImage
            src={cover}
            className="size-full object-cover"
            fallback={<span className="grid size-full place-items-center bg-white/10 text-4xl text-white/30">♪</span>}
          />
        </span>
      </button>
      <div className="min-w-0">
        <div className="flex items-baseline gap-3">
          <p ref={setTitleEl} className="min-w-0 truncate text-3xl font-bold tracking-tight sm:text-4xl" style={font}>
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
        <p className="mt-1 truncate text-lg text-white/70">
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

function Grid({ children }: { children: React.ReactNode }) {
  return (
    // Flex-wrap rather than CSS grid so a partly filled last row stays centered.
    // Each card is sized as if in an N-column grid (N-1 gaps of 1.25rem).
    <div className="flex flex-wrap justify-center gap-x-5 gap-y-8 *:w-[calc((100%-1.25rem)/2)] sm:*:w-[calc((100%-2.5rem)/3)] md:*:w-[calc((100%-3.75rem)/4)] lg:*:w-[calc((100%-5rem)/5)]">
      {children}
    </div>
  )
}

function PlaylistCard({ playlist, onHover }: { playlist: Playlist; onHover: (cover: string | null) => void }) {
  const cover = playlist.images?.[0]?.url

  return (
    <Link
      to={`/playlist/${playlist.id}`}
      viewTransition
      onMouseEnter={() => onHover(cover ?? null)}
      onMouseLeave={() => onHover(null)}
      className="group block text-center space-y-3 focus:outline-none"
    >
      <div className="relative aspect-square overflow-hidden rounded-md bg-neutral-900 ring-1 ring-neutral-800 transition group-hover:ring-white group-focus-visible:ring-white">
        {cover ? (
          <img
            src={cover}
            alt=""
            loading="lazy"
            className="size-full object-cover transition duration-500 group-hover:scale-105"
            style={{ viewTransitionName: `cover-${playlist.id}` }} // morphs into the playlist page's cover
          />
        ) : (
          <div className="size-full grid place-items-center text-4xl text-neutral-700">♪</div>
        )}
        {hasMixTag(playlist.description) && (
          <span className="absolute top-2 right-2 rounded-full bg-black/60 px-2 py-0.5 text-[10px] font-bold tracking-[0.2em] text-white/90 backdrop-blur">
            MIX
          </span>
        )}
      </div>
      <p className="truncate font-bold"><Highlight text={playlist.name} /></p>
    </Link>
  )
}

// A saved album: cover and name to its page, artists to theirs.
function AlbumTile({ album, onHover }: { album: SavedAlbum; onHover: (cover: string | null) => void }) {
  const cover = album.images[0]?.url
  return (
    <div className="group space-y-2 text-center" onMouseEnter={() => onHover(cover ?? null)} onMouseLeave={() => onHover(null)}>
      <Link to={`/album/${album.id}`} viewTransition className="block space-y-3 focus:outline-none">
        <div className="aspect-square overflow-hidden rounded-md bg-neutral-900 ring-1 ring-neutral-800 transition group-hover:ring-white">
          {cover ? (
            <img
              src={cover}
              alt=""
              loading="lazy"
              className="size-full object-cover transition duration-500 group-hover:scale-105"
              style={{ viewTransitionName: `cover-${album.id}` }} // morphs into the album page's cover
            />
          ) : (
            <div className="grid size-full place-items-center text-4xl text-neutral-700">♪</div>
          )}
        </div>
        <p className="truncate font-bold"><Highlight text={album.name} /></p>
      </Link>
      <p className="truncate text-sm text-white/50">
        {album.artists.map((a, i) => (
          <span key={a.id ?? a.name}>
            {i > 0 && ', '}
            <ArtistLink artist={a} />
          </span>
        ))}
      </p>
    </div>
  )
}
