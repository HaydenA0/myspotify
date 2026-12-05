import { useEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { Link } from 'react-router'
import { Highlight } from '../search'
import { coverColor } from '../lib/color'
import { playInContext, useNowPlaying } from '../lib/player'
import { displayTitle } from '../lib/title'
import { getAlbum, getAlbumTracks, getArtistImages, getArtistReleases, type AlbumSummary, type Artist, type Track } from '../spotify'

const HOVER_MS = 700 // how long to rest on a name before its albums show

// Artist name linking to their page; plain text for local-file artists (no id).
// Resting the pointer on it for a moment shows their albums, to open one.
export default function ArtistLink({ artist, className = '' }: { artist: Artist; className?: string }) {
  const ref = useRef<HTMLAnchorElement>(null)
  const [open, setOpen] = useState(false)
  const timer = useRef(0)
  const closeTimer = useRef(0)

  if (!artist.id) return <span className={className}><Highlight text={artist.name} /></span>

  const enter = () => {
    window.clearTimeout(closeTimer.current)
    getArtistImages({ id: artist.id!, name: artist.name }) // start the (sometimes slow) banner lookup before the click lands
    if (!open) timer.current = window.setTimeout(() => setOpen(true), HOVER_MS)
  }
  // A moment's grace, so the pointer can travel from the name to the albums.
  const leave = () => {
    window.clearTimeout(timer.current)
    closeTimer.current = window.setTimeout(() => setOpen(false), 250)
  }

  return (
    <>
      <Link
        ref={ref}
        to={`/artist/${artist.id}`}
        viewTransition
        onMouseEnter={enter}
        onMouseLeave={leave}
        onClick={() => window.clearTimeout(timer.current)}
        className={`transition hover:text-white hover:underline underline-offset-4 ${className}`}
      >
        <Highlight text={artist.name} />
      </Link>
      {open && ref.current && (
        <ArtistAlbums artistId={artist.id} name={artist.name} anchor={ref.current} onEnter={enter} onLeave={leave} onClose={() => setOpen(false)} />
      )}
    </>
  )
}

// The see-through glass both panels use, tinted with the playing song's
// cover color (the panels live outside the page's own tint).
export function glassStyle(accent: string | undefined): React.CSSProperties {
  return {
    ['--accent' as string]: accent,
    background: 'color-mix(in srgb, var(--accent, #808080) 10%, rgb(10 10 10 / 0.04))',
    backdropFilter: 'blur(7px) saturate(1.5) brightness(0.8)',
    textShadow: '0 1px 3px rgb(0 0 0 / 0.6)', // the text stays readable over what shows through
    boxShadow: '0 0 0 1px color-mix(in srgb, var(--accent, #ffffff) 45%, rgb(255 255 255 / 0.12)), 0 24px 48px -12px rgb(0 0 0 / 0.7)',
  }
}

// Clicks in a panel are for the panel only, not the song row its name sits in.
const keepInside = {
  onClick: (e: React.MouseEvent) => e.stopPropagation(),
  onDoubleClick: (e: React.MouseEvent) => e.stopPropagation(),
  onPointerDown: (e: React.PointerEvent) => e.stopPropagation(),
  onContextMenu: (e: React.MouseEvent) => e.stopPropagation(),
}

// The artist's albums, newest first, in a small glass panel under the name.
// Resting on an album shows its songs in a second panel beside it.
function ArtistAlbums({
  artistId,
  name,
  anchor,
  onEnter,
  onLeave,
  onClose,
}: {
  artistId: string
  name: string
  anchor: HTMLElement
  onEnter: () => void
  onLeave: () => void
  onClose: () => void
}) {
  const [albums, setAlbums] = useState<AlbumSummary[] | null>(null)
  const [songsOf, setSongsOf] = useState<{ album: AlbumSummary; top: number } | null>(null)
  const panel = useRef<HTMLDivElement>(null)
  const hoverTimer = useRef(0)
  const playingCover = useNowPlaying().track?.album.image
  const [accent, setAccent] = useState<string | undefined>()
  useEffect(() => {
    if (playingCover) coverColor(playingCover).then(setAccent)
  }, [playingCover])
  useEffect(() => {
    let cancelled = false
    getArtistReleases(artistId, 'album')
      .then((a) => !cancelled && setAlbums(a))
      .catch(() => !cancelled && setAlbums([]))
    return () => {
      cancelled = true
    }
  }, [artistId])

  // Gone when the page scrolls (not the panels' own lists) or on Esc.
  useEffect(() => {
    const onScroll = (e: Event) => {
      const target = e.target as Node
      if (target instanceof Element && target.closest('[data-artist-panel]')) return
      onClose()
    }
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && onClose()
    window.addEventListener('scroll', onScroll, { passive: true, capture: true })
    document.addEventListener('keydown', onKey)
    return () => {
      window.removeEventListener('scroll', onScroll, { capture: true })
      document.removeEventListener('keydown', onKey)
    }
  }, [onClose])

  // Under the name, kept inside the window (above it if there's no room below).
  const r = anchor.getBoundingClientRect()
  const width = 300
  const left = Math.max(8, Math.min(r.left, window.innerWidth - width - 8))
  const below = window.innerHeight - r.bottom > 260
  const position = below ? { top: r.bottom + 6 } : { bottom: window.innerHeight - r.top + 6 }
  // The songs panel goes on whichever side has room.
  const songsLeft = left + width + 6 + 280 < window.innerWidth ? left + width + 6 : left - 280 - 6

  return createPortal(
    <>
      <div
        ref={panel}
        data-escapable
        data-artist-panel
        onMouseEnter={onEnter}
        onMouseLeave={onLeave}
        {...keepInside}
        className="fixed z-50 rounded-xl p-2 text-white animate-[fade-in_120ms_ease-out]"
        style={{ left, width, ...position, ...glassStyle(accent) }}
      >
        <p className="px-2 pt-1 pb-2 text-[10px] font-bold uppercase tracking-[0.2em] text-white/45">{name} · albums</p>
        {albums === null ? (
          <p className="px-2 py-3 text-sm text-white/45">…</p>
        ) : albums.length === 0 ? (
          <p className="px-2 py-3 text-sm text-white/45">No albums found.</p>
        ) : (
          <ul className="no-scrollbar max-h-72 space-y-0.5 overflow-y-auto overscroll-contain">
            {albums.map((a) => (
              <li
                key={a.id}
                onMouseEnter={(e) => {
                  const top = e.currentTarget.getBoundingClientRect().top
                  window.clearTimeout(hoverTimer.current)
                  hoverTimer.current = window.setTimeout(() => setSongsOf({ album: a, top }), 300)
                }}
                onMouseLeave={() => window.clearTimeout(hoverTimer.current)}
              >
                <Link
                  to={`/album/${a.id}`}
                  viewTransition
                  onClick={onClose}
                  className={`glass-hover flex items-center gap-3 rounded-lg px-2 py-1.5 transition ${songsOf?.album.id === a.id ? 'bg-white/10' : ''}`}
                >
                  {a.images.at(-1)?.url ? (
                    <img src={a.images.at(-1)!.url} alt="" className="size-9 shrink-0 rounded object-cover" />
                  ) : (
                    <span className="grid size-9 shrink-0 place-items-center rounded bg-white/10 text-white/30">♪</span>
                  )}
                  <span className="min-w-0 flex-1">
                    <span className="block truncate text-sm font-medium">{a.name}</span>
                    <span className="block text-xs text-white/45">{a.release_date.slice(0, 4)}</span>
                  </span>
                  <span aria-hidden className="text-white/30">›</span>
                </Link>
              </li>
            ))}
          </ul>
        )}
      </div>
      {songsOf && (
        <AlbumSongs
          key={songsOf.album.id}
          album={songsOf.album}
          left={songsLeft}
          top={Math.min(songsOf.top, window.innerHeight - 340)}
          accent={accent}
          onEnter={onEnter}
          onLeave={onLeave}
          onPlayed={onClose}
        />
      )}
    </>,
    document.body,
  )
}

const FIRST_SONGS = 20

// An album's song names (no artists); clicking one plays it in the album.
function AlbumSongs({
  album,
  left,
  top,
  accent,
  onEnter,
  onLeave,
  onPlayed,
}: {
  album: AlbumSummary
  left: number
  top: number
  accent?: string
  onEnter: () => void
  onLeave: () => void
  onPlayed: () => void
}) {
  const [tracks, setTracks] = useState<Track[] | null>(null)
  const [all, setAll] = useState(false)
  useEffect(() => {
    let cancelled = false
    getAlbum(album.id)
      .then(getAlbumTracks)
      .then((t) => !cancelled && setTracks(t))
      .catch(() => !cancelled && setTracks([]))
    return () => {
      cancelled = true
    }
  }, [album.id])

  const cover = album.images
  function play(t: Track, i: number) {
    playInContext(`spotify:album:${album.id}`, i, {
      uri: t.uri,
      name: t.name,
      artists: t.artists,
      album: { id: album.id, name: album.name, image: cover.at(-1)?.url, imageLarge: cover[0]?.url },
      duration: t.duration_ms ?? 0,
    })
    onPlayed()
  }

  const shown = tracks && (all ? tracks : tracks.slice(0, FIRST_SONGS))
  return (
    <div
      data-escapable
      data-artist-panel
      onMouseEnter={onEnter}
      onMouseLeave={onLeave}
      {...keepInside}
      className="fixed z-50 w-[280px] rounded-xl p-2 text-white animate-[fade-in_120ms_ease-out]"
      style={{ left, top, ...glassStyle(accent) }}
    >
      <p className="truncate px-2 pt-1 pb-2 text-[10px] font-bold uppercase tracking-[0.2em] text-white/45">{album.name}</p>
      {!shown ? (
        <p className="px-2 py-3 text-sm text-white/45">…</p>
      ) : (
        <ol className="no-scrollbar max-h-80 overflow-y-auto overscroll-contain">
          {shown.map((t, i) => (
            <li key={t.uri}>
              <button onClick={() => play(t, i)} className="glass-hover flex w-full items-baseline gap-2.5 rounded-md px-2 py-1 text-left text-sm transition">
                <span className="w-5 shrink-0 text-right text-xs tabular-nums text-white/35">{i + 1}</span>
                <span className="min-w-0 flex-1 truncate">{displayTitle(t.name).title}</span>
              </button>
            </li>
          ))}
          {!all && tracks!.length > FIRST_SONGS && (
            <li>
              <button onClick={() => setAll(true)} className="w-full rounded-md px-2 py-1.5 text-left text-xs font-bold text-white/55 transition hover:text-white">
                Show {tracks!.length - FIRST_SONGS} more
              </button>
            </li>
          )}
        </ol>
      )}
    </div>
  )
}
