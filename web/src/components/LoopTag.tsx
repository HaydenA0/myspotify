import { useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { useLoop, useNowPlaying } from '../lib/player'
import { withoutFeatures } from '../lib/title'
import { glassStyle } from './ArtistLink'

// "LOOP 3" while a small loop plays; resting on it lists the songs going
// round, the one playing now lit.
export default function LoopTag({ className = '', accent }: { className?: string; accent?: string }) {
  const loop = useLoop()
  const playing = useNowPlaying().track?.uri
  const ref = useRef<HTMLSpanElement>(null)
  const [open, setOpen] = useState(false)
  const timer = useRef(0)
  if (!loop) return null

  const enter = () => {
    window.clearTimeout(timer.current)
    timer.current = window.setTimeout(() => setOpen(true), 150)
  }
  const leave = () => {
    window.clearTimeout(timer.current)
    timer.current = window.setTimeout(() => setOpen(false), 200)
  }

  // Above the tag when it's low in the window (the bar), else below.
  const r = ref.current?.getBoundingClientRect()
  const width = 280
  const place: React.CSSProperties | null = r
    ? {
        left: Math.max(12, Math.min(r.left + r.width / 2 - width / 2, window.innerWidth - width - 12)),
        ...(r.top > window.innerHeight / 2 ? { bottom: window.innerHeight - r.top + 10 } : { top: r.bottom + 10 }),
      }
    : null

  return (
    <>
      <span ref={ref} onMouseEnter={enter} onMouseLeave={leave} className={`cursor-default ${className}`}>
        LOOP {loop.length}
      </span>
      {open &&
        place &&
        createPortal(
          <div
            onMouseEnter={enter}
            onMouseLeave={leave}
            // Events stay here (React passes them up to the bar, a button, through the portal).
            onClick={(e) => e.stopPropagation()}
            onMouseDown={(e) => e.stopPropagation()}
            className="fixed z-[60] rounded-xl p-2 font-sans text-white animate-[fade-in_120ms_ease-out]"
            style={{ ...place, width, ...glassStyle(accent) }}
          >
            <p className="px-2 pt-1 pb-2 text-[10px] font-bold uppercase tracking-[0.2em] text-white/45">Looping {loop.length} songs</p>
            <ol className="no-scrollbar max-h-80 space-y-0.5 overflow-y-auto overscroll-contain">
              {loop.map((t, i) => {
                const now = t.uri === playing
                return (
                  <li key={`${t.uri}#${i}`} className={`flex items-center gap-2.5 rounded-lg px-2 py-1.5 ${now ? 'bg-white/10' : ''}`}>
                    {t.album.image ? (
                      <img src={t.album.image} alt="" className="size-8 shrink-0 rounded object-cover" />
                    ) : (
                      <span className="grid size-8 shrink-0 place-items-center rounded bg-white/10 text-white/30">♪</span>
                    )}
                    <span className="min-w-0 flex-1">
                      <span className={`block truncate text-sm ${now ? 'font-bold' : 'font-medium text-white/80'}`}>{withoutFeatures(t.name)}</span>
                      <span className="block truncate text-xs text-white/45">{t.artists.map((a) => a.name).join(', ')}</span>
                    </span>
                    {now && <span aria-label="Playing now" className="text-xs text-white/70">♪</span>}
                  </li>
                )
              })}
            </ol>
          </div>,
          document.body,
        )}
    </>
  )
}
