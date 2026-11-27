import { useEffect, useState } from 'react'
import { checkPlaylistVersion, getPlaylistTracks, type Playlist, type Track } from '../spotify'

export type PlaylistSong = Pick<Track, 'uri' | 'name' | 'artists'>
export type Contents = Map<string, { uris: Set<string>; songs: PlaylistSong[] }>

// The songs of each playlist, read one playlist at a time (gently, for
// Spotify's rate limit). Unchanged playlists come from cache via their
// version (snapshot_id), so after the first time this is nearly free.
export function usePlaylistContents(playlists: Playlist[] | null) {
  const [contents, setContents] = useState<Contents>(new Map())
  const [progress, setProgress] = useState({ done: 0, total: 0, failed: 0 })

  useEffect(() => {
    if (!playlists) return
    let cancelled = false
    ;(async () => {
      let failed = 0
      for (const [n, playlist] of playlists.entries()) {
        if (cancelled) return
        try {
          const started = performance.now()
          await checkPlaylistVersion(playlist) // the list already carries each version
          const tracks = await getPlaylistTracks(playlist.id)
          if (cancelled) return
          set(playlist.id, tracks)
          // Pause after real downloads (cache hits are near-instant).
          if (performance.now() - started > 60) await new Promise((r) => setTimeout(r, 250))
        } catch (e) {
          console.error(e)
          failed++
        }
        setProgress({ done: n + 1, total: playlists.length, failed })
      }
    })()
    return () => {
      cancelled = true
    }
  }, [playlists])

  function set(playlistId: string, songs: PlaylistSong[]) {
    setContents((prev) => new Map(prev).set(playlistId, { uris: new Set(songs.map((s) => s.uri)), songs }))
  }

  // After adding songs ourselves, reflect it without re-reading.
  function append(playlistId: string, songs: PlaylistSong[]) {
    setContents((prev) => {
      const current = prev.get(playlistId)
      if (!current) return prev
      const all = [...current.songs, ...songs]
      return new Map(prev).set(playlistId, { uris: new Set(all.map((s) => s.uri)), songs: all })
    })
  }

  return { contents, progress, append }
}
