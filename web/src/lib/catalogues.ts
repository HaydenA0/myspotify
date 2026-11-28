import { useSyncExternalStore } from 'react'
import { SpotifyApiError, spotifyWrite } from '../auth'
import { catalogueAlbumId, isCatalogueDescription } from './catalogueTag'
import { addToPlaylist, applyPlaylistOps, getAlbum, getAllMyPlaylists, getMe, getPlaylistTracks, type Artist, type Track } from '../spotify'

// Catalogues: your own version of an album. Each is kept as a private Spotify
// playlist named after the album and tagged "#catalogue:<album id>" in its
// description (so it plays like any playlist, here and on your phone), but
// the app never treats it as a playlist: it looks like the album (its cover,
// name and artists), and songs added from elsewhere blend in.

export type Catalogue = {
  playlistId: string
  albumId: string
  name: string
  cover?: string // large
  coverSmall?: string
  artists: Artist[]
  released?: string // the album's release date, for ordering
}


const KEY = 'catalogues'
const listeners = new Set<() => void>()

function read(): Catalogue[] {
  try {
    return JSON.parse(localStorage.getItem(KEY) ?? '[]')
  } catch {
    return []
  }
}

let catalogues = read()

function write(next: Catalogue[]) {
  catalogues = next
  try {
    localStorage.setItem(KEY, JSON.stringify(next))
  } catch {
    // storage blocked: kept for this visit
  }
  listeners.forEach((l) => l())
}

export function useCatalogues() {
  return useSyncExternalStore(
    (l) => (listeners.add(l), () => listeners.delete(l)),
    () => catalogues,
  )
}

export const catalogueOfAlbum = (albumId: string | null | undefined) => catalogues.find((c) => c.albumId === albumId) ?? null
export const catalogueOfPlaylist = (playlistId: string | null | undefined) => catalogues.find((c) => c.playlistId === playlistId) ?? null
// spotify:playlist:… of a catalogue → its catalogue
export const catalogueOfContext = (context: string | null | undefined) =>
  context?.startsWith('spotify:playlist:') ? catalogueOfPlaylist(context.split(':')[2]) : null

// Where a playlist/album context opens in the app.
export function contextPath(context: string | null | undefined) {
  const [, kind, id] = context?.split(':') ?? []
  if (!id) return null
  if (kind === 'playlist' && catalogueOfPlaylist(id)) return `/catalogue/${id}`
  return kind === 'playlist' || kind === 'album' || kind === 'artist' ? `/${kind}/${id}` : null
}

// Reads the catalogues from your playlists (each one's album from cache).
export async function loadCatalogues() {
  const me = await getMe()
  const playlists = (await getAllMyPlaylists(me.id)).filter((p) => isCatalogueDescription(p.description))
  const found = await Promise.all(
    playlists.map(async (p): Promise<Catalogue | null> => {
      const albumId = catalogueAlbumId(p.description)!
      const album = await getAlbum(albumId).catch(() => null)
      if (!album) return null
      return {
        playlistId: p.id,
        albumId,
        name: album.name,
        cover: album.images[0]?.url,
        coverSmall: album.images.at(-1)?.url,
        artists: album.artists.map((a) => ({ id: a.id, name: a.name })),
        released: album.release_date,
      }
    }),
  )
  write(found.filter((c): c is Catalogue => !!c))
}

const playlistsChanged = (path: string) => path.startsWith('/me/playlists') || path.startsWith('/users/')

// Makes a catalogue for an album, filled with all its songs (in album
// order); you then take out the ones you don't want.
export async function createCatalogue(albumId: string, albumTracks: Track[]) {
  const [me, album] = await Promise.all([getMe(), getAlbum(albumId)])
  const body = { name: album.name, public: false, description: `#catalogue:${albumId} · made in myspotify` }
  let created: { id: string }
  try {
    created = await spotifyWrite<{ id: string }>('POST', '/me/playlists', body, playlistsChanged) // 2026 name
  } catch (e) {
    if (!(e instanceof SpotifyApiError && [403, 404, 405].includes(e.status))) throw e
    created = await spotifyWrite<{ id: string }>('POST', `/users/${me.id}/playlists`, body, playlistsChanged)
  }
  const catalogue: Catalogue = {
    playlistId: created.id,
    albumId,
    name: album.name,
    cover: album.images[0]?.url,
    coverSmall: album.images.at(-1)?.url,
    artists: album.artists.map((a) => ({ id: a.id, name: a.name })),
    released: album.release_date,
  }
  await addToPlaylist(created.id, albumTracks)
  write([...catalogues.filter((c) => c.albumId !== albumId), catalogue]) // once it has its songs
  return catalogue
}

// Deletes a catalogue (Spotify keeps deleted playlists restorable for a while
// on its website, under Account → Recover playlists).
export async function deleteCatalogue(catalogue: Catalogue) {
  try {
    await spotifyWrite('DELETE', `/playlists/${catalogue.playlistId}/followers`, undefined, playlistsChanged)
  } catch (e) {
    if (!(e instanceof SpotifyApiError && [403, 404, 410].includes(e.status))) throw e
    await spotifyWrite('DELETE', `/me/library?uris=spotify:playlist:${catalogue.playlistId}`, undefined, playlistsChanged)
  }
  write(catalogues.filter((c) => c.playlistId !== catalogue.playlistId))
}

// Adds some of the album's songs, each where it belongs among the album's
// songs already there (album order); songs from elsewhere keep their places.
// Songs that land next to each other go in one request.
export async function addAlbumSongs(catalogue: Catalogue, tracks: Track[], albumTracks: Track[]) {
  const order = (uri: string) => albumTracks.findIndex((a) => a.uri === uri)
  const list = (await getPlaylistTracks(catalogue.playlistId)).map((t) => t.uri)
  const have = new Set(list)
  const adding = tracks.filter((t) => !have.has(t.uri)).sort((a, b) => order(a.uri) - order(b.uri))
  const ops: { kind: 'add'; uris: string[]; position: number }[] = []
  for (const track of adding) {
    const mine = order(track.uri)
    let position = list.findIndex((uri) => order(uri) > mine)
    if (position === -1) position = list.reduce((last, uri, i) => (order(uri) !== -1 && order(uri) < mine ? i : last), -1) + 1
    const run = ops.at(-1)
    if (run && run.position + run.uris.length === position) run.uris.push(track.uri)
    else ops.push({ kind: 'add', uris: [track.uri], position })
    list.splice(position, 0, track.uri)
  }
  if (ops.length) await applyPlaylistOps(catalogue.playlistId, ops)
  return adding.length
}

export async function removeSongs(catalogue: Catalogue, uris: string[]) {
  if (uris.length) await applyPlaylistOps(catalogue.playlistId, [{ kind: 'remove', uris }])
}
