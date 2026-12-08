import { useSyncExternalStore } from 'react'

// Artists you've saved (the bookmark on an artist's page), newest first,
// kept in this browser. Shown on the Saved page (S).

export type SavedArtist = { id: string; name: string; image?: string; savedAt: number }

const KEY = 'saved_artists'
const listeners = new Set<() => void>()

function read(): SavedArtist[] {
  try {
    return JSON.parse(localStorage.getItem(KEY) ?? '[]')
  } catch {
    return []
  }
}

let artists = read()

function write(next: SavedArtist[]) {
  artists = next
  try {
    localStorage.setItem(KEY, JSON.stringify(next))
  } catch {
    // storage blocked: kept for this visit only
  }
  listeners.forEach((l) => l())
}

export function useSavedArtists() {
  return useSyncExternalStore(
    (l) => (listeners.add(l), () => listeners.delete(l)),
    () => artists,
  )
}

export function setArtistSaved(artist: { id: string; name: string; image?: string }, saved: boolean) {
  const rest = artists.filter((a) => a.id !== artist.id)
  write(saved ? [{ ...artist, savedAt: Date.now() }, ...rest] : rest)
}
