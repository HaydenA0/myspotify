import { useEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { coverColor } from '../lib/color'
import { albumAbout, geniusMessage, songAbout, type Annotation, type GeniusAbout } from '../lib/genius'
import { DEFAULTS, getSettings, updateSettings, useSettings } from '../lib/settings'
import { displayTitle } from '../lib/title'

const HOLD_MS = 400

function useAccent(cover: string | undefined) {
  const [accent, setAccent] = useState<string | undefined>()
  useEffect(() => {
    if (cover) coverColor(cover).then(setAccent)
  }, [cover])
  return accent
}

// Events in the window are the window's only: it's rendered inside song
// names that are themselves links or buttons (React passes events up through
// portals).
const keepInside = {
  onClick: (e: React.MouseEvent) => e.stopPropagation(),
  onDoubleClick: (e: React.MouseEvent) => e.stopPropagation(),
  onMouseDown: (e: React.MouseEvent) => e.stopPropagation(),
  onPointerDown: (e: React.PointerEvent) => e.stopPropagation(),
  onContextMenu: (e: React.MouseEvent) => e.stopPropagation(),
}

const TEXT_SIZES = { min: 0.8, max: 2.2, step: 0.1 }

// Ctrl+= / Ctrl+- make Genius text bigger / smaller (not the app's), Ctrl+0
// resets; for as long as the caller is shown. Returns the size, in rem.
function useTextSizeKeys() {
  const textSize = useSettings().geniusTextSize
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (!(e.ctrlKey || e.metaKey) || e.altKey) return
      const change = e.key === '=' || e.key === '+' ? TEXT_SIZES.step : e.key === '-' || e.key === '_' ? -TEXT_SIZES.step : e.key === '0' ? 0 : null
      if (change === null) return
      e.preventDefault() // not the browser's zoom
      e.stopImmediatePropagation()
      const { min, max } = TEXT_SIZES
      const next = change === 0 ? DEFAULTS.geniusTextSize : getSettings().geniusTextSize + change
      updateSettings({ geniusTextSize: Math.round(Math.min(max, Math.max(min, next)) * 100) / 100 })
    }
    window.addEventListener('keydown', onKeyDown, { capture: true })
    return () => window.removeEventListener('keydown', onKeyDown, { capture: true })
  }, [])
  return textSize
}

// What Genius says about a song or album, in a floating window. Esc, ✕ or a
// click outside closes it (Esc closes only it, not the full player behind).
// Ctrl+= / Ctrl+- make its text bigger / smaller (not the app's), Ctrl+0 resets.
function GeniusWindow({
  about,
  what,
  title,
  subtitle,
  cover,
  onClose,
}: {
  about: GeniusAbout | null
  what: 'song' | 'album'
  title: string
  subtitle: string
  cover?: string
  onClose: () => void
}) {
  const accent = useAccent(cover)
  const textSize = useTextSizeKeys()
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return
      e.preventDefault()
      e.stopImmediatePropagation()
      onClose()
    }
    window.addEventListener('keydown', onKeyDown, { capture: true })
    return () => window.removeEventListener('keydown', onKeyDown, { capture: true })
  }, [onClose])

  const message = geniusMessage(about, what)
  return createPortal(
    <div
      data-modal
      {...keepInside}
      onPointerDown={(e) => {
        e.stopPropagation()
        if (e.target === e.currentTarget) onClose()
      }}
      className="fixed inset-0 z-[70] grid place-items-center bg-black/40 p-4 backdrop-blur-sm animate-[fade-in_150ms_ease-out]"
    >
      <div
        role="dialog"
        aria-label={`Genius on ${title}`}
        className="glass flex max-h-[80vh] w-[min(40rem,100%)] flex-col overflow-hidden rounded-2xl text-left font-sans font-normal tracking-normal"
        style={{ ['--accent' as string]: accent }}
      >
        <header className="flex items-center gap-4 border-b border-white/10 p-5">
          {cover ? (
            <img src={cover} alt="" className="size-16 shrink-0 rounded-lg object-cover shadow-lg" />
          ) : (
            <span className="grid size-16 shrink-0 place-items-center rounded-lg bg-white/10 text-2xl text-white/30">♪</span>
          )}
          <div className="min-w-0 flex-1">
            <p className="text-xs uppercase tracking-[0.25em] text-white/45">Genius · about the {what}</p>
            <h2 className="truncate text-2xl font-bold">{title}</h2>
            <p className="truncate text-white/60">{subtitle}</p>
          </div>
          <button
            onClick={onClose}
            aria-label="Close"
            className="grid size-9 shrink-0 place-items-center self-start rounded-full text-white/60 transition hover:bg-white/10 hover:text-white"
          >
            ✕
          </button>
        </header>
        <div className="no-scrollbar min-h-0 flex-1 overflow-y-auto overscroll-contain p-6">
          {message ? (
            <p className="text-white/55" style={{ fontSize: `${textSize}rem` }}>
              {message}
            </p>
          ) : (
            <p className="leading-relaxed whitespace-pre-line text-white/90" style={{ fontSize: `${textSize}rem` }}>
              {about?.status === 'found' && about.about}
            </p>
          )}
        </div>
      </div>
    </div>,
    document.body,
  )
}

// A song's name: hold the mouse on it (or, with `clickable`, click it) for
// what Genius says about the song, in a window. A click that was a hold
// doesn't also count as a click (e.g. on the bar, which opens the player).
export function HoldForAbout({
  track,
  children,
  clickable = false,
}: {
  track: { name: string; artists: { name: string }[]; album: { image?: string; imageLarge?: string } }
  children: React.ReactNode
  clickable?: boolean
}) {
  const [about, setAbout] = useState<GeniusAbout | null>(null)
  const [open, setOpen] = useState(false)
  const timer = useRef(0)
  const held = useRef(false)
  useEffect(() => setAbout(null), [track.name])
  useEffect(() => () => window.clearTimeout(timer.current), [])

  const show = () => {
    songAbout(track).then(setAbout)
    setOpen(true)
  }
  const cancel = () => window.clearTimeout(timer.current)
  return (
    <>
      <span
        className={clickable ? 'cursor-pointer transition hover:opacity-80' : undefined}
        onPointerDown={(e) => {
          if (e.button !== 0) return
          held.current = false
          songAbout(track) // ready by the time the hold counts
          timer.current = window.setTimeout(() => {
            held.current = true
            show()
          }, HOLD_MS)
        }}
        onPointerUp={cancel}
        onPointerLeave={cancel}
        onPointerCancel={cancel}
        onClickCapture={(e) => {
          if (!held.current) return
          held.current = false
          e.preventDefault()
          e.stopPropagation()
        }}
        onClick={clickable ? show : undefined}
      >
        {children}
      </span>
      {open && (
        <GeniusWindow
          about={about}
          what="song"
          title={displayTitle(track.name).title}
          subtitle={track.artists.map((a) => a.name).join(', ')}
          cover={track.album.imageLarge ?? track.album.image}
          onClose={() => setOpen(false)}
        />
      )}
    </>
  )
}

// An album page's title: click it for what Genius says about the album.
export function AlbumTitleAbout({
  album,
  children,
}: {
  album: { name: string; artist: string; track: string; cover?: string }
  children: React.ReactNode
}) {
  const [about, setAbout] = useState<GeniusAbout | null>(null)
  const [open, setOpen] = useState(false)
  return (
    <>
      <button
        onClick={() => {
          albumAbout(album).then(setAbout)
          setOpen(true)
        }}
        title="What Genius says about this album"
        className="cursor-pointer text-left transition hover:text-white/80"
      >
        {children}
      </button>
      {open && (
        <GeniusWindow about={about} what="album" title={album.name} subtitle={album.artist} cover={album.cover} onClose={() => setOpen(false)} />
      )}
    </>
  )
}

// A lyric's note, in a big glass panel over the left side of the full
// player (beside the lyrics, which start at `lyricsLeft`): the lyric it's
// about, then the note in big type. Ctrl+= / Ctrl+- size it, as in the
// windows; Esc hides it (only it, not the full player).
export function LineNote({
  note,
  lyricsLeft,
  accent,
  onEnter,
  onLeave,
  onClose,
}: {
  note: Annotation
  lyricsLeft: number
  accent?: string
  onEnter: () => void
  onLeave: () => void
  onClose: () => void
}) {
  const textSize = useTextSizeKeys()
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return
      e.preventDefault()
      e.stopImmediatePropagation()
      onClose()
    }
    window.addEventListener('keydown', onKeyDown, { capture: true })
    return () => window.removeEventListener('keydown', onKeyDown, { capture: true })
  }, [onClose])
  const right = lyricsLeft - 40
  const width = Math.min(44 * 16, right - 24)
  return createPortal(
    <div
      onMouseEnter={onEnter}
      onMouseLeave={onLeave}
      className="fixed top-1/2 z-[60] flex max-h-[84vh] -translate-y-1/2 flex-col rounded-2xl p-8 text-white animate-[fade-in_200ms_ease-out]"
      style={{
        left: right - width,
        width,
        ['--accent' as string]: accent,
        background: 'color-mix(in srgb, var(--accent, #808080) 14%, rgb(10 10 10 / 0.5))',
        backdropFilter: 'blur(28px) saturate(1.4)',
        boxShadow: '0 0 0 1px color-mix(in srgb, var(--accent, #ffffff) 35%, rgb(255 255 255 / 0.1)), 0 30px 60px -15px rgb(0 0 0 / 0.75)',
        textShadow: '0 1px 3px rgb(0 0 0 / 0.5)',
      }}
    >
      <p className="pb-3 text-xs font-bold uppercase tracking-[0.25em] text-white/45">Genius</p>
      <blockquote
        className="mb-5 border-l-2 pl-4 font-bold whitespace-pre-line text-white/60"
        style={{ fontSize: `${textSize * 1.15}rem`, borderColor: 'color-mix(in srgb, var(--accent, #fff) 60%, white)' }}
      >
        {note.fragment}
      </blockquote>
      <div className="no-scrollbar min-h-0 overflow-y-auto overscroll-contain leading-relaxed whitespace-pre-line text-white/95" style={{ fontSize: `${textSize * 1.5}rem` }}>
        {note.body}
      </div>
    </div>,
    document.body,
  )
}
