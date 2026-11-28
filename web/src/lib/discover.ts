// Song analysis and suggestions from our backend (MusicBrainz + ListenBrainz).

export type Analysis = {
  found: boolean
  recording: string | null
  title: string
  genres: string[]
  genres_from_artist?: boolean // the song had too few; these are its artist's
  artists: { id: string; name: string }[]
  producers: { id: string; name: string }[]
}

export type SuggestionGroup = {
  reason: string
  // `shared`: tags it has in common with the analyzed song, most telling first.
  songs: { title: string; artist: string; isrc: string | null; shared: string[]; year: number | null }[]
}

// Where suggestions come from, in display order; loaded separately so quick
// ones show first. All are ranked by how well their style fits the song.
export const SOURCES = ['sound', 'listeners', 'artists', 'producers'] as const
export type Source = (typeof SOURCES)[number]

async function getJson<T>(url: string): Promise<T> {
  const res = await fetch(url)
  if (!res.ok) throw new Error(`status ${res.status}`)
  return res.json()
}

export const getAnalysis = (isrc: string) => getJson<Analysis>(`/api/analyze/${isrc}`)
export const getSuggestions = (isrc: string, source: Source) =>
  getJson<SuggestionGroup[]>(`/api/similar/${isrc}?source=${source}`)
