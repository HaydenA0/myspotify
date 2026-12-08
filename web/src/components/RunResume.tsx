import { useEffect } from 'react'
import { useNowPlaying } from '../lib/player'
import { isRunContext, noteRunPosition } from '../lib/run'

// Keeps your place in the run while it plays. (Going back to it after a
// detour is the main queue's "Back to" button, see BackToMain.)
export default function RunResume() {
  const now = useNowPlaying()
  const playingRun = isRunContext(now.context)

  // Every report while the run plays, and every few seconds in between.
  useEffect(() => {
    if (!playingRun) return
    noteRunPosition(now)
    const timer = setInterval(() => noteRunPosition(now), 5000)
    return () => clearInterval(timer)
  }, [now, playingRun])

  return null
}
