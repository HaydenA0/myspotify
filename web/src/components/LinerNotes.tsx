import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { CREDIT_GROUPS, loadCredits, type CreditGroup, type GroupedCredits } from '../lib/credits'
import { coverPalette, isLight, type Palette } from '../lib/color'
import { DEFAULT_SONG_FONT, fontForGenres, getArtistGenres, type SongFont } from '../lib/genreFont'
import type { Artist, Track } from '../spotify'
import ArtistLink from './ArtistLink'
import { withoutFeatures } from '../lib/title'

const SIDE = 15 // songs listed on each side of the record

// What the small print has room for: names per credit line, and how many
// songs to look up at most (MusicBrainz is slow, about 2 seconds a song).
const CAPS: Record<CreditGroup, number> = { Producers: 3, Writers: 4, Performers: 4, Engineers: 4 }
const MAX_CREDIT_SONGS = 12

// The "liner notes" window for an album or playlist, drawn as a printed CD:
// artists and title across the top, songs either side of the hub, credits in
// small print below. Colors come from the cover and the display font from the
// main artist's genre.
export default function LinerNotes({
  title,
  cover,
  tracks,
  mainArtists,
  album,
  onClose,
}: {
  title: string
  cover?: string
  tracks: Track[]
  mainArtists: Artist[]
  album: { upc?: string; title: string; artist?: string; label?: string; copyright?: string } | null // null for playlists
  onClose: () => void
}) {
  const [palette, setPalette] = useState<Palette | null>(null)
  const [font, setFont] = useState<SongFont>(DEFAULT_SONG_FONT)
  const [credits, setCredits] = useState<GroupedCredits | null>(null)
  const [progress, setProgress] = useState({ done: 0, total: 0 })

  useEffect(() => {
    if (cover) coverPalette(cover).then(setPalette)
  }, [cover])

  const leadId = mainArtists.find((a) => a.id)?.id
  useEffect(() => {
    if (!leadId) return
    let cancelled = false
    getArtistGenres(leadId)
      .then((genres) => fontForGenres(genres, title))
      .then((f) => !cancelled && setFont(f))
    return () => {
      cancelled = true
    }
  }, [leadId, title])

  const shown = tracks.slice(0, SIDE * 2)
  useEffect(() => {
    // Enough once every line is full (each person counted once per line).
    const isEnough = (c: GroupedCredits) => CREDIT_GROUPS.every((g) => c[g].length > CAPS[g])
    return loadCredits(shown, album, { maxSongs: MAX_CREDIT_SONGS, isEnough }, (c, done, total) => {
      setCredits(c)
      setProgress({ done, total })
    })
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [tracks, album?.upc, album?.title])

  // Escape closes; the page behind doesn't scroll.
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => e.key === 'Escape' && onClose()
    document.addEventListener('keydown', onKeyDown)
    document.body.style.overflow = 'hidden'
    return () => {
      document.removeEventListener('keydown', onKeyDown)
      document.body.style.overflow = ''
    }
  }, [onClose])

  const loading = progress.done < progress.total
  const lines = credits ? creditLines(credits) : null
  const status = loading
    ? `Looking up credits on MusicBrainz… ${progress.done} / ${progress.total} songs`
    : credits && progress.total === 0
      ? 'No credits found on MusicBrainz for these songs.'
      : lines && lines.top.length + lines.rest.length === 0
        ? 'MusicBrainz has no credits for these songs yet.'
        : credits
          ? `Credits from MusicBrainz · ${progress.done} ${progress.done === 1 ? 'song' : 'songs'}`
          : ''

  return createPortal(
    <div
      data-modal
      role="dialog"
      aria-modal="true"
      aria-label={title}
      className="fixed inset-0 z-50 grid place-items-center overflow-y-auto p-4 text-white antialiased animate-[fade-in_200ms_ease-out]"
      onClick={(e) => e.target === e.currentTarget && onClose()}
    >
      {/* Cover colors, blurred and dimmed. */}
      <div aria-hidden className="fixed inset-0 -z-10 overflow-hidden bg-black">
        {cover && <img src={cover} alt="" className="size-full scale-125 object-cover blur-[100px] saturate-125 brightness-50" />}
        <div className="absolute inset-0 bg-black/55" />
      </div>

      <button
        onClick={onClose}
        aria-label="Close"
        className="fixed top-4 right-4 z-10 grid size-9 place-items-center rounded-full text-white/60 transition hover:bg-white/10 hover:text-white sm:top-6 sm:right-6"
      >
        ✕
      </button>

      <div className="flex flex-col items-center gap-4">
        <CdFace
          title={title}
          cover={cover}
          tracks={shown}
          mainArtists={mainArtists}
          album={album}
          palette={palette}
          font={font}
          lines={lines}
        />
        <p className="text-xs text-white/45">{status}</p>
      </div>
    </div>,
    document.body,
  )
}

// Credits as short printed lines, like the small print on a CD.
function creditLines(credits: GroupedCredits) {
  // At most CAPS[group] names; past that just "and more" (the lookup stops
  // early, so an exact count wouldn't be right anyway).
  const list = (group: CreditGroup, withDetail: boolean) => {
    const people = credits[group]
    const shown = people.slice(0, CAPS[group]).map((p) =>
      // One detail, and "drums (drum set)" -> "drums" to avoid nested brackets.
      withDetail && p.details.length ? `${p.name} (${p.details[0].replace(/\s*\(.*\)/, '')})` : p.name,
    )
    return people.length > shown.length ? `${shown.join(', ')} and more` : shown.join(', ').replace(/, ([^,]*)$/, ' and $1')
  }

  // "top": who made it (also used on the right of short albums); "rest": the small print.
  const top: string[] = []
  const rest: string[] = []
  if (credits.Producers.length) top.push(`Produced by ${list('Producers', false)}`)
  if (credits.Writers.length) top.push(`Written by ${list('Writers', false)}`)
  if (credits.Performers.length) rest.push(`Performed by ${list('Performers', true)}`)
  if (credits.Engineers.length) rest.push(`Engineered by ${list('Engineers', true)}`)
  return { top, rest }
}

// A printed CD face (see the layout comments): everything sits on the disc,
// positioned in percentages of its size, text sized relative to it (cqw).
function CdFace({
  title,
  cover,
  tracks,
  mainArtists,
  album,
  palette,
  font,
  lines,
}: {
  title: string
  cover?: string
  tracks: Track[]
  mainArtists: Artist[]
  album: { label?: string; copyright?: string } | null
  palette: Palette | null
  font: SongFont
  lines: { top: string[]; rest: string[] } | null
}) {
  const { face, ink } = discTheme(palette)
  const left = tracks.slice(0, SIDE)
  const right = tracks.slice(SIDE)
  // A shiny, slightly rainbow CD surface.
  const iridescent =
    'conic-gradient(from 20deg, #d9d9d9, #f5f5f5, #c9e4f5, #e9d3f2, #f7f0c8, #d4f0dd, #e6e6e6, #cfd8f7, #f2d6d6, #d9d9d9)'

  return (
    <div className="@container relative aspect-square w-[min(94vw,88vh)] rounded-full drop-shadow-2xl">
      {/* Shiny surface showing at the rim (the hub draws its own). */}
      <div
        className="absolute inset-0 rounded-full"
        style={{ background: iridescent, maskImage: 'radial-gradient(circle closest-side, transparent 0 96%, black 96.2%)' }}
      />
      {/* Printed face, with the center hole cut out. */}
      <div
        className="absolute inset-[0.9%] overflow-hidden rounded-full"
        style={{
          background: `radial-gradient(circle at 35% 30%, rgb(255 255 255 / 0.35), transparent 60%), ${face}`,
          color: ink,
          // Cut out the hub (12% of the disc across).
          maskImage: 'radial-gradient(circle closest-side, transparent 0 12%, black 12.2%)',
        }}
      >
        {/* Top band: just the name, between two rules. */}
        <div className="absolute top-[13%] right-[17%] left-[17%] h-[0.25cqw]" style={{ background: ink }} />
        <div className="absolute top-[29%] right-[6%] left-[6%] h-[0.25cqw]" style={{ background: ink }} />
        <FitText className="absolute top-[16%] right-[12%] left-[12%] h-[11%] text-center font-bold" font={font} maxSize={6}>
          {title}
        </FitText>

        {/* The cover art in the middle, around the hub. */}
        {cover && (
          <img
            src={cover}
            alt=""
            className="absolute top-[32%] left-[32%] size-[36%] rounded-full object-cover"
            style={{ boxShadow: `0 0 0 0.3cqw color-mix(in srgb, ${ink} 25%, transparent)` }}
          />
        )}

        {/* Songs, either side of the hub. */}
        <TrackColumn tracks={left} start={1} className="top-[35%] left-[7%] w-[24%]" />
        {right.length > 0 ? (
          <TrackColumn tracks={right} start={SIDE + 1} className="top-[35%] right-[7%] w-[24%]" />
        ) : (
          // Short albums: who made it, label-style, on the right.
          <div className="absolute top-[38%] right-[7%] w-[24%] space-y-[1.2cqw] text-right" style={{ fontSize: '1.55cqw' }}>
            {lines?.top.map((l) => (
              <p key={l} className="leading-snug">{l}</p>
            ))}
            {album?.copyright && <p className="leading-snug opacity-70">{album.copyright}</p>}
            {album?.label && (
              <p className="font-bold" style={{ fontSize: '2.4cqw' }}>{album.label}</p>
            )}
          </div>
        )}

        {/* Bottom: the main artists, a little larger than the small print under them. */}
        <div
          className="absolute top-[72%] right-[22%] left-[22%] h-[19%] space-y-[0.8cqw] overflow-hidden text-center leading-snug"
          style={{ fontSize: '1.35cqw' }}
        >
          {mainArtists.length > 0 && (
            <FitText className="mb-[1.2cqw] h-[3cqw] font-bold" font={font} maxSize={2.2}>
              {mainArtists.map((a, i) => (
                <span key={a.id ?? a.name}>
                  {i > 0 && ' · '}
                  <ArtistLink artist={a} className="hover:no-underline" />
                </span>
              ))}
            </FitText>
          )}
          {(right.length > 0 ? [...(lines?.top ?? []), ...(lines?.rest ?? [])] : (lines?.rest ?? [])).map((l) => (
            <p key={l}>{l}</p>
          ))}
        </div>
      </div>

      {/* Hub: a thin mirror ring, a sliver of clear plastic, then the hole. */}
      <div
        className="absolute inset-[44%] rounded-full"
        style={{ background: iridescent, maskImage: 'radial-gradient(circle closest-side, transparent 0 72%, black 73%)' }}
      />
      <div
        className="absolute inset-[46%] rounded-full"
        style={{
          background: 'rgb(255 255 255 / 0.12)',
          boxShadow: 'inset 0 0 0 1px rgb(255 255 255 / 0.3)',
          maskImage: 'radial-gradient(circle closest-side, transparent 0 62%, black 63%)',
        }}
      />
    </div>
  )
}

// How the disc is printed, from the cover: dark covers get a black disc with
// light ink, vivid ones are printed in the cover's color, light ones get a
// pale tint with dark ink.
function discTheme(palette: Palette | null) {
  if (!palette) return { face: '#e9e7e2', ink: '#151515' }
  const { accent, brightness, vividness, rgb } = palette
  if (brightness < 0.3) {
    return { face: `color-mix(in srgb, ${accent} 14%, #0b0b0b)`, ink: `color-mix(in srgb, ${accent} 30%, #f1f1f1)` }
  }
  if (vividness > 0.45 && brightness < 0.7) {
    const face = `color-mix(in srgb, ${accent} 85%, #000)`
    return { face, ink: isLight(rgb) ? '#121212' : '#f7f7f7' }
  }
  return { face: `color-mix(in srgb, ${accent} 22%, #f3f2ef)`, ink: `color-mix(in srgb, ${accent} 30%, #151515)` }
}

// One line of text in `font`, shrunk (from maxSize cqw) until it fits its box,
// since display fonts vary a lot in width.
function FitText({ children, className, font, maxSize }: { children: React.ReactNode; className: string; font: SongFont; maxSize: number }) {
  const ref = useRef<HTMLDivElement>(null)
  const [size, setSize] = useState(maxSize)
  useLayoutEffect(() => {
    const el = ref.current
    const text = el?.firstElementChild as HTMLElement | null
    if (!el || !text) return
    let s = maxSize
    el.style.fontSize = `${s}cqw`
    while (s > maxSize * 0.4 && (text.offsetWidth > el.clientWidth || text.offsetHeight > el.clientHeight)) {
      s -= maxSize * 0.05
      el.style.fontSize = `${s}cqw`
    }
    setSize(s)
  }, [children, font, maxSize])
  return (
    <div
      ref={ref}
      className={`flex items-center justify-center overflow-hidden whitespace-nowrap leading-none ${className}`}
      style={{ ...font, fontSize: `${size}cqw` }}
    >
      <span>{children}</span>
    </div>
  )
}

function TrackColumn({ tracks, start, className }: { tracks: Track[]; start: number; className: string }) {
  return (
    <ol className={`absolute ${className}`} style={{ fontSize: '1.65cqw', lineHeight: 1.35 }}>
      {tracks.map((t, i) => (
        <li key={`${t.id}-${i}`} className="flex gap-[0.8cqw]">
          <span className="w-[2.4cqw] shrink-0 text-right tabular-nums opacity-60">{start + i}.</span>
          <span className="min-w-0 truncate">{withoutFeatures(t.name)}</span>
        </li>
      ))}
    </ol>
  )
}
