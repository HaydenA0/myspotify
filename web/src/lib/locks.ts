import { useSyncExternalStore } from 'react'

// Locked playlists: their songs can't be moved, removed or added to from this
// app (e.g. playlists with custom transitions made in the Spotify app).
// A playlist is locked when locked here (kept in this browser) or when its
// Spotify description contains #mix: Spotify's API doesn't say whether a
// playlist uses mixing, so the tag, set in the Spotify app, says it instead.

const KEY = 'locked_playlists'
const listeners = new Set<() => void>()

function read(): Set<string> {
  try {
    return new Set(JSON.parse(localStorage.getItem(KEY) ?? '[]'))
  } catch {
    return new Set()
  }
}

let locked = read()

// "#mix" as its own word, any capitalization.
export const hasMixTag = (description?: string | null) => !!description && /(^|[^\w#])#mix\b/i.test(description)

// For a playlist object (with its description) or just an id.
export const isLocked = (playlist: string | { id: string; description?: string | null }) =>
  typeof playlist === 'string' ? locked.has(playlist) : locked.has(playlist.id) || hasMixTag(playlist.description)

export function toggleLock(playlistId: string) {
  const next = new Set(locked)
  if (next.has(playlistId)) next.delete(playlistId)
  else next.add(playlistId)
  locked = next
  localStorage.setItem(KEY, JSON.stringify([...next]))
  listeners.forEach((l) => l())
}

export function useLocks() {
  return useSyncExternalStore(
    (l) => (listeners.add(l), () => listeners.delete(l)),
    () => locked,
  )
}
