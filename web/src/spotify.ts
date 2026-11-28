import { invalidate, SpotifyApiError, spotifyApi, spotifyCommand, spotifyLive, spotifyWrite } from './auth'
import { isCatalogueDescription, isRunDescription } from './lib/catalogueTag'
import type { SyncOp } from './lib/playlistSync'

export type Image = { url: string; width: number | null; height: number | null }

export type User = {
  id: string
  display_name: string
  email: string
  product: string
  images: Image[]
}

export type Playlist = {
  id: string
  name: string
  description: string
  images: Image[] | null
  owner: { id: string; display_name: string }
  snapshot_id: string // changes whenever the playlist is edited
}

export type Artist = { id: string | null; name: string }

export type Track = {
  id: string | null // null for local files
  uri: string // spotify:track:… (or spotify:local:… for local files)
  name: string
  type: 'track' | 'episode'
  album: { id: string | null; name: string; images?: Image[] } // id is null for local files; images only on full tracks
  artists: Artist[]
  duration_ms?: number
  external_ids?: { isrc?: string } // only on full track objects (playlists, not album lists)
}

export type Album = {
  id: string
  name: string
  images: Image[]
  artists: Artist[]
  external_ids?: { upc?: string }
  label?: string
  copyrights?: { text: string; type: 'C' | 'P' }[]
  release_date?: string // "2020-03-20", or just "2020"
}

// Spotify's 2026 API update renamed a playlist entry's `track` to `item`.
type PlaylistEntry = { item?: Track | null; track?: Track | null }

type Page<T> = { items: T[]; next: string | null }

export function getMe() {
  return spotifyApi<User>('/me')
}

async function getAllPages<T>(path: string): Promise<T[]> {
  const results: T[] = []
  let next: string | null = path
  while (next) {
    const page: Page<T> = await spotifyApi<Page<T>>(next.replace('https://api.spotify.com/v1', ''))
    results.push(...page.items)
    next = page.next
  }
  return results
}

// Only playlists the user created: drops followed playlists and Spotify-made
// ones (Blends, Daylist, mixes). Liked Songs and Your Episodes aren't playlists
// in the API, so they never appear here.
// Catalogues (lib/catalogues) are left out, the app shows them as albums;
// so is the run's playlist (lib/run), which is never shown as itself.
export async function getMyPlaylists(userId: string) {
  return (await getAllMyPlaylists(userId)).filter((p) => !isCatalogueDescription(p.description) && !isRunDescription(p.description))
}

export async function getAllMyPlaylists(userId: string) {
  const playlists = await getAllPages<Playlist | null>('/me/playlists?limit=50')
  return playlists.filter((p): p is Playlist => p?.owner?.id === userId)
}

export function getPlaylist(playlistId: string) {
  return spotifyApi<Playlist>(`/playlists/${playlistId}?fields=id,name,description,images,owner(id,display_name),snapshot_id`)
}

// The playlist version our saved songs belong to, per playlist.
const SNAPSHOTS_KEY = 'playlist_snapshots'
function savedSnapshots(): Record<string, string> {
  try {
    return JSON.parse(localStorage.getItem(SNAPSHOTS_KEY) ?? '{}')
  } catch {
    return {}
  }
}

function saveSnapshot(playlistId: string, snapshot: string) {
  localStorage.setItem(SNAPSHOTS_KEY, JSON.stringify({ ...savedSnapshots(), [playlistId]: snapshot }))
}

// If the playlist changed since its songs were saved, drop them so they're
// fetched fresh. Saved songs are otherwise kept indefinitely.
export async function checkPlaylistVersion(playlist: Playlist) {
  if (savedSnapshots()[playlist.id] === playlist.snapshot_id) return
  await invalidate(isPlaylistSongs(playlist.id), { notify: false })
  saveSnapshot(playlist.id, playlist.snapshot_id)
}

// Only the playlist's details and the playlist list go stale; its songs don't.
export async function renamePlaylist(playlistId: string, name: string) {
  await spotifyWrite('PUT', `/playlists/${playlistId}`, { name }, (path) =>
    path.startsWith(`/playlists/${playlistId}?`) || path.startsWith('/me/playlists'),
  )
}

const isPlaylistSongs = (playlistId: string) => (path: string) =>
  path.startsWith(`/playlists/${playlistId}/items`) || path.startsWith(`/playlists/${playlistId}/tracks`)

// Spotify caps these requests at 100 songs.
const chunks = <T,>(list: T[], size = 100) =>
  Array.from({ length: Math.ceil(list.length / size) }, (_, n) => list.slice(n * size, n * size + size))

// One write to a playlist's songs, trying the 2026 endpoint name first.
// Records the version Spotify returns: our own edit is no reason to re-download.
async function writePlaylistSongs(
  playlistId: string,
  method: 'PUT' | 'POST' | 'DELETE',
  body: unknown,
  { notify = false } = {},
) {
  const write = (endpoint: string) =>
    spotifyWrite<{ snapshot_id?: string } | undefined>(
      method,
      `/playlists/${playlistId}/${endpoint}`,
      body,
      isPlaylistSongs(playlistId),
      { notify },
    )
  let response
  try {
    response = await write('items')
  } catch (e) {
    if (!(e instanceof SpotifyApiError && e.status === 404)) throw e
    response = await write('tracks')
  }
  if (response?.snapshot_id) saveSnapshot(playlistId, response.snapshot_id)
}

// Sends planned changes (see lib/playlistSync) to Spotify, in order. The page
// already shows the result, so cached songs are dropped without a reload.
export async function applyPlaylistOps(playlistId: string, ops: SyncOp[]) {
  const send = (method: 'PUT' | 'POST' | 'DELETE', body: unknown) => writePlaylistSongs(playlistId, method, body)

  for (const op of ops) {
    if (op.kind === 'move') {
      // Spotify inserts *before* a position counted before the removal.
      await send('PUT', { range_start: op.from, insert_before: op.to > op.from ? op.to + 1 : op.to })
    } else if (op.kind === 'remove') {
      for (const uris of chunks(op.uris)) {
        const items = uris.map((uri) => ({ uri }))
        await send('DELETE', { items, tracks: items }) // field was renamed in 2026; send both
      }
    } else {
      let position = op.position
      for (const uris of chunks(op.uris)) {
        await send('POST', { uris, position })
        position += uris.length
      }
    }
  }
}

// Replaces all of a playlist's songs (the first 100 in one write, the rest added after).
export async function replacePlaylistSongs(playlistId: string, uris: string[]) {
  const [first = [], ...rest] = chunks(uris.filter((uri) => uri.startsWith('spotify:track:')))
  await writePlaylistSongs(playlistId, 'PUT', { uris: first })
  for (const batch of rest) await writePlaylistSongs(playlistId, 'POST', { uris: batch })
}

// Appends songs to the bottom of a playlist. Local files can't be added
// through the API, so they're skipped; returns how many were added. An open
// page showing that playlist reloads.
export async function addToPlaylist(playlistId: string, tracks: { uri: string }[]) {
  const uris = tracks.map((t) => t.uri).filter((uri) => uri.startsWith('spotify:track:'))
  const batches = chunks(uris)
  for (const [n, batch] of batches.entries()) {
    await writePlaylistSongs(playlistId, 'POST', { uris: batch }, { notify: n === batches.length - 1 })
  }
  return uris.length
}

// A song's ISRC (the industry ID used to match it elsewhere). Album song
// lists leave it out, so then the full song is fetched (cached for a week).
export async function getTrackIsrc(track: Track): Promise<string | null> {
  if (track.external_ids?.isrc) return track.external_ids.isrc
  if (!track.id) return null // local file
  const full = await spotifyApi<Track>(`/tracks/${track.id}`)
  return full.external_ids?.isrc ?? null
}

// The Spotify song for an ISRC, else by title and artist. MusicBrainz ISRCs
// can belong to another edition than Spotify's, so it falls back to a field
// search, then a plain search, accepting only a result whose title and lead
// artist match. null means "not on Spotify"; errors (e.g. a rate limit) are
// thrown, not reported as missing.
export async function findOnSpotify(isrc: string | null, title: string, artist: string): Promise<Track | null> {
  type Result = { tracks: { items: (Track | null)[] } }
  const search = async (q: string, limit = 1) =>
    (await spotifyApi<Result>(`/search?q=${encodeURIComponent(q)}&type=track&limit=${limit}`)).tracks.items.filter(
      (t): t is Track => !!t,
    )
  if (isrc) {
    const [hit] = await search(`isrc:${isrc}`)
    if (hit) return hit
  }
  const simplify = (s: string) =>
    s
      .toLowerCase()
      .replace(/\s*[([].*?[)\]]/g, '') // "(Remastered)", "[Live]"
      .replace(/\s+-\s+.*$/, '') // " - 2011 Remaster"
      .replace(/[^\p{L}\p{N}]+/gu, '')
  const baseTitle = title.replace(/\s*[([].*?[)\]]/g, '').replace(/"/g, '').trim()
  const lead = artist.split(/\s+(?:&|feat\.?|ft\.|x|with|vs\.?)\s+|,\s*/i)[0].replace(/"/g, '').trim()
  // The lead artist, or the whole credit for names with "&" in them ("Years & Years").
  const artistNames = new Set([simplify(lead), simplify(artist)])
  const matches = (t: Track) => simplify(t.name) === simplify(baseTitle) && t.artists.some((a) => artistNames.has(simplify(a.name)))
  for (const q of [`track:"${baseTitle}" artist:"${lead}"`, `${baseTitle} ${lead}`]) {
    const hit = (await search(q, 5)).find(matches)
    if (hit) return hit
  }
  return null
}

export type SavedAlbum = AlbumSummary & { artists: Artist[] }

// Spotify moved library actions to generic /me/library?uris=… endpoints in
// 2026; the older per-type ones are tried first and kept as the fallback.
// Retired ones answer 403 for Development-mode apps (or 404/410).
const gone = (e: unknown) => e instanceof SpotifyApiError && [403, 404, 410].includes(e.status)

export async function isAlbumSaved(albumId: string): Promise<boolean> {
  try {
    return !!(await spotifyLive<boolean[]>(`/me/albums/contains?ids=${albumId}`))?.[0]
  } catch (e) {
    if (!gone(e)) throw e
    return !!(await spotifyLive<boolean[]>(`/me/library/contains?uris=spotify:album:${albumId}`))?.[0]
  }
}

// Saves or removes an album; the saved-albums list then reloads.
export async function setAlbumSaved(albumId: string, saved: boolean) {
  const method = saved ? 'PUT' : 'DELETE'
  try {
    await spotifyCommand(method, `/me/albums?ids=${albumId}`)
  } catch (e) {
    if (!gone(e)) throw e
    await spotifyCommand(method, `/me/library?uris=spotify:album:${albumId}`)
  }
  await invalidate((path) => path.startsWith('/me/albums'))
}

// The albums saved in your library, newest saved first.
export async function getSavedAlbums() {
  const items = await getAllPages<{ album: SavedAlbum | null }>('/me/albums?limit=50')
  return items.map((i) => i.album).filter((a): a is SavedAlbum => !!a)
}

// Re-read a playlist's songs from Spotify, e.g. after a failed move.
export function reloadPlaylistSongs(playlistId: string) {
  return invalidate(isPlaylistSongs(playlistId))
}

// Songs only: skips podcast episodes and entries Spotify returns as null
// (removed/unavailable tracks).
export async function getPlaylistTracks(playlistId: string) {
  let entries: PlaylistEntry[]
  try {
    entries = await getAllPages<PlaylistEntry>(`/playlists/${playlistId}/items?limit=50`)
  } catch (e) {
    // Spotify only lets Development-mode apps list the songs of playlists you
    // own or collaborate on.
    if (e instanceof SpotifyApiError && e.status === 403) {
      throw new Error(
        "Spotify doesn't let this app list the songs of other people's playlists. Open it in Spotify and add its songs to a playlist of yours, or ask the owner to make you a collaborator.",
      )
    }
    // Fall back to the pre-2026 endpoint name.
    if (!(e instanceof SpotifyApiError && e.status === 404)) throw e
    entries = await getAllPages<PlaylistEntry>(`/playlists/${playlistId}/tracks?limit=50`)
  }
  return entries
    .map((e) => e.item ?? e.track)
    .filter((t): t is Track => t?.type === 'track')
}

export function getAlbum(albumId: string) {
  return spotifyApi<Album>(`/albums/${albumId}`)
}

// Album track objects are "simplified" and lack `album`, so attach it.
export async function getAlbumTracks(album: Album): Promise<Track[]> {
  const tracks = await getAllPages<Omit<Track, 'album'>>(`/albums/${album.id}/tracks?limit=50`)
  return tracks.map((t) => ({ ...t, album: { id: album.id, name: album.name } }))
}

export type ArtistDetails = {
  id: string
  name: string
  images: Image[]
}

export type AlbumSummary = {
  id: string
  name: string
  images: Image[]
  release_date: string // "2021", "2021-03" or "2021-03-05"
  release_date_precision: 'year' | 'month' | 'day'
  album_type: 'album' | 'single' | 'compilation'
  total_tracks: number
}

export type ReleaseKind = 'album' | 'ep'

export function getArtist(artistId: string) {
  return spotifyApi<ArtistDetails>(`/artists/${artistId}`)
}

// The API has no "EP" type: EPs come back as singles. Spotify's own rule
// labels a single-type release with 4-6 tracks an EP (1-3 is a single).
function releaseKind(a: AlbumSummary): ReleaseKind | null {
  if (a.album_type === 'album') return 'album'
  if (a.album_type === 'single' && a.total_tracks >= 4) return 'ep'
  return null // singles; not shown for now
}

// Spotify keeps refusing the artist-albums endpoint (429) for this
// Development-mode app, so when it does, the discography comes from album
// search instead: albums matching the artist's name, kept only if credited to
// this exact artist ID (so namesakes drop out).
async function getArtistAlbumGroup(artistId: string, group: 'album' | 'single') {
  try {
    return await getAllPages<AlbumSummary>(`/artists/${artistId}/albums?include_groups=${group}&limit=10`)
  } catch (e) {
    if (!(e instanceof SpotifyApiError && e.status === 429)) throw e
    console.info(`[spotify] artist albums refused; using search for ${artistId}`)
    return searchArtistAlbums(artistId, group)
  }
}

type SearchAlbum = AlbumSummary & { artists: Artist[] }

async function searchArtistAlbums(artistId: string, group: 'album' | 'single') {
  const { name } = await getArtist(artistId) // usually cached
  const query = encodeURIComponent(`artist:"${name.replace(/"/g, '')}"`)
  const found = new Map<string, AlbumSummary>()
  // Up to 5 pages of 10 (the most relevant 50 releases).
  for (let offset = 0; offset < 50; offset += 10) {
    const page = await spotifyApi<{ albums: Page<SearchAlbum | null> }>(
      `/search?q=${query}&type=album&limit=10&offset=${offset}`,
    )
    for (const album of page.albums.items) {
      if (album && album.album_type === group && album.artists.some((a) => a.id === artistId)) {
        found.set(album.id, album)
      }
    }
    if (!page.albums.next) break
  }
  return [...found.values()]
}

// An artist's albums or EPs, newest first. Fetched separately so the singles
// (needed to find EPs, often the bulk of a discography) load only on demand.
export async function getArtistReleases(artistId: string, kind: ReleaseKind) {
  const releases = await getArtistAlbumGroup(artistId, kind === 'album' ? 'album' : 'single')
  return releases
    .filter((r) => releaseKind(r) === kind)
    .sort((a, b) => b.release_date.localeCompare(a.release_date))
}

export type ArtistImages = { backgrounds: string[]; banner: string | null }

const NO_IMAGES: ArtistImages = { backgrounds: [], banner: null }
const artistImageRequests = new Map<string, Promise<ArtistImages>>()

// Wide artist photos from our backend (MusicBrainz + TheAudioDB), which
// Spotify's API doesn't offer. Never throws: no images is a normal outcome.
// Requests are shared per artist, so a hover prefetch and the page reuse one.
export function getArtistImages(artist: { id: string; name: string }): Promise<ArtistImages> {
  let request = artistImageRequests.get(artist.id)
  if (!request) {
    request = fetch(`/api/artist/${artist.id}/images?name=${encodeURIComponent(artist.name)}`)
      .then((res) => (res.ok ? res.json() : Promise.reject(new Error(`status ${res.status}`))))
      .then((images: ArtistImages) => {
        // Warm the browser cache so the banner appears instantly on arrival.
        if (images.backgrounds[0]) new Image().src = images.backgrounds[0]
        return images
      })
      .catch(() => {
        artistImageRequests.delete(artist.id) // allow a retry on the next visit
        return NO_IMAGES
      })
    artistImageRequests.set(artist.id, request)
  }
  return request
}

export type ArtistGroups = {
  main: Artist[] // the 1-3 artists the collection is mostly about (may be empty)
  featured: Artist[] // everyone else worth listing individually
  rest: Artist[] // long tail, small enough to cram into one line
}

const MAIN_SHARE = 0.75
const REST_SHARE = 0.2

// Splits a playlist's or album's artists into main / featured / rest by how many of its
// songs they appear on. Shares are of songs, not credits, so a collab between
// two main artists isn't counted twice.
export function groupArtists(tracks: Track[]): ArtistGroups {
  const songsByArtist = new Map<string, { artist: Artist; songs: Set<number> }>()
  tracks.forEach((t, i) => {
    for (const a of t.artists) {
      const key = a.id ?? a.name // local files have no artist id
      let entry = songsByArtist.get(key)
      if (!entry) songsByArtist.set(key, (entry = { artist: a, songs: new Set() }))
      entry.songs.add(i)
    }
  })

  const byFrequency = [...songsByArtist.values()].sort((a, b) => b.songs.size - a.songs.size)
  const total = tracks.length

  // Smallest top-k (k <= 3) covering at least MAIN_SHARE of the songs.
  let mainCount = 0
  const covered = new Set<number>()
  for (let k = 1; k <= Math.min(3, byFrequency.length); k++) {
    byFrequency[k - 1].songs.forEach((i) => covered.add(i))
    if (covered.size / total >= MAIN_SHARE) {
      mainCount = k
      break
    }
  }
  const others = byFrequency.slice(mainCount)

  // From the least frequent upwards, gather artists while together they
  // still cover under REST_SHARE of the songs.
  let restCount = 0
  const restCovered = new Set<number>()
  for (let i = others.length - 1; i >= 0; i--) {
    const next = new Set(restCovered)
    others[i].songs.forEach((s) => next.add(s))
    if (next.size / total >= REST_SHARE) break
    next.forEach((s) => restCovered.add(s))
    restCount++
  }

  const artist = (e: { artist: Artist }) => e.artist
  return {
    main: byFrequency.slice(0, mainCount).map(artist),
    featured: others.slice(0, others.length - restCount).map(artist),
    rest: others.slice(others.length - restCount).map(artist),
  }
}

type SearchTrack = Track & { album: { id: string; name: string; images: Image[] } }
type SearchArtist = ArtistDetails
type SearchAlbumResult = AlbumSummary & { artists: Artist[] }

export type SearchResults = {
  tracks: SearchTrack[]
  artists: SearchArtist[]
  albums: SearchAlbumResult[]
  playlists: Playlist[]
}

// One request for every kind of result. Spotify can return null entries
// (e.g. removed playlists), which are dropped.
export async function searchSpotify(query: string): Promise<SearchResults> {
  type R = {
    tracks?: Page<SearchTrack | null>
    artists?: Page<SearchArtist | null>
    albums?: Page<SearchAlbumResult | null>
    playlists?: Page<Playlist | null>
  }
  const r = await spotifyApi<R>(`/search?q=${encodeURIComponent(query)}&type=track,artist,album,playlist&limit=6`)
  const items = <T,>(page?: Page<T | null>) => (page?.items ?? []).filter((x): x is T => x !== null)
  return { tracks: items(r.tracks), artists: items(r.artists), albums: items(r.albums), playlists: items(r.playlists) }
}
