import { useEffect, useMemo, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { coverPalette } from '../lib/color'
import { getLyrics, type LyricLine } from '../lib/lyrics'
import { currentPosition, useNowPlaying } from '../lib/player'
import { displayTitle } from '../lib/title'

// Epic mode (F twice, quickly): the cover fills the screen, washed into its
// colors, and the lyrics come word by word: the word sung now lands big, the
// three before it stacked above, smaller and fainter. Esc or F leaves.

type Word = { text: string; start: number; end: number } // ms

const BEHIND = 3 // words still shown above the one sung now
const SIZES = [1, 0.5, 0.36, 0.28] // by age: now, then older
const OPACITIES = [1, 0.85, 0.5, 0.25]
const TRAIL = [ // the glowing copies behind an arriving word
  { delay: 50, blur: 6 },
  { delay: 110, blur: 12 },
  { delay: 180, blur: 20 },
]
const BLURS = [0, 2.5, 6, 11] // px: the further away, the blurrier
// How far up each word's bottom sits, in the big word's size: the words below it, stacked.
const RISE = SIZES.map((_, age) => SIZES.slice(0, age).reduce((sum, size) => sum + size * 0.92, 0))
const MAX_WORD_MS = 900 // a word lasts at most this (long gaps stay gaps)
const LINGER_MS = 700 // a word stays this long after its end, before a gap empties the screen

// Line-synced lyrics as timed words: each line's time is shared between its
// words by length (a long word takes longer to sing).
function toWords(lines: LyricLine[], duration: number): Word[] {
  const words: Word[] = []
  lines.forEach((line, i) => {
    const parts = line.text.split(/\s+/).filter(Boolean)
    if (parts.length === 0) return
    const next = lines[i + 1]?.time ?? (duration || line.time + parts.length * MAX_WORD_MS)
    const weights = parts.map((p) => p.length + 2)
    const total = weights.reduce((a, b) => a + b, 0)
    const span = Math.min(next - line.time, total * (MAX_WORD_MS / 6))
    let t = line.time
    parts.forEach((text, j) => {
      const length = (span * weights[j]) / total
      words.push({ text, start: t, end: t + length })
      t += length
    })
  })
  return words
}

// Where the song is in its words: the last one started, and whether it's
// over (a gap: nothing sung now, the next ones coming).
function placeIn(words: Word[], ms: number) {
  let lo = 0
  let hi = words.length - 1
  let cur = -1
  while (lo <= hi) {
    const mid = (lo + hi) >> 1
    if (words[mid].start <= ms) {
      cur = mid
      lo = mid + 1
    } else hi = mid - 1
  }
  const gap = cur < 0 || ms > words[cur].end + LINGER_MS
  return { cur, gap }
}

export default function EpicMode({ onClose }: { onClose: () => void }) {
  const now = useNowPlaying()
  const { track } = now
  const [lines, setLines] = useState<LyricLine[] | null>(null)

  useEffect(() => {
    setLines(null)
    if (!track) return
    let cancelled = false
    getLyrics(track).then((l) => !cancelled && setLines(l.kind === 'synced' ? l.lines : []))
    return () => {
      cancelled = true
    }
  }, [track?.uri]) // eslint-disable-line react-hooks/exhaustive-deps

  const words = useMemo(() => toWords(lines ?? [], track?.duration ?? 0), [lines, track?.duration])

  // Follow the song each frame, re-rendering only when the word changes.
  const nowRef = useRef(now)
  nowRef.current = now
  const [place, setPlace] = useState('-1:1')
  useEffect(() => {
    let frame = 0
    const tick = () => {
      const { cur, gap } = placeIn(words, currentPosition(nowRef.current))
      setPlace(`${cur}:${gap ? 1 : 0}`)
      frame = requestAnimationFrame(tick)
    }
    tick()
    return () => cancelAnimationFrame(frame)
  }, [words])
  const [curText, gapText] = place.split(':')
  const cur = Number(curText)
  const gap = gapText === '1'

  // The cover's two strongest colors (the second may be missing: then the
  // first, turned a little round the color wheel).
  const coverUrl = track?.album.imageLarge ?? track?.album.image
  const [colors, setColors] = useState<[string, string | null]>(['rgb(115 115 115)', null])
  useEffect(() => {
    if (coverUrl) coverPalette(coverUrl).then((p) => setColors([p.colors[0] ?? p.accent, p.colors[1] ?? null]))
  }, [coverUrl])

  // Spotify's bigger cover when it has one (the usual is 640px, soft on a
  // big screen), else the usual.
  const [sharp, setSharp] = useState<string | undefined>()
  useEffect(() => {
    setSharp(coverUrl)
    const big = coverUrl?.replace('ab67616d0000b273', 'ab67616d000082c1')
    if (!big || big === coverUrl) return
    let cancelled = false
    const img = new Image()
    img.onload = () => !cancelled && setSharp(big)
    img.src = big
    return () => {
      cancelled = true
    }
  }, [coverUrl])

  // Esc or F leaves (before the full player or anything else hears them).
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.ctrlKey || e.metaKey || e.altKey) return
      if (e.key !== 'Escape' && e.key.toLowerCase() !== 'f') return
      e.preventDefault()
      e.stopImmediatePropagation()
      onClose()
    }
    window.addEventListener('keydown', onKeyDown, { capture: true })
    return () => window.removeEventListener('keydown', onKeyDown, { capture: true })
  }, [onClose])

  // The whole screen; leaving it (Esc, F11) leaves epic mode too.
  useEffect(() => {
    let entered = false
    const onChange = () => {
      if (document.fullscreenElement) entered = true
      else if (entered) onClose()
    }
    document.addEventListener('fullscreenchange', onChange)
    if (!document.fullscreenElement) document.documentElement.requestFullscreen?.().catch(() => {})
    return () => {
      document.removeEventListener('fullscreenchange', onChange)
      if (entered && document.fullscreenElement) document.exitFullscreen().catch(() => {})
    }
  }, [onClose])

  if (!track) return null
  const [a, b] = colors
  // White hot at the letters, then the two colors around them.
  const glow = `0 0 10px rgb(255 255 255 / 0.75), 0 0 34px ${a}, 0 0 80px ${b ?? a}, 0 0 140px ${b ?? a}`
  const { title } = displayTitle(track.name)

  // The word sung now, and the three before it above it, smaller and fainter
  // the older they are. A gap fades them all.
  const shown: { index: number; age: number }[] = []
  for (let i = Math.max(0, cur - BEHIND); i <= cur; i++) shown.push({ index: i, age: cur - i })

  return createPortal(
    <div data-modal aria-label="Epic mode" className="fixed inset-0 z-[90] overflow-hidden bg-black text-white animate-[fade-in_400ms_ease-out]">
      {/* The cover, the whole screen: washed into its colors, but clear in
          the middle, up and to the left. Moved only by transform (on the GPU). */}
      {sharp && (
        <div key={sharp} className="absolute inset-0 animate-[fade-in_800ms_ease-out,epic-breathe_24s_ease-in-out_infinite] will-change-transform">
          <img src={sharp} alt="" className="absolute inset-0 size-full scale-105 object-cover blur-[28px] brightness-[0.45] saturate-[1.5]" />
          <img
            src={sharp}
            alt=""
            className="absolute inset-0 size-full object-cover brightness-[0.55] saturate-[1.3]"
            style={{ maskImage: 'radial-gradient(ellipse 45% 50% at 40% 38%, black 30%, transparent 100%)' }}
          />
        </div>
      )}
      {/* Two glows in its colors, in opposite corners. Soft gradients (no
          blur filter), breathing by transform only. */}
      <div
        className="absolute -top-[30vmax] -right-[30vmax] size-[85vmax] rounded-full opacity-90 will-change-transform animate-[epic-glow_9s_ease-in-out_infinite_alternate]"
        style={{ background: `radial-gradient(closest-side, ${a}, color-mix(in srgb, ${a} 35%, transparent) 55%, transparent)` }}
      />
      <div
        className="absolute -bottom-[30vmax] -left-[30vmax] size-[85vmax] rounded-full opacity-90 will-change-transform animate-[epic-glow_9s_ease-in-out_-4.5s_infinite_alternate]"
        style={{
          background: `radial-gradient(closest-side, ${b ?? a}, color-mix(in srgb, ${b ?? a} 35%, transparent) 55%, transparent)`,
          filter: b ? undefined : 'hue-rotate(55deg)',
        }}
      />

      {/* The words, stacked up from the one sung now (its bottom at 62% of
          the screen). Placed and sized by transform only: no layout per word. */}
      <div
        className="absolute top-[62%] left-1/2 font-black leading-[0.95] tracking-tight transition-transform duration-700 ease-in-out will-change-transform"
        style={{
          // Each new word puts the stack a little higher or lower, in a slow wave.
          transform: `translateY(calc(var(--h) * ${-Math.sin(Math.max(cur, 0) * 0.9) * 0.22}))`, fontFamily: "'Figtree Variable', sans-serif", fontWeight: 900, ['--h' as string]: 'clamp(4rem, 13vw, 12rem)', fontSize: 'var(--h)' }}
      >
        {shown.map(({ index, age }) => {
          const here = age === 0
          // Every other word comes in from the right, the rest from the left.
          const side = index % 2 === 0 ? 1 : -1
          return (
            <span
              key={index}
              className="absolute bottom-0 left-0 origin-bottom whitespace-nowrap transition-[transform,opacity,filter] duration-[900ms] ease-out will-change-transform"
              style={{
                transform: `translateX(calc(-50% + ${side * 4}vw)) translateY(calc(var(--h) * ${-RISE[age]})) scale(${SIZES[age]})`,
                opacity: gap ? 0 : OPACITIES[age],
                filter: BLURS[age] ? `blur(${BLURS[age]}px)` : undefined,
                textShadow: glow,
              }}
            >
              {/* Arriving: a trail of glowing copies in the cover's colors
                  following it in, and a flare of light where it lands. Each
                  pre-blurred once, then only moved and faded (on the GPU). */}
              {here &&
                TRAIL.map((t, i) => (
                  <span
                    key={i}
                    aria-hidden
                    className="pointer-events-none absolute inset-0 animate-[epic-trail_900ms_cubic-bezier(.2,1,.3,1)_both] will-change-transform"
                    style={{
                      ['--from' as string]: `${side * 30}vw`,
                      animationDelay: `${t.delay}ms`,
                      color: i % 2 ? (b ?? a) : a,
                      filter: `blur(${t.blur}px) brightness(1.8)`,
                      opacity: 0,
                      textShadow: 'none',
                    }}
                  >
                    {words[index].text}
                  </span>
                ))}
              {here && (
                <span
                  aria-hidden
                  className="pointer-events-none absolute inset-0 animate-[epic-flare_1100ms_ease-out_both] will-change-transform"
                  style={{ filter: 'blur(26px)', opacity: 0, textShadow: 'none' }}
                >
                  {words[index].text}
                </span>
              )}
              <span
                className={`relative inline-block ${here ? 'animate-[epic-land_700ms_cubic-bezier(.2,1,.3,1)]' : ''}`}
                style={{ ['--from' as string]: `${side * 30}vw` }}
              >
                {words[index].text}
              </span>
            </span>
          )
        })}
        {lines !== null && words.length === 0 && (
          <span className="absolute bottom-0 left-0 -translate-x-1/2 text-center text-[clamp(3rem,9vw,8rem)] whitespace-nowrap" style={{ textShadow: glow }}>
            {title}
          </span>
        )}
      </div>

      {/* What it is, quietly. */}
      <p className="absolute bottom-8 left-10 max-w-[60vw] truncate text-sm text-white/45">
        <span className="font-semibold text-white/65">{title}</span> · {track.artists.map((a) => a.name).join(', ')}
      </p>
    </div>,
    document.body,
  )
}
