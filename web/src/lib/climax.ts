import { spotifyApi } from '../auth'
import { getLyrics } from './lyrics'
import { playTrack, type PlayingTrack } from './player'
import { toast } from './toast'

// "Play the climax": no audio analysis is available, so the chorus is found
// from the synced lyrics instead: it's the most repeated line. The song starts
// just before that line's second time round (usually the bigger chorus), or
// its first if there's only one. Without synced lyrics, about 40% in.

export type ClimaxSong = {
  uri: string
  id: string | null
  name: string
  artists: { id: string | null; name: string }[]
  album: { id: string | null; name: string }
  image?: string
  duration?: number
}

const normalize = (line: string) => line.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, ' ').trim()

async function durationOf(song: ClimaxSong) {
  if (song.duration) return song.duration
  if (!song.id) return 0
  const full = await spotifyApi<{ duration_ms: number }>(`/tracks/${song.id}`) // cached for a week
  return full.duration_ms
}

export async function climaxStart(song: ClimaxSong): Promise<{ ms: number; fromLyrics: boolean; duration: number }> {
  const duration = await durationOf(song).catch(() => 0)
  const lyrics = await getLyrics({ uri: song.uri, name: song.name, artists: song.artists, album: song.album, duration })
  if (lyrics.kind === 'synced') {
    const counts = new Map<string, number[]>()
    for (const line of lyrics.lines) {
      const key = normalize(line.text)
      if (key.length < 4) continue // "♪", "oh", "yeah"
      counts.set(key, [...(counts.get(key) ?? []), line.time])
    }
    const [, times] = [...counts.entries()].sort((a, b) => b[1].length - a[1].length)[0] ?? []
    if (times && times.length >= 2) {
      const usable = times.filter((t) => !duration || t < duration - 20_000)
      const pick = usable[1] ?? usable[0] ?? times[0]
      return { ms: Math.max(0, pick - 1500), fromLyrics: true, duration }
    }
  }
  return { ms: duration * 0.4, fromLyrics: false, duration }
}

export async function playClimax(song: ClimaxSong) {
  try {
    const { ms, fromLyrics, duration } = await climaxStart(song)
    const track: PlayingTrack = { uri: song.uri, name: song.name, artists: song.artists, album: { ...song.album, image: song.image }, duration }
    await playTrack(track, ms)
    toast(fromLyrics ? `Playing “${song.name}” from the chorus` : `Playing “${song.name}” from 40% in (no synced lyrics)`)
  } catch (e) {
    console.error(e)
    toast(`Couldn't play “${song.name}”`)
  }
}
