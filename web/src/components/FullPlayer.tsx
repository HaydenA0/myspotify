import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { Link } from 'react-router'
import { displayTitle } from '../lib/title'
import { songState } from '../lib/songLink'
import { playingPath, runPlayingName } from '../lib/run'
import { coverPalette, type Palette } from '../lib/color'
import { DEFAULT_FONT, fontForGenres, getArtistGenres } from '../lib/genreFont'
import { getLyrics, type Lyrics } from '../lib/lyrics'
import { currentPosition, seek, useNowPlaying, type NowPlaying } from '../lib/player'
import { getAlbum, getArtist, getPlaylist } from '../spotify'
import ArtistLink from './ArtistLink'

// The full-screen player: the cover, song and where it's playing from on the
// left with a seek bar; time-synced lyrics drifting on the right; everything
// washed in the cover's colors. Opened from the bottom bar or with F.
export default function FullPlayer({ onClose, closing }: { onClose: () => void; closing?: boolean }) {
  const now = useNowPlaying()
  const { track, paused } = now
  const [palette, setPalette] = useState<Palette | null>(null)
  const [font, setFont] = useState(DEFAULT_FONT)
  const cover = track?.album.imageLarge ?? track?.album.image

  useEffect(() => {
    if (cover) coverPalette(cover).then(setPalette)
  }, [cover])

  const leadId = track?.artists[0]?.id
  useEffect(() => {
    if (!leadId) return
    let cancelled = false
    getArtistGenres(leadId)
      .then((g) => fontForGenres(g, track?.album.name ?? ''))
      .then((f) => !cancelled && setFont(f))
    return () => {
      cancelled = true
    }
  }, [leadId, track?.album.name])

  // Esc closes; the page behind doesn't scroll.
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => e.key === 'Escape' && onClose()
    document.addEventListener('keydown', onKeyDown)
    document.body.style.overflow = 'hidden'
    return () => {
      document.removeEventListener('keydown', onKeyDown)
      document.body.style.overflow = ''
    }
  }, [onClose])

  if (!track) return null
  const accent = palette?.accent ?? 'rgb(160 160 160)'
  const colors = palette?.colors ?? [accent]

  return createPortal(
    <div
      data-modal
      role="dialog"
      aria-label="Now playing"
      className={`fixed inset-0 z-50 overflow-hidden text-white antialiased ${
        closing ? 'animate-[player-out_260ms_ease-in_forwards]' : 'animate-[player-in_420ms_cubic-bezier(0.22,1,0.36,1)]'
      }`}
      style={{ ['--accent' as string]: accent }}
    >
      <Backdrop cover={cover} colors={colors} paused={paused} />

      <button
        onClick={onClose}
        aria-label="Close"
        className="absolute top-5 right-5 z-10 grid size-10 place-items-center rounded-full text-white/60 transition hover:bg-white/10 hover:text-white"
      >
        <svg viewBox="0 0 24 24" className="size-5" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round">
          <path d="M6 9l6 6 6-6" />
        </svg>
      </button>

      <div className="mx-auto grid h-full max-w-[90rem] items-center gap-10 px-6 py-16 sm:px-12 lg:grid-cols-[minmax(0,28rem)_minmax(0,1fr)] lg:gap-20">
        {/* Left: cover, song, where it plays from, seek bar. */}
        <section className="mx-auto w-full max-w-md lg:max-w-none">
          <div
            className={`aspect-square w-full overflow-hidden rounded-2xl shadow-[0_30px_80px_-20px_rgb(0_0_0/0.8)] transition-[transform,filter] duration-700 ${
              paused ? 'scale-[0.94] brightness-75 saturate-75' : 'animate-[breathe_6s_ease-in-out_infinite]'
            }`}
          >
            {cover ? (
              <img src={cover} alt="" className="size-full object-cover" />
            ) : (
              <div className="grid size-full place-items-center bg-white/10 text-7xl text-white/30">♪</div>
            )}
          </div>

          <div className="mt-8 space-y-1.5">
            <h2 className="line-clamp-2 text-4xl leading-tight font-bold" style={{ fontFamily: `"${font}"` }}>
              {displayTitle(track.name).title}
              {/* Version tags (LIVE, REMIX…), then R when repeating this song. */}
              {displayTitle(track.name).tags.map((tag) => (
                <span key={tag} className="ml-3 align-middle font-sans text-xs font-bold tracking-[0.2em] whitespace-nowrap text-white/45">
                  {tag}
                </span>
              ))}
              {now.repeat === 'track' && (
                <span title="Repeating this song" className="ml-3 align-middle font-sans text-base font-bold text-white/70">
                  R
                </span>
              )}
            </h2>
            <p className="truncate text-lg text-white/70">
              {track.artists.map((a, i) => (
                <span key={a.id ?? a.name}>
                  {i > 0 && ', '}
                  <ArtistLink artist={a} />
                </span>
              ))}
            </p>
            <PlayingFrom context={now.context} uri={now.track?.uri} />
          </div>

          <SeekBar now={now} />
        </section>

        {/* Right: lyrics. */}
        <section className="hidden h-full min-h-0 lg:block">
          <LyricsView now={now} />
        </section>
      </div>
    </div>,
    document.body,
  )
}

const blob = (color: string) => `radial-gradient(closest-side, ${color}, transparent)`

// Slowly drifting blobs of the cover's colors over a blurred copy of it.
// They hold still while paused.
function Backdrop({ cover, colors, paused }: { cover?: string; colors: string[]; paused: boolean }) {
  const blobs = [colors[0], colors[1] ?? colors[0], colors[2] ?? colors[0]]
  const state = { animationPlayState: paused ? 'paused' : 'running' } as const
  return (
    <div aria-hidden className="absolute inset-0 -z-10 overflow-hidden bg-black">
      {cover && <img src={cover} alt="" className="absolute inset-0 size-full scale-150 object-cover opacity-40 blur-[120px] saturate-150" />}
      {/* Soft blobs as radial gradients (no blur filter), moved by the GPU. */}
      <div
        className="absolute -top-1/4 -left-1/4 size-[80vmax] opacity-60 will-change-transform animate-[drift-a_26s_ease-in-out_infinite_alternate]"
        style={{ background: blob(blobs[0]), ...state }}
      />
      <div
        className="absolute -right-1/4 -bottom-1/4 size-[75vmax] opacity-50 will-change-transform animate-[drift-b_32s_ease-in-out_infinite_alternate]"
        style={{ background: blob(blobs[1]), ...state }}
      />
      <div
        className="absolute top-1/4 left-1/3 size-[55vmax] opacity-40 will-change-transform animate-[drift-c_38s_ease-in-out_infinite_alternate]"
        style={{ background: blob(blobs[2]), ...state }}
      />
      {/* Darken enough for white text, and a soft vignette. */}
      <div className="absolute inset-0 bg-black/45" />
      <div className="absolute inset-0 bg-[radial-gradient(ellipse_at_center,transparent_40%,rgb(0_0_0/0.55))]" />
    </div>
  )
}

// "Playing from <playlist / album / artist>", linking to it.
function PlayingFrom({ context, uri }: { context: string | null; uri?: string }) {
  const [name, setName] = useState<string | null>(null)
  const [, kind, id] = context?.split(':') ?? []

  useEffect(() => {
    setName(null)
    if (!id) return
    let cancelled = false
    const load =
      kind === 'playlist' ? getPlaylist(id) : kind === 'album' ? getAlbum(id) : kind === 'artist' ? getArtist(id) : null
    load?.then((x) => !cancelled && setName(x.name)).catch(() => {})
    return () => {
      cancelled = true
    }
  }, [kind, id])

  if (!context) return null
  const label = context.includes(':collection') ? 'Liked Songs' : (runPlayingName(context, uri) ?? name)
  if (!label) return null
  const to = playingPath(context, uri)
  return (
    <p className="truncate pt-1 text-sm text-white/45">
      Playing from{' '}
      {to ? (
        <Link to={to} state={songState(uri)} viewTransition className="text-white/70 transition hover:text-white hover:underline underline-offset-4">
          {label}
        </Link>
      ) : (
        <span className="text-white/70">{label}</span>
      )}
    </p>
  )
}

const clock = (ms: number) => {
  const s = Math.max(0, Math.floor(ms / 1000))
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`
}

// Click or drag to choose where the song plays from.
function SeekBar({ now }: { now: NowPlaying }) {
  const duration = now.track?.duration ?? 0
  const barRef = useRef<HTMLDivElement>(null)
  const fillRef = useRef<HTMLDivElement>(null)
  const elapsedRef = useRef<HTMLSpanElement>(null)
  const [dragging, setDragging] = useState<number | null>(null) // ms being previewed

  // Follow the song smoothly (without re-rendering every frame).
  useEffect(() => {
    let frame = 0
    const tick = () => {
      const ms = dragging ?? currentPosition(now)
      if (fillRef.current) fillRef.current.style.width = duration ? `${(ms / duration) * 100}%` : '0%'
      if (elapsedRef.current) elapsedRef.current.textContent = clock(ms)
      frame = requestAnimationFrame(tick)
    }
    tick()
    return () => cancelAnimationFrame(frame)
  }, [now, dragging, duration])

  const at = (clientX: number) => {
    const r = barRef.current!.getBoundingClientRect()
    return Math.min(Math.max((clientX - r.left) / r.width, 0), 1) * duration
  }

  return (
    <div className="mt-8">
      <div
        ref={barRef}
        role="slider"
        aria-label="Position"
        aria-valuemin={0}
        aria-valuemax={duration}
        className="group relative flex h-5 cursor-pointer touch-none items-center"
        onPointerDown={(e) => {
          if (!duration) return
          e.currentTarget.setPointerCapture(e.pointerId)
          setDragging(at(e.clientX))
        }}
        onPointerMove={(e) => dragging !== null && setDragging(at(e.clientX))}
        onPointerUp={(e) => {
          if (dragging === null) return
          seek(at(e.clientX))
          setDragging(null)
        }}
      >
        <div className="h-1.5 w-full overflow-hidden rounded-full bg-white/15 transition-[height] group-hover:h-2">
          <div
            ref={fillRef}
            className="h-full rounded-full"
            style={{
              backgroundColor: now.paused ? 'rgb(255 255 255 / 0.45)' : 'color-mix(in srgb, var(--accent) 55%, white)',
              boxShadow: now.paused ? undefined : '0 0 14px color-mix(in srgb, var(--accent) 70%, transparent)',
            }}
          />
        </div>
      </div>
      <div className="mt-1.5 flex justify-between text-xs tabular-nums text-white/50">
        <span ref={elapsedRef}>0:00</span>
        <span>{clock(duration)}</span>
      </div>
    </div>
  )
}

// Lyrics that glide with the song: the current line bright and glowing,
// the rest dimmer and blurrier the further away they are. Click a line to
// jump there.
function LyricsView({ now }: { now: NowPlaying }) {
  const track = now.track!
  const [lyrics, setLyrics] = useState<Lyrics | null>(null)

  useEffect(() => {
    setLyrics(null)
    let cancelled = false
    getLyrics(track).then((l) => !cancelled && setLyrics(l))
    return () => {
      cancelled = true
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [track.uri])

  if (!lyrics) return <Centered>…</Centered>
  if (lyrics.kind === 'none') return <Centered>No lyrics found for this song.</Centered>
  if (lyrics.kind === 'instrumental') return <Centered big>♪ Instrumental</Centered>
  if (lyrics.kind === 'plain') {
    return (
      <div className="h-full overflow-y-auto py-[20vh] [mask-image:linear-gradient(transparent,black_15%,black_85%,transparent)] no-scrollbar">
        <p className="mb-6 text-xs uppercase tracking-[0.25em] text-white/40">Not time-synced</p>
        {lyrics.lines.map((line, i) => (
          <p key={i} className="min-h-[1em] text-2xl leading-snug font-bold text-white/75">
            {line}
          </p>
        ))}
      </div>
    )
  }
  return <SyncedLyrics lines={lyrics.lines} now={now} />
}

function SyncedLyrics({ lines, now }: { lines: { time: number; text: string }[]; now: NowPlaying }) {
  const [active, setActive] = useState(-1)
  const boxRef = useRef<HTMLDivElement>(null)
  const lineRefs = useRef<(HTMLParagraphElement | null)[]>([])
  const contentRef = useRef<HTMLDivElement>(null)
  const [offset, setOffset] = useState(0)
  // Browsing with the wheel / trackpad: the lyrics stop following the song
  // and all show, then glide back 3 seconds after the last scroll.
  const [browsing, setBrowsing] = useState(false)
  const [shift, setShift] = useState(0)
  const offsetRef = useRef(0)
  offsetRef.current = offset
  const followTimer = useRef(0)
  const follow = () => {
    clearTimeout(followTimer.current)
    setBrowsing(false)
    setShift(0)
  }

  useEffect(() => {
    const box = boxRef.current
    if (!box) return
    // Not passive, so the page behind the player doesn't scroll instead.
    const onWheel = (e: WheelEvent) => {
      e.preventDefault()
      const content = contentRef.current
      if (!content) return
      // Keep the first line no lower, and the last no higher, than the reading spot.
      const anchor = box.clientHeight * 0.42
      const min = anchor - content.offsetHeight - offsetRef.current
      const max = anchor - offsetRef.current
      setShift((s) => Math.min(max, Math.max(min, s - e.deltaY)))
      setBrowsing(true)
      clearTimeout(followTimer.current)
      followTimer.current = window.setTimeout(follow, 3000)
    }
    box.addEventListener('wheel', onWheel, { passive: false })
    return () => {
      box.removeEventListener('wheel', onWheel)
      clearTimeout(followTimer.current)
    }
  }, [])

  // Which line is being sung (a little early, so it lights up on the beat).
  useEffect(() => {
    let frame = 0
    const tick = () => {
      const ms = currentPosition(now) + 250
      let i = -1
      while (i + 1 < lines.length && lines[i + 1].time <= ms) i++
      setActive((prev) => (prev === i ? prev : i))
      frame = requestAnimationFrame(tick)
    }
    tick()
    return () => cancelAnimationFrame(frame)
  }, [now, lines])

  // Glide so the current line sits a bit above the middle.
  useLayoutEffect(() => {
    const box = boxRef.current
    const line = lineRefs.current[Math.max(active, 0)]
    if (!box || !line) return
    setOffset(box.clientHeight * 0.42 - (line.offsetTop + line.offsetHeight / 2))
  }, [active, lines])

  return (
    <div
      ref={boxRef}
      className="relative h-full overflow-hidden [mask-image:linear-gradient(transparent,black_22%,black_78%,transparent)]"
    >
      <div
        ref={contentRef}
        className={`absolute inset-x-0 top-0 transition-transform ease-[cubic-bezier(0.22,1,0.36,1)] will-change-transform ${browsing ? 'duration-200' : 'duration-700'}`}
        style={{ transform: `translateY(${offset + shift}px)` }}
      >
        {lines.map((line, i) => {
          const distance = Math.abs(i - active)
          const current = i === active
          return (
            <p
              key={i}
              ref={(el) => {
                lineRefs.current[i] = el
              }}
              onClick={() => {
                seek(line.time)
                follow()
              }}
              className="origin-left cursor-pointer py-2.5 text-[2.1rem] leading-tight font-bold transition-[opacity,filter,transform,color] duration-700 ease-out hover:!opacity-90 hover:!blur-none"
              style={{
                // Only nearby lines get a blur (each one costs); far lines just fade out.
                // While browsing, every line is readable.
                opacity: current ? 1 : browsing ? 0.55 : distance > 6 ? 0 : Math.max(0.12, 0.55 - distance * 0.1),
                filter: current || browsing || distance > 6 ? 'none' : `blur(${Math.min(0.6 + distance * 0.7, 4)}px)`,
                transform: current ? 'scale(1)' : 'scale(0.94)',
                color: current ? 'white' : 'color-mix(in srgb, var(--accent) 25%, white)',
                textShadow: current
                  ? '0 0 30px color-mix(in srgb, var(--accent) 80%, transparent), 0 0 2px rgb(255 255 255 / 0.4)'
                  : 'none',
              }}
            >
              {line.text || '♪'}
            </p>
          )
        })}
      </div>
    </div>
  )
}

function Centered({ children, big }: { children: React.ReactNode; big?: boolean }) {
  return (
    <div className={`grid h-full place-items-center text-white/50 ${big ? 'text-4xl font-bold' : 'text-lg'}`}>{children}</div>
  )
}
