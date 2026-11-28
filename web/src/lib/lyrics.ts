import type { PlayingTrack } from './player'

// Lyrics from our backend (Spotify's own, else LRCLIB), parsed for display.

export type LyricLine = { time: number; text: string } // time in ms; text '' is a gap
export type Lyrics =
  | { kind: 'synced'; lines: LyricLine[] }
  | { kind: 'plain'; lines: string[] }
  | { kind: 'instrumental' }
  | { kind: 'none' }

type Raw = { found: boolean; instrumental: boolean; synced: string | null; plain: string | null }

const cache = new Map<string, Promise<Lyrics>>()

export function getLyrics(track: PlayingTrack): Promise<Lyrics> {
  let request = cache.get(track.uri)
  if (!request) {
    const params = new URLSearchParams({ track: track.name, artist: track.artists[0]?.name ?? '' })
    if (track.album.name) params.set('album', track.album.name)
    if (track.duration) params.set('duration', String(Math.round(track.duration / 1000)))
    request = spotifyLyrics(track.uri)
      .then((fromSpotify) =>
        fromSpotify === 'unavailable' || fromSpotify === null
          ? fetch(`/api/lyrics?${params}`)
              .then((res) => (res.ok ? (res.json() as Promise<Raw>) : Promise.reject(new Error(`status ${res.status}`))))
              .then(parse)
              .then((l) => {
                // Spotify couldn't be asked (e.g. offline): "none" isn't final.
                if (l.kind === 'none' && fromSpotify === 'unavailable') cache.delete(track.uri)
                return l
              })
          : fromSpotify,
      )
      .catch((): Lyrics => {
        cache.delete(track.uri) // try again next time
        return { kind: 'none' }
      })
    cache.set(track.uri, request)
  }
  return request
}

// Spotify's own lyrics, through our server's session (saved there, so songs
// heard before work offline). null when Spotify has none, 'unavailable' when
// it couldn't be asked; LRCLIB is tried either way.
async function spotifyLyrics(uri: string): Promise<Lyrics | null | 'unavailable'> {
  const id = uri.startsWith('spotify:track:') ? uri.split(':')[2] : null
  if (!id) return null
  try {
    const res = await fetch(`/api/playback/lyrics/${id}`)
    if (res.status === 404) return null
    if (!res.ok) return 'unavailable'
    type Line = { startTimeMs: string; words: string }
    const body: { lyrics?: { syncType?: string; lines?: Line[] } } = await res.json()
    const lines = body.lyrics?.lines ?? []
    if (lines.length === 0) return null
    if (body.lyrics?.syncType === 'LINE_SYNCED') {
      // Spotify marks gaps with "♪"; our view shows '' as a gap.
      return { kind: 'synced', lines: lines.map((l) => ({ time: Number(l.startTimeMs), text: l.words === '♪' ? '' : l.words })) }
    }
    return { kind: 'plain', lines: lines.map((l) => l.words) }
  } catch {
    return 'unavailable'
  }
}

function parse(raw: Raw): Lyrics {
  if (raw.synced) return { kind: 'synced', lines: parseLrc(raw.synced) }
  if (raw.plain) return { kind: 'plain', lines: raw.plain.split('\n') }
  if (raw.instrumental) return { kind: 'instrumental' }
  return { kind: 'none' }
}

// "[01:02.34] text" (a line may carry several timestamps) -> sorted lines.
function parseLrc(lrc: string): LyricLine[] {
  const lines: LyricLine[] = []
  for (const row of lrc.split('\n')) {
    const stamps = [...row.matchAll(/\[(\d+):(\d+(?:\.\d+)?)\]/g)]
    const text = row.replace(/\[[^\]]*\]/g, '').trim()
    for (const [, min, sec] of stamps) lines.push({ time: (Number(min) * 60 + Number(sec)) * 1000, text })
  }
  return lines.sort((a, b) => a.time - b.time)
}
