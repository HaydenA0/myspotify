import { useSyncExternalStore } from 'react'
import { SpotifyApiError, spotifyWrite } from '../auth'
import { isRunDescription, RUN_TAG } from './catalogueTag'
import { catalogueOfPlaylist, type Catalogue } from './catalogues'
import { contextPath } from './catalogues'
import { currentPosition, playInContext, type NowPlaying, type PlayingTrack } from './player'
import { toast } from './toast'
import { getAllMyPlaylists, getMe, getPlaylistTracks, replacePlaylistSongs, type Track } from '../spotify'

// The run: catalogues lined up (Ctrl+click on the catalogues page) to play
// one after another. Their songs are kept, in order, in one hidden private
// playlist, so Spotify plays it as a single thing: crossfades between
// albums, no gaps, and it carries on with the window closed. Each song is
// shown as part of its catalogue. Playing something else keeps your place;
// "Back to your catalogues" picks it up again. Like every playlist here, it
// starts over after the last song.

type Segment = { catalogue: string; start: number; uris: string[] } // catalogue = its playlist id
type RunState = {
  order: string[] // catalogue playlist ids
  playlistId: string | null // the hidden run playlist
  segments: Segment[] // as written to the run playlist
  dirty: boolean // order or a catalogue changed since it was written
  resume: { uri: string; name?: string; index: number; position: number } | null // where you left it
}

const KEY = 'run'
const listeners = new Set<() => void>()
const empty: RunState = { order: [], playlistId: null, segments: [], dirty: false, resume: null }

function read(): RunState {
  try {
    return { ...empty, ...JSON.parse(localStorage.getItem(KEY) ?? '{}') }
  } catch {
    return empty
  }
}

let run = read()

function write(next: Partial<RunState>) {
  run = { ...run, ...next }
  try {
    localStorage.setItem(KEY, JSON.stringify(run))
  } catch {
    // storage blocked: kept for this visit
  }
  listeners.forEach((l) => l())
}

export function useRun() {
  return useSyncExternalStore(
    (l) => (listeners.add(l), () => listeners.delete(l)),
    () => run,
  )
}

export const runContext = () => (run.playlistId ? `spotify:playlist:${run.playlistId}` : null)
export const isRunContext = (context: string | null | undefined) => !!context && context === runContext()
export const inRun = (cataloguePlaylistId: string) => run.order.includes(cataloguePlaylistId)

// The catalogue a song of the run belongs to (the run playlist is never shown as itself).
export function runCatalogueOf(uri: string | undefined): Catalogue | null {
  const segment = run.segments.find((s) => uri && s.uris.includes(uri))
  return segment ? catalogueOfPlaylist(segment.catalogue) : null
}

// Ctrl+click: in or out of the line-up (numbered in click order).
export function toggleInRun(cataloguePlaylistId: string) {
  const order = inRun(cataloguePlaylistId) ? run.order.filter((id) => id !== cataloguePlaylistId) : [...run.order, cataloguePlaylistId]
  write({ order, dirty: true, ...(order.length === 0 && { resume: null }) })
}

export function clearRun() {
  write({ order: [], dirty: true, resume: null })
}

// A catalogue in the run was edited: rewrite the run before it next plays.
export function catalogueEdited(cataloguePlaylistId: string) {
  if (inRun(cataloguePlaylistId)) write({ dirty: true })
}

const playlistsChanged = (path: string) => path.startsWith('/me/playlists') || path.startsWith('/users/')

async function runPlaylist() {
  if (run.playlistId) return run.playlistId
  const me = await getMe()
  const existing = (await getAllMyPlaylists(me.id)).find((p) => isRunDescription(p.description))
  if (existing) {
    write({ playlistId: existing.id })
    return existing.id
  }
  const body = { name: 'myspotify · run', public: false, description: `${RUN_TAG} · your catalogues in a row, made in myspotify` }
  let created: { id: string }
  try {
    created = await spotifyWrite<{ id: string }>('POST', '/me/playlists', body, playlistsChanged)
  } catch (e) {
    if (!(e instanceof SpotifyApiError && [403, 404, 405].includes(e.status))) throw e
    created = await spotifyWrite<{ id: string }>('POST', `/users/${me.id}/playlists`, body, playlistsChanged)
  }
  write({ playlistId: created.id })
  return created.id
}

// Writes the line-up's songs to the run playlist, if anything changed.
async function syncRun() {
  const playlistId = await runPlaylist()
  if (!run.dirty && run.segments.length) return playlistId
  const lists = await Promise.all(run.order.map((id) => getPlaylistTracks(id).catch((): Track[] => [])))
  let start = 0
  const segments = run.order.map((catalogue, i) => {
    const uris = lists[i].map((t) => t.uri)
    const segment = { catalogue, start, uris }
    start += uris.length
    return segment
  })
  await replacePlaylistSongs(playlistId, segments.flatMap((s) => s.uris))
  write({ segments, dirty: false })
  return playlistId
}

// Plays the run from a catalogue's song (index within that catalogue).
export async function playRunAt(cataloguePlaylistId: string, index: number, track?: PlayingTrack, startMs = 0) {
  try {
    const playlistId = await syncRun()
    const segment = run.segments.find((s) => s.catalogue === cataloguePlaylistId)
    if (!segment) return
    await playInContext(`spotify:playlist:${playlistId}`, segment.start + index, track, startMs)
  } catch (e) {
    console.error(e)
    toast('Couldn’t start your catalogues')
  }
}

// From the start (the catalogues page's ▶).
export function playRunFromStart() {
  if (run.order[0]) return playRunAt(run.order[0], 0)
}

// Back where you left the run.
export async function resumeRun() {
  const at = run.resume
  if (!at) return playRunFromStart()
  if (run.dirty) await syncRun().catch((e) => console.error(e))
  // The song's place now (the run may have been rewritten since).
  const segment = run.segments.find((s) => s.uris.includes(at.uri))
  if (!segment) return playRunFromStart()
  await playRunAt(segment.catalogue, segment.uris.indexOf(at.uri), undefined, at.position)
}

// Forget where the run was left (right-click on the resume button).
export function forgetResume() {
  write({ resume: null })
}

// While the run plays, remember the place (song and position).
export function noteRunPosition(now: NowPlaying) {
  if (!isRunContext(now.context) || !now.track) return
  const segment = run.segments.find((s) => s.uris.includes(now.track!.uri))
  if (!segment) return
  write({
    resume: { uri: now.track.uri, name: now.track.name, index: segment.start + segment.uris.indexOf(now.track.uri), position: currentPosition(now) },
  })
}

// Where the run was left, for the resume button: the song and its catalogue.
export function resumePlace() {
  const at = run.resume
  if (!at) return null
  const segment = run.segments.find((s) => s.uris.includes(at.uri))
  const catalogue = segment && catalogueOfPlaylist(segment.catalogue)
  if (!segment || !catalogue) return null
  return { song: at.name ?? '', catalogue: catalogue.name }
}

// What's playing, as the app shows it: a song of the run is in its
// catalogue (path and name), anything else is its playlist/album/artist.
export function playingPath(context: string | null | undefined, uri: string | undefined) {
  if (isRunContext(context)) {
    const catalogue = runCatalogueOf(uri)
    return catalogue ? `/catalogue/${catalogue.playlistId}` : '/catalogues'
  }
  return contextPath(context)
}
export const runPlayingName = (context: string | null | undefined, uri: string | undefined) =>
  isRunContext(context) ? (runCatalogueOf(uri)?.name ?? 'Your catalogues') : null
