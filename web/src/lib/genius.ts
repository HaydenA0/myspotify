import { displayTitle } from './title'

// What Genius says about songs and albums, through our server (which needs
// a GENIUS_TOKEN in .env). Each is asked once per session here, and once
// ever on the server.

export type Annotation = { fragment: string; body: string }
export type GeniusAbout =
  | { status: 'found'; title?: string; url?: string; about?: string; annotations: Annotation[] }
  | { status: 'none' } // Genius doesn't have it
  | { status: 'no-token' }
  | { status: 'failed' }

type Raw = { found: boolean; title: string | null; url: string | null; about: string | null; annotations: Annotation[] }

const cache = new Map<string, Promise<GeniusAbout>>()

function ask(url: string): Promise<GeniusAbout> {
  let request = cache.get(url)
  if (!request) {
    request = fetch(url)
      .then(async (res): Promise<GeniusAbout> => {
        if (res.status === 503) {
          cache.delete(url) // a token may be added meanwhile
          return { status: 'no-token' }
        }
        if (!res.ok) throw new Error(`status ${res.status}`)
        const raw: Raw = await res.json()
        if (!raw.found) return { status: 'none' }
        return { status: 'found', title: raw.title ?? undefined, url: raw.url ?? undefined, about: raw.about ?? undefined, annotations: raw.annotations }
      })
      .catch((): GeniusAbout => {
        cache.delete(url) // try again next time
        return { status: 'failed' }
      })
    cache.set(url, request)
  }
  return request
}

export function songAbout(track: { name: string; artists: { name: string }[] }): Promise<GeniusAbout> {
  const params = new URLSearchParams({ title: displayTitle(track.name).title, artist: track.artists[0]?.name ?? '' })
  return ask(`/api/genius/song?${params}`)
}

export function albumAbout(album: { name: string; artist: string; track: string }): Promise<GeniusAbout> {
  const params = new URLSearchParams({ name: album.name, artist: album.artist, track: displayTitle(album.track).title })
  return ask(`/api/genius/album?${params}`)
}

// Letters, digits and single spaces, for comparing lyrics written slightly
// differently (curly quotes, commas, "(21)" ad-libs...).
const simple = (s: string) =>
  s
    .toLowerCase()
    .replace(/\([^)]*\)/g, ' ')
    .replace(/[^\p{L}\p{N}]+/gu, ' ')
    .trim()

// The note for each lyric line, or null. A note's lyric may span several
// lines; each of them gets the same note (the same object, to group them by).
// Close enough counts: the same words, or one containing the other (when
// that's long enough not to be a coincidence).
export function notesForLines(lines: string[], annotations: Annotation[]): (Annotation | null)[] {
  const parts = annotations.flatMap((a) =>
    a.fragment
      .split('\n')
      .map(simple)
      .filter((p) => p.length > 0)
      .map((p) => ({ part: p, note: a })),
  )
  return lines.map((line) => {
    const l = simple(line)
    if (!l) return null
    const hit =
      parts.find((p) => p.part === l) ??
      parts.find((p) => Math.min(p.part.length, l.length) >= 12 && (p.part.includes(l) || l.includes(p.part)))
    return hit?.note ?? null
  })
}

// What to say when there's nothing to show.
export function geniusMessage(about: GeniusAbout | null, what: 'song' | 'album'): string | null {
  if (!about) return '…'
  switch (about.status) {
    case 'no-token':
      return 'Genius needs a token: add GENIUS_TOKEN to .env.'
    case 'failed':
      return "Couldn't reach Genius."
    case 'none':
      return `Genius doesn't have this ${what}.`
    case 'found':
      return about.about ? null : `Genius has nothing written about this ${what} yet.`
  }
}
