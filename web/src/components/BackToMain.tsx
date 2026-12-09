import { useEffect, useRef, useState } from 'react'
import { catalogueOfContext } from '../lib/catalogues'
import { backToMain, stayHere, useLoop, useMainQueue, type PlayingTrack } from '../lib/player'
import { runPlayingName } from '../lib/run'
import { withoutFeatures } from '../lib/title'
import { getAlbum, getAlbumTracks, getPlaylist, getPlaylistTracks, type Track } from '../spotify'

function knownName(context: string | null, kind: string | undefined, track: PlayingTrack | null) {
  const inRun = runPlayingName(context, track?.uri)
  if (inRun) return inRun
  const catalogue = catalogueOfContext(context)
  if (catalogue) return catalogue.name
  if (context?.includes(':collection')) return 'Liked Songs'
  if (kind === 'album') return track?.album.name ?? null
  if (!context && track) return withoutFeatures(track.name)
  return null
}

// The main queue's name: its catalogue (in a run, the one it was left in),
// playlist or album; a song played on its own is its own name.
function useMainName(context: string | null, track: PlayingTrack | null) {
  const [playlistName, setPlaylistName] = useState<string | null>(null)
  const [, kind, id] = context?.split(':') ?? []
  const known = knownName(context, kind, track)
  useEffect(() => {
    setPlaylistName(null)
    if (known || kind !== 'playlist') return
    let cancelled = false
    getPlaylist(id)
      .then((p) => !cancelled && setPlaylistName(p.name))
      .catch(() => {})
    return () => {
      cancelled = true
    }
  }, [known, kind, id])
  return known ?? playlistName
}

// The songs of the main queue's playlist or album, asked once per visit.
const songsOf = new Map<string, Promise<Track[]>>()
function contextSongs(context: string): Promise<Track[]> | null {
  const [, kind, id] = context.split(':')
  if (kind !== 'playlist' && kind !== 'album') return null
  let songs = songsOf.get(context)
  if (!songs) {
    songs = (kind === 'playlist' ? getPlaylistTracks(id) : getAlbum(id).then(getAlbumTracks)).catch(() => {
      songsOf.delete(context)
      return []
    })
    songsOf.set(context, songs)
  }
  return songs
}

// What comes after the remembered song in the main queue (when asked for).
function useUpNext(context: string | null, uri: string | undefined, wanted: boolean) {
  const [next, setNext] = useState<Track[] | null>(null)
  useEffect(() => {
    setNext(null)
    if (!wanted || !context || !uri) return
    const songs = contextSongs(context)
    if (!songs) return
    let cancelled = false
    songs.then((all) => {
      if (cancelled) return
      const at = all.findIndex((t) => t.uri === uri)
      setNext(at < 0 ? [] : all.slice(at + 1, at + 6))
    })
    return () => {
      cancelled = true
    }
  }, [context, uri, wanted])
  return next
}

const clock = (ms: number) => {
  const s = Math.max(0, Math.floor(ms / 1000))
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`
}

const KIND: Record<string, string> = { playlist: 'Playlist', album: 'Album', artist: 'Artist', show: 'Show' }

// On a detour from the main queue: a small ↩ just right of the bar (at the
// bottom middle where there's no bar). Click it to go back. Rest on it and it opens up to show
// the main queue: where it was playing from, the song and second it was
// left at, and what comes next there; × stays with what's playing instead.
export default function BackToMain({ besideBar, accent }: { besideBar?: boolean; accent?: string }) {
  const queue = useMainQueue()
  const looping = useLoop() !== null // a loop is always a detour: no "stay here"
  const track = queue?.main.track ?? null
  const context = queue?.main.context ?? null
  const name = useMainName(context, track)
  const [open, setOpen] = useState(false)
  const timer = useRef(0)
  const upNext = useUpNext(context, track?.uri, open)
  useEffect(() => () => window.clearTimeout(timer.current), [])
  if (!queue?.onDetour || !track) return null

  const [, kind] = context?.split(':') ?? []
  const from = context?.includes(':collection') ? 'Liked Songs' : catalogueOfContext(context) ? 'Catalogue' : (KIND[kind] ?? null)
  const enter = () => {
    window.clearTimeout(timer.current)
    timer.current = window.setTimeout(() => setOpen(true), 120)
  }
  const leave = () => {
    window.clearTimeout(timer.current)
    timer.current = window.setTimeout(() => setOpen(false), 250)
  }

  return (
    <div
      onMouseEnter={enter}
      onMouseLeave={leave}
      className={`fixed z-40 ${besideBar ? 'bottom-10' : 'bottom-6 left-1/2 -translate-x-1/2'}`}
      // Just right of the bar (centered, min(26rem, 100vw - 11rem) wide).
      style={{ ['--accent' as string]: accent, left: besideBar ? 'calc(50% + min(13rem, 50vw - 5.5rem) + 0.5rem)' : undefined }}
    >
      {open && (
        <div
          className={`glass absolute bottom-full mb-2 w-[min(22rem,calc(100vw-2rem))] overflow-hidden rounded-2xl p-2 text-left text-white animate-[fade-in_150ms_ease-out] ${
            besideBar ? 'right-0' : 'left-1/2 -translate-x-1/2'
          }`}
        >
          {/* Where the main queue plays from, and the song it was left at. */}
          <button
            onClick={backToMain}
            onMouseDown={(e) => e.preventDefault()} // keep Space as play/pause
            title="Carry on where the main queue was left"
            className="glass-hover flex w-full items-center gap-3 rounded-xl p-2 text-left transition"
          >
            {track.album.image ? (
              <img src={track.album.image} alt="" className="size-12 shrink-0 rounded-lg object-cover" />
            ) : (
              <span className="grid size-12 shrink-0 place-items-center rounded-lg bg-white/10 text-white/30">♪</span>
            )}
            <span className="min-w-0 flex-1">
              <span className="block truncate text-[10px] font-bold tracking-[0.2em] text-white/45 uppercase">
                Main queue{from ? ` · ${from}` : ''}
              </span>
              <span className="block truncate text-sm font-semibold">{name ?? 'The main queue'}</span>
              <span className="block truncate text-xs text-white/60">
                {withoutFeatures(track.name)} · {track.artists.map((a) => a.name).join(', ')} · at {clock(queue.main.position)}
              </span>
            </span>
          </button>

          {/* What comes after it there. */}
          {upNext && upNext.length > 0 && (
            <>
              <p className="px-2 pt-2 pb-1 text-[10px] font-bold tracking-[0.2em] text-white/45 uppercase">Then</p>
              <ol className="space-y-0.5">
                {upNext.map((t, i) => {
                  const cover = t.album.images?.at(-1)?.url
                  return (
                    <li key={`${t.uri}#${i}`} className="flex items-center gap-2.5 rounded-lg px-2 py-1">
                      {cover ? (
                        <img src={cover} alt="" className="size-7 shrink-0 rounded object-cover" />
                      ) : (
                        <span className="w-7 shrink-0 text-center text-xs text-white/35 tabular-nums">{i + 1}</span>
                      )}
                      <span className="min-w-0 flex-1">
                        <span className="block truncate text-sm text-white/80">{withoutFeatures(t.name)}</span>
                        <span className="block truncate text-xs text-white/45">{t.artists.map((a) => a.name).join(', ')}</span>
                      </span>
                    </li>
                  )
                })}
              </ol>
            </>
          )}

          {!looping && (
            <button
              onClick={stayHere}
              onMouseDown={(e) => e.preventDefault()}
              title="What's playing becomes the main queue"
              className="mt-1 w-full rounded-lg px-2 py-1.5 text-left text-xs text-white/45 transition hover:bg-white/10 hover:text-white"
            >
              ✕ Stay here instead
            </button>
          )}
        </div>
      )}

      {/* The button itself: just the arrow. */}
      <button
        onClick={backToMain}
        onMouseDown={(e) => e.preventDefault()}
        aria-label={`Back to ${name ?? 'the main queue'}`}
        className="glass grid size-7 place-items-center rounded-full text-xs text-white/75 transition hover:scale-110 hover:text-white"
      >
        ↩
      </button>
    </div>
  )
}
