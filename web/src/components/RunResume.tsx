import { useEffect } from 'react'
import { useLocation } from 'react-router'
import { isLoggedIn } from '../auth'
import { useNowPlaying } from '../lib/player'
import { forgetResume, isRunContext, noteRunPosition, resumePlace, resumeRun, useRun } from '../lib/run'
import { withoutFeatures } from '../lib/title'

// Keeps your place in the run while it plays, and once you've moved on to
// something else, offers to go back: a small button beside the bottom bar
// (where the bar would be on the home page, which has none).
export default function RunResume() {
  const { pathname } = useLocation()
  const now = useNowPlaying()
  const run = useRun()
  const playingRun = isRunContext(now.context)

  // Every report while the run plays, and every few seconds in between.
  useEffect(() => {
    if (!playingRun) return
    noteRunPosition(now)
    const timer = setInterval(() => noteRunPosition(now), 5000)
    return () => clearInterval(timer)
  }, [now, playingRun])

  if (!isLoggedIn() || ['/login', '/callback'].includes(pathname)) return null
  const place = resumePlace()
  if (playingRun || !run.order.length || !run.resume || !place) return null

  const home = pathname === '/'
  return (
    <button
      onClick={() => resumeRun()}
      // Right-click: not interested, hide it (until the run plays again).
      onContextMenu={(e) => {
        e.preventDefault()
        forgetResume()
      }}
      onMouseDown={(e) => e.preventDefault()} // keep focus off it, so Space stays play/pause
      title="Back to your catalogues (right-click to dismiss)"
      // Beside the bar: half its width (min(26rem, 100vw - 11rem)) right of the middle, plus a gap.
      style={home ? undefined : { left: 'calc(50% + min(13rem, 50vw - 5.5rem) + 0.75rem)' }}
      className={`glass fixed bottom-6 z-40 flex h-[3.75rem] max-w-64 items-center gap-2.5 rounded-2xl px-4 text-left text-sm transition hover:brightness-125 animate-[fade-in_200ms_ease-out] ${
        home ? 'left-1/2 -translate-x-1/2' : ''
      }`}
    >
      <span aria-hidden className="text-lg">↩</span>
      <span className="min-w-0">
        <span className="block truncate font-bold">{withoutFeatures(place.song)}</span>
        <span className="block truncate text-xs text-white/55">{place.catalogue}</span>
      </span>
    </button>
  )
}
