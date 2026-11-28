import { useSyncExternalStore } from 'react'
import type { Track } from '../spotify'

// The bucket: songs set aside from anywhere in the app, kept in this browser.
// Each song is in it once (by URI).

export type BucketSong = {
  uri: string
  id: string | null
  name: string
  artists: { id: string | null; name: string }[]
  album: { id: string | null; name: string }
  image?: string
  duration?: number // ms
  addedAt: number
}

const KEY = 'bucket'
const listeners = new Set<() => void>()

function read(): BucketSong[] {
  try {
    return JSON.parse(localStorage.getItem(KEY) ?? '[]')
  } catch {
    return []
  }
}

let songs = read()

function write(next: BucketSong[]) {
  songs = next
  try {
    localStorage.setItem(KEY, JSON.stringify(next))
  } catch {
    // storage full or blocked: keep it in memory for this visit
  }
  listeners.forEach((l) => l())
}

// Adds songs not already in the bucket; returns how many were new.
export function addToBucket(tracks: Track[], fallbackImage?: string) {
  const have = new Set(songs.map((s) => s.uri))
  const now = Date.now()
  const fresh = tracks
    .filter((t) => !have.has(t.uri) && (have.add(t.uri), true))
    .map((t) => ({
      uri: t.uri,
      id: t.id,
      name: t.name,
      artists: t.artists.map((a) => ({ id: a.id, name: a.name })),
      album: { id: t.album.id, name: t.album.name },
      image: (t.album as { images?: { url: string }[] }).images?.at(-1)?.url ?? fallbackImage,
      duration: t.duration_ms,
      addedAt: now,
    }))
  if (fresh.length) write([...songs, ...fresh])
  return fresh.length
}

export const removeFromBucket = (uri: string) => write(songs.filter((s) => s.uri !== uri))
export const clearBucket = () => write([])

export function useBucket() {
  return useSyncExternalStore(
    (l) => (listeners.add(l), () => listeners.delete(l)),
    () => songs,
  )
}
