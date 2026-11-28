// App-wide requests between parts that don't share state: anything can ask
// the bottom bar to open the full player, or the bucket badge its window.

const OPEN_FULL_PLAYER = 'open-full-player'
const OPEN_BUCKET = 'open-bucket'
const CLOSE_FULL_PLAYER = 'close-full-player'

export const closeFullPlayer = () => window.dispatchEvent(new Event(CLOSE_FULL_PLAYER))
export function onCloseFullPlayer(handler: () => void) {
  window.addEventListener(CLOSE_FULL_PLAYER, handler)
  return () => window.removeEventListener(CLOSE_FULL_PLAYER, handler)
}

export const openFullPlayer = () => window.dispatchEvent(new Event(OPEN_FULL_PLAYER))
export const openBucket = () => window.dispatchEvent(new Event(OPEN_BUCKET))

export function onOpenFullPlayer(handler: () => void) {
  window.addEventListener(OPEN_FULL_PLAYER, handler)
  return () => window.removeEventListener(OPEN_FULL_PLAYER, handler)
}

export function onOpenBucket(handler: () => void) {
  window.addEventListener(OPEN_BUCKET, handler)
  return () => window.removeEventListener(OPEN_BUCKET, handler)
}
