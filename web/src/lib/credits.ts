import type { Track } from '../spotify'

// Song credits from our backend (MusicBrainz), grouped for display.

type Credit = { name: string; role: string; attributes: string[] }
type TrackCredits = { found: boolean; credits: Credit[]; partial?: boolean }
type AlbumIsrcs = { found: boolean; tracks: { title: string; isrc: string | null }[] }

export type CreditGroup = 'Producers' | 'Writers' | 'Performers' | 'Engineers'
export const CREDIT_GROUPS: CreditGroup[] = ['Producers', 'Writers', 'Performers', 'Engineers']

// MusicBrainz relationship types -> our groups; others aren't shown.
const GROUP_OF: Record<string, CreditGroup> = {
  producer: 'Producers',
  writer: 'Writers',
  composer: 'Writers',
  lyricist: 'Writers',
  librettist: 'Writers',
  vocal: 'Performers',
  instrument: 'Performers',
  performer: 'Performers',
  programming: 'Performers',
  'performing orchestra': 'Performers',
  conductor: 'Performers',
  arranger: 'Performers',
  'instrument arranger': 'Performers',
  'vocal arranger': 'Performers',
  engineer: 'Engineers',
  mix: 'Engineers',
  mastering: 'Engineers',
  recording: 'Engineers',
  audio: 'Engineers',
  sound: 'Engineers',
  editor: 'Engineers',
}

export type Person = { name: string; songs: number; details: string[] }
export type GroupedCredits = Record<CreditGroup, Person[]>

const trackCache = new Map<string, Promise<TrackCredits | null>>()

function getTrackCredits(isrc: string): Promise<TrackCredits | null> {
  let request = trackCache.get(isrc)
  if (!request) {
    request = fetch(`/api/credits/isrc/${isrc}`)
      .then((res) => (res.ok ? (res.json() as Promise<TrackCredits>) : null))
      .catch(() => null)
      .then((c) => {
        if (!c || c.partial) trackCache.delete(isrc) // retry next time
        return c
      })
    trackCache.set(isrc, request)
  }
  return request
}

const normalizeTitle = (t: string) =>
  t
    .toLowerCase()
    .replace(/\s*[([].*?[)\]]/g, '') // (feat. …), [Remastered]
    .replace(/\s+-\s+.*$/, '') // " - 2011 Remaster"
    .replace(/[^\p{L}\p{N}]+/gu, '')

// ISRCs for an album's tracks: Spotify leaves them out of album track lists,
// so they come from the matching MusicBrainz release (by title, then position).
async function albumIsrcs(tracks: Track[], album: { upc?: string; title: string; artist?: string }) {
  const params = new URLSearchParams({ title: album.title, tracks: String(tracks.length) })
  if (album.upc) params.set('upc', album.upc)
  if (album.artist) params.set('artist', album.artist)
  try {
    const res = await fetch(`/api/credits/album-isrcs?${params}`)
    if (!res.ok) return tracks.map(() => null)
    const data: AlbumIsrcs = await res.json()
    const byTitle = new Map(data.tracks.map((t) => [normalizeTitle(t.title), t.isrc]))
    return tracks.map((t, i) => byTitle.get(normalizeTitle(t.name)) ?? data.tracks[i]?.isrc ?? null)
  } catch {
    return tracks.map(() => null)
  }
}

// Loads credits for `tracks`, reporting grouped results as songs come in.
// Stops after `maxSongs`, or as soon as `isEnough` says there's no room for
// more (no point asking MusicBrainz for credits that won't be shown).
// Returns a cancel function.
export function loadCredits(
  tracks: Track[],
  album: { upc?: string; title: string; artist?: string } | null,
  { maxSongs, isEnough }: { maxSongs: number; isEnough: (credits: GroupedCredits) => boolean },
  onProgress: (credits: GroupedCredits, done: number, total: number) => void,
): () => void {
  let cancelled = false
  ;(async () => {
    const isrcs = album ? await albumIsrcs(tracks, album) : tracks.map((t) => t.external_ids?.isrc ?? null)
    const todo = isrcs.filter((i): i is string => !!i).slice(0, maxSongs)
    const results: TrackCredits[] = []
    let done = 0
    onProgress(group(results), 0, todo.length)

    // Two at a time; the backend paces MusicBrainz anyway.
    const queue = [...todo]
    const worker = async () => {
      for (let isrc = queue.shift(); isrc && !cancelled; isrc = queue.shift()) {
        const c = await getTrackCredits(isrc)
        if (cancelled) return
        if (c?.found) results.push(c)
        const grouped = group(results)
        done++
        if (isEnough(grouped)) {
          queue.length = 0 // full: skip the remaining songs
          onProgress(grouped, done, done)
          return
        }
        onProgress(grouped, done, todo.length)
      }
    }
    await Promise.all([worker(), worker()])
  })()
  return () => (cancelled = true)
}

function group(results: TrackCredits[]): GroupedCredits {
  const groups = Object.fromEntries(CREDIT_GROUPS.map((g) => [g, new Map<string, Person>()])) as Record<
    CreditGroup,
    Map<string, Person>
  >
  for (const track of results) {
    const seenThisSong = new Set<string>()
    for (const c of track.credits) {
      const g = GROUP_OF[c.role]
      if (!g) continue
      const person = groups[g].get(c.name) ?? { name: c.name, songs: 0, details: [] }
      groups[g].set(c.name, person)
      if (!seenThisSong.has(`${g}|${c.name}`)) {
        seenThisSong.add(`${g}|${c.name}`)
        person.songs++
      }
      // e.g. "guitar", "background vocals", "mix", "mastering"
      const detail = c.attributes.filter((a) => a !== 'assistant' && a !== 'additional')[0] ?? (g === 'Engineers' && c.role !== 'engineer' ? c.role : null)
      if (detail && !person.details.includes(detail)) person.details.push(detail)
    }
  }
  return Object.fromEntries(
    CREDIT_GROUPS.map((g) => [g, [...groups[g].values()].sort((a, b) => b.songs - a.songs || a.name.localeCompare(b.name))]),
  ) as GroupedCredits
}

// One song's credits, grouped (for the Analyze view).
export async function creditsForIsrc(isrc: string): Promise<GroupedCredits | null> {
  const c = await getTrackCredits(isrc)
  return c?.found ? group([c]) : null
}
