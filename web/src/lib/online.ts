import { useSyncExternalStore } from 'react'

// Whether Spotify's servers can be reached: the browser's own online flag,
// corrected by how our Spotify requests actually go (a request that can't get
// through means offline; any answer at all means online).

let online = navigator.onLine
const listeners = new Set<() => void>()

export function setOnline(next: boolean) {
  if (next === online) return
  online = next
  listeners.forEach((l) => l())
}

window.addEventListener('online', () => setOnline(true))
window.addEventListener('offline', () => setOnline(false))

export function useOnline() {
  return useSyncExternalStore(
    (l) => (listeners.add(l), () => listeners.delete(l)),
    () => online,
  )
}
