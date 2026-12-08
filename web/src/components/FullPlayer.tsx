import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { Link } from 'react-router'
import { displayTitle } from '../lib/title'
import { songState } from '../lib/songLink'
import { playingPath, runPlayingName } from '../lib/run'
import { coverPalette, type Palette } from '../lib/color'
import { useSongFont } from '../lib/genreFont'
import { useBeatVars } from '../lib/beats'
import { getLyrics, type Lyrics } from '../lib/lyrics'
import { notesForLines, songAbout, type Annotation } from '../lib/genius'
import { currentPosition, seek, useNowPlaying, type NowPlaying } from '../lib/player'
import { getAlbum, getArtist, getPlaylist } from '../spotify'
import ArtistLink from './ArtistLink'
import CinemaBackdrop from './CinemaBackdrop'
import CrossfadeImage from './CrossfadeImage'
import { HoldForAbout, LineNote } from './Genius'
import BackToMain from './BackToMain'
import LoopTag from './LoopTag'

// The full-screen player: the cover, song and where it's playing from on the
// left with a seek bar; time-synced lyrics drifting on the right; everything
// washed in the cover's colors. Opened from the bottom bar or with F.
export default function FullPlayer({ onClose, closing }: { onClose: () => void; closing?: boolean }) {
  const now = useNowPlaying()
  const { track } = now
  // Paused only once it stays paused a moment: a song change briefly reports
  // "paused", which mustn't shrink the cover or stop the motion.
  const [paused, setPaused] = useState(now.paused)
  useEffect(() => {
    if (!now.paused) return setPaused(false)
    const t = setTimeout(() => setPaused(true), 500)
    return () => clearTimeout(t)
  }, [now.paused])
  const [palette, setPalette] = useState<Palette | null>(null)
  const font = useSongFont(track)
  const cover = track?.album.imageLarge ?? track?.album.image
  // --beat / --energy for the background (the lyrics don't move with it; the
  // cover only bumps during a song change).
  const root = useRef<HTMLDivElement>(null)
  useBeatVars(root, now)
  const [cinema, setCinema] = useState(true)
  const noCinema = useCallback(() => setCinema(false), [])

  useEffect(() => {
    if (cover) coverPalette(cover).then(setPalette)
  }, [cover])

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
      ref={root}
      data-modal
      role="dialog"
      aria-label="Now playing"
      className={`song-colors fixed inset-0 z-50 overflow-hidden text-white antialiased ${
        closing ? 'animate-[player-out_260ms_ease-in_forwards]' : 'animate-[player-in_420ms_cubic-bezier(0.22,1,0.36,1)]'
      }`}
      style={{ ['--accent' as string]: accent }}
    >
      {/* The GPU background; the CSS one where WebGL2 isn't available. */}
      {cinema ? (
        <CinemaBackdrop cover={cover} colors={colors} paused={paused} onUnsupported={noCinema} />
      ) : (
        <Backdrop cover={cover} colors={colors} paused={paused} />
      )}
      {/* Lights down: letterbox bars slide in through quiet stretches. */}
      <div aria-hidden className="pointer-events-none absolute inset-x-0 top-0 z-[5] bg-black" style={{ height: 'calc(max(var(--quiet, 0) - 0.35, 0) * 11vh)' }} />
      <div aria-hidden className="pointer-events-none absolute inset-x-0 bottom-0 z-[5] bg-black" style={{ height: 'calc(max(var(--quiet, 0) - 0.35, 0) * 11vh)' }} />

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
          {/* Paused: shrinks and dims a little (a transition, so it eases back). */}
          <div
            className={`aspect-square w-full transition-[transform,filter] duration-700 ${paused ? 'scale-[0.94] brightness-75 saturate-75' : ''}`}
          >
          {/* The slow breathing never restarts (that would snap the size back,
              e.g. at a song change, which briefly reports "paused"): it only
              holds still while paused and carries on from there. */}
          <div
            className="size-full overflow-hidden rounded-2xl shadow-[0_30px_80px_-20px_rgb(0_0_0/0.8)] animate-[breathe_6s_ease-in-out_infinite]"
            style={{ animationPlayState: paused ? 'paused' : 'running' }}
          >
            {/* Only around a song change (--surge), the cover bumps to the kick. */}
            <div className="size-full will-change-transform" style={{ transform: 'scale(calc(1 + var(--beat, 0) * var(--surge, 0) * 0.025))' }}>
              <CrossfadeImage
                src={cover}
                className="size-full object-cover"
                fallback={<div className="grid size-full place-items-center bg-white/10 text-7xl text-white/30">♪</div>}
              />
            </div>
          </div>
          </div>

          <div className="mt-8 space-y-1.5">
            <h2 className="line-clamp-2 text-4xl leading-tight font-bold" style={font}>
              {/* Click it for what Genius says about the song. */}
              <HoldForAbout track={track} clickable>
                {displayTitle(track.name).title}
              </HoldForAbout>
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
              {now.repeat !== 'track' && (
                <LoopTag accent={accent} className="ml-3 align-middle font-sans text-xs font-bold tracking-[0.2em] whitespace-nowrap text-white/70" />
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
            <BackToMain inline />
          </div>

          <SeekBar now={now} />
        </section>

        {/* Right: lyrics. */}
        <section className="hidden h-full min-h-0 lg:block">
          <LyricsView now={now} accent={palette?.accent} />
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
    <div
      aria-hidden
      className="song-colors absolute inset-0 -z-10 overflow-hidden bg-black"
      // The blobs' colors glide to the new cover's (registered in index.css).
      style={{ ['--blob-a' as string]: blobs[0], ['--blob-b' as string]: blobs[1], ['--blob-c' as string]: blobs[2] }}
    >
      <span className="absolute inset-0 scale-150 opacity-40">
        <CrossfadeImage src={cover} className="size-full object-cover blur-[120px] saturate-150" />
      </span>
      {/* Soft blobs as radial gradients (no blur filter), moved by the GPU. */}
      {/* Each blob swells with the beat (on its wrapper, so it doesn't fight the drift). */}
      <div className="absolute inset-0 will-change-transform" style={{ transform: 'scale(calc(1 + var(--beat, 0) * 0.28 + var(--energy, 0) * 0.14))', opacity: 'calc(0.7 + var(--energy, 0) * 0.15 + var(--beat, 0) * 0.3 + var(--surge, 0) * 0.3)' }}>
        <div
          className="absolute -top-1/4 -left-1/4 size-[80vmax] opacity-60 will-change-transform animate-[drift-a_26s_ease-in-out_infinite_alternate]"
          style={{ background: blob('var(--blob-a)'), ...state }}
        />
      </div>
      <div className="absolute inset-0 will-change-transform" style={{ transform: 'scale(calc(1 + var(--beat, 0) * 0.2 + var(--energy, 0) * 0.18))', opacity: 'calc(0.7 + var(--energy, 0) * 0.2 + var(--beat, 0) * 0.25 + var(--surge, 0) * 0.3)' }}>
        <div
          className="absolute -right-1/4 -bottom-1/4 size-[75vmax] opacity-50 will-change-transform animate-[drift-b_32s_ease-in-out_infinite_alternate]"
          style={{ background: blob('var(--blob-b)'), ...state }}
        />
      </div>
      <div className="absolute inset-0 will-change-transform" style={{ transform: 'scale(calc(1 + var(--beat, 0) * 0.35 + var(--energy, 0) * 0.12))', opacity: 'calc(0.65 + var(--energy, 0) * 0.15 + var(--beat, 0) * 0.35 + var(--surge, 0) * 0.35)' }}>
        <div
          className="absolute top-1/4 left-1/3 size-[55vmax] opacity-40 will-change-transform animate-[drift-c_38s_ease-in-out_infinite_alternate]"
          style={{ background: blob('var(--blob-c)'), ...state }}
        />
      </div>
      {/* Darken enough for white text (less when the music is loud or on a beat), and a soft vignette. */}
      <div className="absolute inset-0 bg-black" style={{ opacity: 'calc(0.5 - var(--energy, 0) * 0.2 - var(--beat, 0) * 0.25 - var(--surge, 0) * 0.25)' }} />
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
type Line = { time: number; text: string }

// Lyrics of what's playing; each song's fade in as it starts. Hovering a
// line Genius has a note on shows the note beside it.
function LyricsView({ now, accent }: { now: NowPlaying; accent?: string }) {
  const track = now.track!
  const [lyrics, setLyrics] = useState<{ uri: string; lyrics: Lyrics } | null>(null)
  const [annotations, setAnnotations] = useState<{ uri: string; list: Annotation[] } | null>(null)
  const hover = useNoteHover()

  useEffect(() => {
    let cancelled = false
    songAbout(track).then((a) => !cancelled && setAnnotations({ uri: track.uri, list: a.status === 'found' ? a.annotations : [] }))
    return () => {
      cancelled = true
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [track.uri])

  useEffect(() => {
    let cancelled = false
    getLyrics(track).then((l) => !cancelled && setLyrics({ uri: track.uri, lyrics: l }))
    return () => {
      cancelled = true
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [track.uri])

  const mine = lyrics?.uri === track.uri ? lyrics.lyrics : null
  const texts = useMemo(() => (mine?.kind === 'synced' ? mine.lines.map((l) => l.text) : mine?.kind === 'plain' ? mine.lines : []), [mine])
  const mineNotes = annotations?.uri === track.uri ? annotations.list : null
  const notes = useMemo(() => (mineNotes ? notesForLines(texts, mineNotes) : []), [texts, mineNotes])
  const marks = useMemo(() => noteMarks(notes), [notes])
  const noteProps = (i: number) => (notes[i] ? { onMouseEnter: () => hover.show(i), onMouseLeave: hover.leave } : {})
  const open = hover.shown === null ? null : notes[hover.shown]
  const wrapper = useRef<HTMLDivElement>(null)
  let content: React.ReactNode
  if (!mine) {
    content = <Centered>…</Centered>
  } else if (mine.kind === 'none') {
    content = <Centered>No lyrics found for this song.</Centered>
  } else if (mine.kind === 'instrumental') {
    content = <Centered big>♪ Instrumental</Centered>
  } else if (mine.kind === 'plain') {
    content = (
      <div className="h-full overflow-y-auto py-[20vh] pl-5 [mask-image:linear-gradient(transparent,black_15%,black_85%,transparent)] no-scrollbar">
        <p className="mb-6 text-xs uppercase tracking-[0.25em] text-white/40">Not time-synced</p>
        {mine.lines.map((line, i) => (
          <p
            key={i}
            {...noteProps(i)}
            className="relative min-h-[1em] text-2xl leading-snug font-bold text-white/75 transition-opacity"
            style={open && notes[i] === open ? { color: 'white' } : undefined}
          >
            {line}
            <NoteMarks mark={marks[i]} lit={!!open && notes[i] === open} />
          </p>
        ))}
      </div>
    )
  } else {
    content = <SyncedLyrics lines={mine.lines} now={now} notes={notes} marks={marks} open={open} noteProps={noteProps} />
  }
  return (
    <div ref={wrapper} key={track.uri} className="h-full" style={{ animation: 'fade-in var(--song-transition, 500ms) ease-in-out' }}>
      {content}
      {open && wrapper.current && (
        <LineNote note={open} lyricsLeft={wrapper.current.getBoundingClientRect().left} accent={accent} onEnter={hover.keep} onLeave={hover.leave} onClose={hover.hide} />
      )}
    </div>
  )
}

// How each annotated line is marked: lines sharing one note (in a row) get a
// thin bar down their left, joining them, and the dot only after the last;
// a note on a single line is just the dot.
type Mark = { bar: 'first' | 'middle' | 'last' | null; dot: boolean } | null

function noteMarks(notes: (Annotation | null)[]): Mark[] {
  return notes.map((note, i) => {
    if (!note) return null
    const before = notes[i - 1] === note
    const after = notes[i + 1] === note
    const bar = before && after ? 'middle' : before ? 'last' : after ? 'first' : null
    return { bar, dot: !after }
  })
}

function NoteMarks({ mark, lit }: { mark: Mark; lit: boolean }) {
  if (!mark) return null
  const color = 'color-mix(in srgb, var(--accent) 50%, white)'
  return (
    <>
      {mark.bar && (
        <span
          aria-hidden
          className={`absolute -left-4 w-[3px] transition-opacity duration-300 ${
            mark.bar === 'first' ? 'top-[0.6em] bottom-0 rounded-t-full' : mark.bar === 'last' ? 'top-0 bottom-[0.6em] rounded-b-full' : 'inset-y-0'
          }`}
          style={{ backgroundColor: color, opacity: lit ? 0.9 : 0.35 }}
        />
      )}
      {mark.dot && (
        <span
          aria-label="Has a Genius note"
          className="ml-[0.4em] inline-block size-[0.2em] rounded-full align-middle transition-opacity duration-300"
          style={{ backgroundColor: color, boxShadow: `0 0 6px color-mix(in srgb, var(--accent) 80%, transparent)`, opacity: lit ? 1 : 0.7 }}
        />
      )}
    </>
  )
}

// Which line's note shows. It takes a second's rest on a line (so passing
// over the lyrics doesn't pop notes), half that to switch to another line's
// while one is open; a moment's grace on leaving, so the pointer can travel
// across to the note.
function useNoteHover() {
  const [shown, setShown] = useState<number | null>(null)
  const showTimer = useRef(0)
  const closeTimer = useRef(0)
  const shownRef = useRef(shown)
  shownRef.current = shown
  useEffect(
    () => () => {
      clearTimeout(showTimer.current)
      clearTimeout(closeTimer.current)
    },
    [],
  )
  return {
    shown,
    show(line: number) {
      clearTimeout(closeTimer.current)
      clearTimeout(showTimer.current)
      showTimer.current = window.setTimeout(() => setShown(line), shownRef.current === null ? 1000 : 500)
    },
    leave() {
      clearTimeout(showTimer.current)
      closeTimer.current = window.setTimeout(() => setShown(null), 500)
    },
    keep() {
      clearTimeout(closeTimer.current)
    },
    hide: useCallback(() => {
      clearTimeout(showTimer.current)
      clearTimeout(closeTimer.current)
      setShown(null)
    }, []),
  }
}

// While a note is `open`, the lyrics hold still so its lines stay put, and
// they light up.
function SyncedLyrics({
  lines,
  now,
  notes,
  marks,
  open,
  noteProps,
}: {
  lines: Line[]
  now: NowPlaying
  notes: (Annotation | null)[]
  marks: Mark[]
  open: Annotation | null
  noteProps: (i: number) => React.HTMLAttributes<HTMLElement>
}) {
  const held = open !== null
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
    if (!box || !line || held) return
    setOffset(box.clientHeight * 0.42 - (line.offsetTop + line.offsetHeight / 2))
  }, [active, lines, held])

  return (
    <div
      ref={boxRef}
      className="relative h-full overflow-hidden [mask-image:linear-gradient(transparent,black_22%,black_78%,transparent)]"
    >
      <div
        ref={contentRef}
        className={`absolute inset-x-0 top-0 pl-5 transition-transform ease-[cubic-bezier(0.22,1,0.36,1)] will-change-transform ${browsing ? 'duration-200' : 'duration-700'}`}
        style={{ transform: `translateY(${offset + shift}px)` }}
      >
        {lines.map((line, i) => {
          const distance = Math.abs(i - active)
          const lit = open !== null && notes[i] === open
          const current = i === active || lit
          return (
            <p
              key={i}
              ref={(el) => {
                lineRefs.current[i] = el
              }}
              {...noteProps(i)}
              onClick={() => {
                seek(line.time)
                follow()
              }}
              className={`relative origin-left cursor-pointer py-2.5 text-[2.1rem] leading-tight font-bold transition-[opacity,filter,transform,color] duration-700 ease-out hover:!opacity-90 hover:!blur-none`}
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
              <NoteMarks mark={marks[i]} lit={lit} />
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
