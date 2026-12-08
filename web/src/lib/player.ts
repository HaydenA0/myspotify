import { useSyncExternalStore } from 'react'
import { describeError, getAccessToken, SpotifyApiError, spotifyCommand, spotifyLive } from '../auth'
import { catalogueOfContext } from './catalogues'
import { getSettings } from './settings'
import { isRunContext, runCatalogueOf } from './run'
import { coverColor } from './color'
import { toast } from './toast'
import { getAlbum, getAlbumTracks, getPlaylistTracks } from '../spotify'

// What's playing on your account, wherever it plays. This tab is a Spotify
// Connect device ("myspotify") through the Web Playback SDK; when it plays
// here the SDK pushes every change, and when another device plays we poll
// Spotify for its state. Only one device plays per account at a time.

export type Repeat = 'off' | 'context' | 'track'

export type PlayingTrack = {
  uri: string
  name: string
  artists: { id: string | null; name: string }[]
  // small image for the bar, large for the full player; catalogue: shown as
  // that catalogue's album while it plays from it (see blend)
  album: { id: string | null; name: string; image?: string; imageLarge?: string; catalogue?: string }
  duration: number // ms; 0 when not known yet
}

export type NowPlaying = {
  track: PlayingTrack | null
  position: number // ms, as of `at`
  at: number // Date.now() when `position` was measured
  paused: boolean
  repeat: Repeat
  device: { name: string; here: boolean } | null // null: nothing active anywhere
  context: string | null // the playlist/album it's playing from (spotify:…), to resume in it
}

// The last song is remembered across reloads: a reload replaces this tab's
// Spotify device, and Spotify then reports nothing playing.
const SAVED_KEY = 'last_playing'

function loadSaved(): NowPlaying {
  const empty: NowPlaying = { track: null, position: 0, at: Date.now(), paused: true, repeat: 'context', device: null, context: null }
  try {
    const saved = JSON.parse(localStorage.getItem(SAVED_KEY) ?? 'null')
    return saved ? { ...empty, ...saved, at: Date.now(), paused: true, device: null } : empty
  } catch {
    return empty
  }
}

function save() {
  if (!state.track) return
  const { track, repeat, context } = state
  try {
    localStorage.setItem(SAVED_KEY, JSON.stringify({ track, repeat, context, position: currentPosition() }))
  } catch {
    // storage blocked: nothing to remember
  }
}

let state: NowPlaying = loadSaved()
const listeners = new Set<() => void>()

let saveTimer = 0
// Songs playing from a catalogue blend into it: its album's cover and name,
// whichever album they really come from.
function blend(s: NowPlaying): NowPlaying {
  // The run plays several catalogues: each song in its own.
  const c = isRunContext(s.context) ? runCatalogueOf(s.track?.uri) : catalogueOfContext(s.context)
  if (!c || !s.track || s.track.album.catalogue === c.playlistId) return s
  const album = { id: c.albumId, name: c.name, image: c.coverSmall, imageLarge: c.cover, catalogue: c.playlistId }
  return { ...s, track: { ...s.track, album } }
}

// How long the picture (cover, colors, lyrics) takes to change to a new song:
// as long as the Song change setting when one song fades into the next, quick
// when you skipped or picked it (no crossfade then). Read by the views as the
// CSS variable --song-transition.
let pickedAt = 0
const markPicked = () => (pickedAt = Date.now())
function timeSongChange(from: PlayingTrack | null, to: PlayingTrack | null) {
  if (!from || !to || from.uri === to.uri) return
  const ms = Date.now() - pickedAt < 5000 ? 500 : getSettings().songTransition * 1000
  document.documentElement.style.setProperty('--song-transition', `${ms}ms`)
}

function set(next: Partial<NowPlaying>) {
  const prev = state
  const before = state.track
  state = blend({ ...state, ...next })
  timeSongChange(before, state.track)
  followMain(prev)
  listeners.forEach((l) => l())
  keepRepeatOn()
  clearTimeout(saveTimer)
  saveTimer = window.setTimeout(save, 1000)
}

export function useNowPlaying() {
  return useSyncExternalStore(
    (l) => (listeners.add(l), () => listeners.delete(l)),
    () => state,
  )
}

// Where playback is now, counting time since the last report.
export const currentPosition = (s: NowPlaying = state) =>
  Math.min(s.position + (s.paused ? 0 : Date.now() - s.at), s.track?.duration ?? Infinity)

// --- This tab as a device -------------------------------------------------

let player: Spotify.Player | null = null
let deviceId: string | null = null
let started = false

const idFromUri = (uri: string) => uri.split(':')[2] ?? null

// Two players can live in this app: our server ("myspotify", librespot: plays
// through this computer's speakers with an audio cache, so songs start
// without waiting on the network) and this browser tab (the Web Playback SDK,
// the fallback). The server is preferred whenever it's on.
export const SERVER_DEVICE_NAME = 'myspotify'
const BROWSER_DEVICE_NAME = 'myspotify (browser)'
export const isServerDevice = (name: string | undefined) => name === SERVER_DEVICE_NAME

const fromSdk = (t: Spotify.SdkTrack): PlayingTrack => ({
  uri: t.uri,
  name: t.name,
  artists: t.artists.map((a) => ({ id: idFromUri(a.uri), name: a.name })),
  album: { id: idFromUri(t.album.uri), name: t.album.name, image: t.album.images.at(-1)?.url, imageLarge: t.album.images[0]?.url },
  duration: t.duration_ms,
})

// The songs around the current one, as the SDK reports them (only known
// while playing here), for instant skips.
let upcoming: PlayingTrack[] = []
let previousOnes: PlayingTrack[] = []

// After an optimistic switch, Spotify may still report the old song for a
// moment; those reports are ignored until the new one shows up (or a few
// seconds pass). `before` is what to go back to if the command fails.
let pending: { uri: string; until: number; before: NowPlaying } | null = null

function isStale(uri: string) {
  if (!pending) return false
  if (uri === pending.uri || Date.now() > pending.until) {
    pending = null
    return false
  }
  return true
}

// With `also` (e.g. the new context) in the same change, so the song is
// never seen with the queue that played before (see followMain).
function switchTo(track: PlayingTrack, also: Partial<NowPlaying> = {}) {
  markPicked()
  pending = { uri: track.uri, until: Date.now() + 4000, before: state }
  set({ track, position: 0, at: Date.now(), paused: false, ...also })
}

function undoSwitch() {
  if (!pending) return
  const { before } = pending
  pending = null
  set(before)
}

// Warm the browser cache with the next covers (and their colors), so the
// bar changes picture and color with no delay.
function preloadCovers(tracks: PlayingTrack[]) {
  for (const t of tracks.slice(0, 2)) {
    if (!t.album.image) continue
    new Image().src = t.album.image
    coverColor(t.album.image)
  }
}

export function startPlayer() {
  if (started) return
  started = true
  startLocalLink()
  window.onSpotifyWebPlaybackSDKReady = () => {
    player = new window.Spotify!.Player({
      name: BROWSER_DEVICE_NAME,
      getOAuthToken: (cb) => getAccessToken().then(cb),
      volume: 0.8,
    })
    player.addListener('ready', ({ device_id }) => {
      deviceId = device_id
      refresh()
    })
    player.addListener('not_ready', () => (deviceId = null))
    player.addListener('player_state_changed', (s) => {
      // null: this tab stopped being the active device.
      if (!s || !s.track_window.current_track) return refresh()
      const t = s.track_window.current_track
      upcoming = s.track_window.next_tracks.map(fromSdk)
      previousOnes = s.track_window.previous_tracks.map(fromSdk)
      preloadCovers(upcoming)
      if (isStale(t.uri)) return
      set({
        track: { ...fromSdk(t), duration: s.duration },
        context: s.context.uri,
        position: s.position,
        at: Date.now(),
        paused: s.paused,
        repeat: (['off', 'context', 'track'] as const)[s.repeat_mode],
        device: { name: 'this computer', here: true },
      })
    })
    const fail = (what: string) => ({ message }: { message: string }) => {
      console.error(`[player] ${what}: ${message}`)
      toast(`Player ${what}: ${message}`)
    }
    player.addListener('initialization_error', fail('could not start (is Widevine enabled?)'))
    player.addListener('authentication_error', fail('login problem'))
    player.addListener('account_error', fail('needs Spotify Premium'))
    player.addListener('playback_error', fail('playback error'))
    player.connect()
  }
  const script = document.createElement('script')
  script.src = 'https://sdk.scdn.co/spotify-player.js'
  document.head.appendChild(script)

  document.addEventListener('visibilitychange', () => !document.hidden && refresh())
  window.addEventListener('pagehide', save) // keep the exact position on reload
  watchForDefault()
  refresh() // show what's playing elsewhere right away, before the SDK is up
}

// --- Other devices: polling ------------------------------------------------

type RemoteState = {
  device: { id: string; name: string }
  item: {
    uri: string
    name: string
    duration_ms: number
    artists: { id: string; name: string }[]
    album: { id: string; name: string; images: { url: string }[] }
  } | null
  progress_ms: number | null
  is_playing: boolean
  repeat_state: Repeat
  context: { uri: string } | null
}

let pollTimer = 0

export async function refresh() {
  clearTimeout(pollTimer)
  let remote: RemoteState | undefined
  try {
    remote = await spotifyLive<RemoteState | undefined>('/me/player') // empty when nothing is active
  } catch (e) {
    console.error(e)
    return schedule(30_000)
  }
  if (localActive()) {
    // Soloist reports itself, instantly; the Web API is only a slow backup.
  } else if (!remote?.item) {
    set({ device: null, paused: true })
  } else {
    const here = remote.device.id === deviceId
    // While it plays here, the SDK's own events are more precise; keep those.
    if (!(here && state.device?.here) && !isStale(remote.item.uri)) {
      const t = remote.item
      set({
        track: {
          uri: t.uri,
          name: t.name,
          artists: t.artists.map((a) => ({ id: a.id, name: a.name })),
          album: { id: t.album.id, name: t.album.name, image: t.album.images.at(-1)?.url, imageLarge: t.album.images[0]?.url },
          duration: t.duration_ms,
        },
        position: remote.progress_ms ?? 0,
        at: Date.now(),
        paused: !remote.is_playing,
        repeat: remote.repeat_state,
        context: remote.context?.uri ?? null,
        device: { name: isServerDevice(remote.device.name) ? 'this computer' : remote.device.name, here },
      })
    }
  }
  // No polling while it plays here (the SDK reports) or the tab is hidden.
  if (state.device?.here) return
  // Our own server player is followed closely (it's the main player); other
  // devices more lazily.
  schedule(localActive() ? 30_000 : remote?.is_playing ? (isServerDevice(remote.device.name) ? 1_500 : 5_000) : 30_000)
}

function schedule(ms: number) {
  clearTimeout(pollTimer)
  if (!document.hidden) pollTimer = window.setTimeout(refresh, ms)
}

// --- Devices ("listener mode") ------------------------------------------------
// Music can play in this browser or on any other Spotify device (e.g. the
// desktop app, which plays gaplessly) while this app stays the interface.
// A default device, when it's on, is where the app starts music.

export type Device = { id: string; name: string; type: string; active: boolean; browser: boolean }

let devicesCache: { at: number; list: Device[] } | null = null

export async function getDevices(maxAgeMs = 15_000): Promise<Device[]> {
  if (devicesCache && Date.now() - devicesCache.at < maxAgeMs) return devicesCache.list
  type Raw = { id: string | null; name: string; type: string; is_active: boolean; is_restricted: boolean }
  const r = await spotifyLive<{ devices: Raw[] }>('/me/player/devices')
  const list = (r?.devices ?? [])
    .filter((d): d is Raw & { id: string } => !!d.id && !d.is_restricted)
    .map((d) => ({ id: d.id, name: d.name, type: d.type, active: d.is_active, browser: d.id === deviceId }))
  // Spotify can take a moment to list this tab; it's always an option.
  if (deviceId && !list.some((d) => d.browser)) list.unshift({ id: deviceId, name: BROWSER_DEVICE_NAME, type: 'Computer', active: false, browser: true })
  list.sort((a, b) => Number(b.browser) - Number(a.browser))
  devicesCache = { at: Date.now(), list }
  return list
}

// The default is kept by id and name: some devices get a new id on restart.
type DefaultDevice = { browser: true } | { browser: false; id: string; name: string }
const DEFAULT_KEY = 'default_device'

export function getDefaultDevice(): DefaultDevice | null {
  try {
    return JSON.parse(localStorage.getItem(DEFAULT_KEY) ?? 'null')
  } catch {
    return null
  }
}

export function setDefaultDevice(device: Device | null) {
  if (!device) localStorage.removeItem(DEFAULT_KEY)
  else localStorage.setItem(DEFAULT_KEY, JSON.stringify(device.browser ? { browser: true } : { browser: false, id: device.id, name: device.name }))
}

export function isDefault(device: Device, def = getDefaultDevice()) {
  if (!def) return false
  return def.browser ? device.browser : !device.browser && (device.id === def.id || device.name === def.name)
}

// The device last picked in the menu (for this visit): it wins while it's on.
let chosen: Device | null = null

// Where music started from the app plays: the picked device, else the
// default, else our server player, else this browser (each only if it's on).
// A phone that happens to be playing is never picked on its own.
async function resolveTarget(): Promise<{ id: string; name: string; here: boolean } | null> {
  const here = deviceId ? { id: deviceId, name: 'this browser', here: true } : null
  if (chosen?.browser) return here
  const def = getDefaultDevice()
  const wantsServer = !def?.browser && !chosen // this computer's player is the one to use
  // While this computer's player runs, it's waited for (up to ~25 s: if it
  // ignores "activate", the server restarts it) rather than starting a second
  // stream in the browser.
  const waitForServer = wantsServer && local.connected
  for (let attempt = 0; attempt < (waitForServer ? 16 : 1); attempt++) {
    if (attempt === 1) {
      // It's running but missing from Spotify's list (e.g. after the computer
      // slept): ask it directly to become the active player, which lists it.
      await localCommand({ command: 'activate' }).catch(() => {})
    }
    if (attempt === 2) toast('This computer’s player is reconnecting to Spotify…')
    if (attempt === 10) toast('Restarting this computer’s player…')
    if (attempt > 0) await new Promise((r) => setTimeout(r, 1500))
    try {
      const list = await getDevices(attempt ? 0 : undefined)
      const pick =
        list.find((d) => chosen && d.id === chosen.id) ??
        (def && !def.browser ? list.find((d) => isDefault(d, def)) : undefined) ??
        (def?.browser ? undefined : list.find((d) => isServerDevice(d.name)))
      if (pick && !pick.browser) return { id: pick.id, name: pick.name, here: false }
    } catch (e) {
      console.error(e)
    }
  }
  if (waitForServer) {
    toast('This computer’s player isn’t back on Spotify yet. Try again in a moment.')
    return null
  }
  return here
}

// Restarts this computer's player (Soloist, through our server) and waits
// until it's back on Spotify: its device then, else null (and says why).
let restarting: Promise<{ id: string; name: string; here: boolean } | null> | null = null
function restartSoloist() {
  restarting ??= (async () => {
    const res = await fetch('/api/soloist/restart', { method: 'POST' }).catch(() => null)
    if (!res?.ok) {
      toast('Couldn’t reach the app’s server to restart the player')
      return null
    }
    const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms))
    // It goes down, then comes back (our link to it follows on its own).
    await sleep(3000)
    for (let i = 0; i < 20 && !local.connected; i++) await sleep(1000)
    if (!local.connected) {
      toast('The player is still starting. Try playing in a moment.')
      return null
    }
    return resolveTarget() // waits for it to be on Spotify, and wakes it
  })().finally(() => (restarting = null))
  return restarting
}

// The "Restart player" button: for when it's stuck. If music was playing,
// it starts again at the same second.
export async function restartPlayer(): Promise<boolean> {
  const wasPlaying = !!state.track && !state.paused
  const position = currentPosition()
  const target = await restartSoloist()
  if (!target) return false
  if (wasPlaying) {
    set({ position, at: Date.now() })
    await run(() => startRemembered(target.id))
  }
  toast('Player restarted')
  return true
}

// Move playback to `device`, carrying on with the same song (or, with nothing
// playing, remember it as where the next song starts).
export async function playOn(device: Device) {
  if (device.browser) player?.activateElement()
  chosen = device
  if (!state.device) {
    toast(`Music will play on ${device.browser ? 'this browser' : device.name}`)
    return
  }
  set({ device: { name: device.browser ? 'this computer' : device.name, here: device.browser } })
  devicesCache = null
  await run(() => spotifyCommand('PUT', '/me/player', { device_ids: [device.id], play: !state.paused }))
}

// While music plays in this browser, hand it to the default device (or our
// server player) as soon as it comes on (checked every 30 seconds; other
// devices are left alone).
function watchForDefault() {
  setInterval(async () => {
    const def = getDefaultDevice()
    if (def?.browser || chosen?.browser || !state.device?.here || state.paused || document.hidden) return
    try {
      // The default device, else our server player.
      const list = await getDevices(0)
      const target = def ? list.find((d) => isDefault(d, def)) : list.find((d) => isServerDevice(d.name))
      if (target && !target.browser) {
        toast(`Moving playback to ${isServerDevice(target.name) ? 'this computer' : target.name}`)
        await playOn(target)
      }
    } catch (e) {
      console.error(e)
    }
  }, 30_000)
}

// --- Commands -----------------------------------------------------------------

// Spotify answers 403 ("not allowed right now") when the player can't do it
// at this moment: between songs, while one is starting, or when stopped.
const refusedNow = (e: unknown) => e instanceof SpotifyApiError && e.status === 403

async function run(action: () => Promise<unknown>) {
  try {
    await action().catch(async (e) => {
      if (!refusedNow(e)) throw e
      await new Promise((r) => setTimeout(r, 700)) // usually a moment later it's fine
      await action()
    })
  } catch (first) {
    let e = first
    // 502: Spotify couldn't reach this computer's player. It's still listed
    // but has lost Spotify (it happens after network trouble): restart it and
    // carry on with what's on screen (what was just asked for).
    if (e instanceof SpotifyApiError && e.status === 502 && local.connected && !state.device?.here) {
      console.error(e)
      toast('This computer’s player stopped answering Spotify. Restarting it…')
      const position = currentPosition()
      const target = await restartSoloist()
      if (!target) return undoSwitch()
      set({ position, at: Date.now() })
      try {
        await startRemembered(target.id)
        toast('Player restarted')
        return
      } catch (again) {
        e = again
      }
    }
    console.error(e)
    toast(refusedNow(e) ? 'Spotify won’t allow that right now (the player is between songs or stopped)' : describeError(e as Error))
    undoSwitch() // an optimistic switch that didn't happen
  }
  // The SDK reports changes here; elsewhere, look shortly after.
  if (!state.device?.here) setTimeout(refresh, 400)
}

const here = () => !!(player && state.device?.here)

// --- This computer's player, directly (Soloist's local API via our server) --
// While Soloist is the active player, what it reports is the truth (pushed
// the moment it changes), and play/pause, skip, seek and repeat go straight
// to it: in sync, and still working with no internet. See src/soloist_link.rs.

type SoloistEntity = { uri: string; decorations?: { identity?: { name?: string } } }
type SoloistState = {
  status: string // playing, paused, idle
  is_active?: boolean
  volume?: number // 0–100
  item?: SoloistEntity & {
    decorations?: {
      identity?: { name?: string }
      visual_identity?: { cover?: { url: string; size: string }[] }
      parent?: { entity?: SoloistEntity }
      creators?: { entity: SoloistEntity }[]
      playback?: { duration_ms?: number }
    }
  }
  context?: { uri?: string }
  position?: { position_ms: number; timestamp_ms: number; speed: number }
  options?: { repeat?: Repeat }
}

const local: { connected: boolean; state: SoloistState | null } = { connected: false, state: null }
// Soloist is up on this computer and is the active player…
const localActive = () => local.connected && local.state?.is_active === true
// …with a song loaded, so it can take commands for it.
const localReady = () => localActive() && !!local.state?.item
// No device to play on: resolveTarget already said why if it was waiting for this computer's player.
const noTarget = () => !local.connected && toast('The player is still starting…')
export const isLocalLinkUp = () => local.connected

const COVER_ORDER = ['small', 'default', 'large', 'xlarge']
function fromSoloist(item: NonNullable<SoloistState['item']>): PlayingTrack {
  const d = item.decorations ?? {}
  const covers = [...(d.visual_identity?.cover ?? [])].sort((a, b) => COVER_ORDER.indexOf(a.size) - COVER_ORDER.indexOf(b.size))
  const album = d.parent?.entity
  return {
    uri: item.uri,
    name: d.identity?.name ?? '',
    artists: (d.creators ?? []).map(({ entity }) => ({ id: idFromUri(entity.uri), name: entity.decorations?.identity?.name ?? '' })),
    album: {
      id: album ? idFromUri(album.uri) : null,
      name: album?.decorations?.identity?.name ?? '',
      image: covers[0]?.url,
      imageLarge: covers.at(-1)?.url,
    },
    duration: d.playback?.duration_ms ?? 0,
  }
}

function onLocalState(s: SoloistState) {
  local.state = s
  if (sentVolume === null) volumeListeners.forEach((l) => l())
  if (!s.is_active) return // another device plays; the Web API reports that one
  if (!s.item) {
    // Active but nothing loaded (left paused a long while): resuming starts
    // the remembered song again, through the Web API (see togglePlay).
    set({ paused: true, device: null })
    return
  }
  if (isStale(s.item.uri)) return
  const p = s.position
  set({
    track: fromSoloist(s.item),
    position: p ? p.position_ms + (p.speed ? Date.now() - p.timestamp_ms : 0) : 0,
    at: Date.now(),
    paused: s.status !== 'playing',
    repeat: s.options?.repeat ?? state.repeat,
    context: s.context?.uri ?? null,
    device: { name: 'this computer', here: false },
  })
}

function startLocalLink() {
  const events = new EventSource('/api/soloist/events') // reconnects on its own
  events.addEventListener('link', (e) => {
    local.connected = (JSON.parse((e as MessageEvent).data) as { connected: boolean }).connected
    if (!local.connected) local.state = null
  })
  events.addEventListener('state', (e) => onLocalState(JSON.parse((e as MessageEvent).data)))
  events.onerror = () => {
    local.connected = false // our server is restarting; it says when it's back
    local.state = null
  }
}

// --- Volume of this computer's player ----------------------------------------
// Soloist's own volume (0–100), set from the settings. Changed as the slider
// moves, at most every ~100 ms; Soloist's reports wait until it has settled,
// so they don't pull the slider back mid-drag.

const volumeListeners = new Set<() => void>()
let sentVolume: number | null = null // being changed; shown instead of Soloist's report
let volumeTimer = 0
let volumeSettle = 0

export function useVolume(): number | null {
  return useSyncExternalStore(
    (l) => (volumeListeners.add(l), () => volumeListeners.delete(l)),
    () => sentVolume ?? (local.connected ? (local.state?.volume ?? null) : null),
  )
}

export function setVolume(volume: number) {
  const first = sentVolume === null
  sentVolume = volume
  volumeListeners.forEach((l) => l())
  const send = () => localCommand({ command: 'set_volume', volume: sentVolume }).catch((e) => toast(describeError(e)))
  if (first) send()
  clearTimeout(volumeTimer)
  volumeTimer = window.setTimeout(send, 100)
  clearTimeout(volumeSettle)
  volumeSettle = window.setTimeout(() => {
    sentVolume = null
    volumeListeners.forEach((l) => l())
  }, 1000)
}

async function localCommand(...commands: Record<string, unknown>[]) {
  for (const body of commands) {
    const res = await fetch('/api/soloist/command', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) })
    if (!res.ok) throw new Error('This computer’s player didn’t take that')
  }
}

export async function togglePlay() {
  player?.activateElement() // lets the browser play audio (needs a key press or click)
  if (here()) return run(() => player!.togglePlay())
  // Nothing active anywhere: resume the remembered song (same playlist/album,
  // same spot) on the default device if it's on, else here.
  if (!state.device) {
    const target = await resolveTarget()
    if (!target) return noTarget()
    if (!state.track) return run(() => spotifyCommand('PUT', '/me/player', { device_ids: [target.id], play: true }))
    // Shown as playing right away; restored to paused if Spotify refuses.
    pending = { uri: state.track.uri, until: Date.now() + 4000, before: state }
    set({ paused: false, at: Date.now(), device: { name: target.name, here: target.here } })
    return run(() => startRemembered(target.id))
  }
  const resume = state.paused // decided now: a retry must not flip it
  set({ paused: !resume, position: currentPosition(), at: Date.now() }) // feel instant
  if (localReady()) return run(() => localCommand({ command: resume ? 'play' : 'pause' }))
  if (!resume) return run(() => spotifyCommand('PUT', '/me/player/pause'))
  return run(async () => {
    // A player left paused a long while unloads its song ("stopped"); a plain
    // resume is then refused or does nothing. If it didn't start, start the
    // song again where it was.
    const refused = await spotifyCommand('PUT', '/me/player/play').then(
      () => false,
      (e) => {
        if (!refusedNow(e) && !(e instanceof SpotifyApiError && e.status === 404)) throw e
        return true
      },
    )
    if (refused) return startRemembered()
    await new Promise((r) => setTimeout(r, 1200))
    const now = await spotifyLive<RemoteState | undefined>('/me/player').catch(() => undefined)
    if (!now?.is_playing && !state.paused && state.track) await startRemembered()
  })
}

// A position Spotify accepts: a whole, non-negative number of ms (never NaN).
const msOrZero = (ms: number) => (Number.isFinite(ms) && ms > 0 ? Math.round(ms) : 0)

// Starts the remembered song where it was, in its playlist/album so the rest
// follows. Without a device id, on the active device.
function startRemembered(deviceId?: string) {
  const { track, context } = state
  if (!track) return Promise.resolve()
  const position_ms = msOrZero(currentPosition())
  const query = deviceId ? `?device_id=${deviceId}` : ''
  // Only playlists and albums can be started at a given song; anything else
  // (an artist, Liked Songs, a station) gets just the song.
  const startable = !!context && /^spotify:(playlist|album):/.test(context)
  return spotifyCommand(
    'PUT',
    `/me/player/play${query}`,
    startable ? { context_uri: context, offset: { uri: track.uri }, position_ms } : { uris: [track.uri], position_ms },
  ).then(() => deviceId && applyRepeatAfterStart(deviceId))
}

// Plays the song at `position` of a playlist or album, so the rest of that
// playlist/album follows it, on the device from resolveTarget(). With `track`, the bar switches to it
// right away instead of waiting for Spotify.
export async function playInContext(contextUri: string, position: number, track?: PlayingTrack, startMs = 0) {
  markPicked()
  player?.activateElement() // the double-click lets the browser play audio
  // Chosen as the main queue: it is, even if the player can't start it now
  // (then "Back to" it starts it).
  takeMainClaim(contextUri, track ?? null, startMs)
  const target = await resolveTarget()
  if (!target) return noTarget()
  if (track) {
    switchTo(track, { device: { name: target.name, here: target.here }, context: contextUri })
  }
  return run(() =>
    spotifyCommand('PUT', `/me/player/play?device_id=${target.id}`, {
      context_uri: contextUri,
      offset: { position: msOrZero(position) }, // by position, so the right copy of a duplicate plays (a whole number ≥ 0)
      position_ms: msOrZero(startMs),
    }).then(() => applyRepeatAfterStart(target.id)),
  )
}

// Plays one song on its own (e.g. a suggestion), from `startMs`, on the
// device from resolveTarget(), switching the bar to it right away.
export async function playTrack(track: PlayingTrack, startMs = 0) {
  player?.activateElement()
  takeMainClaim(null, track, startMs)
  const target = await resolveTarget()
  if (!target) return noTarget()
  switchTo(track, { device: { name: target.name, here: target.here }, context: null, position: startMs })
  return run(() =>
    spotifyCommand('PUT', `/me/player/play?device_id=${target.id}`, { uris: [track.uri], position_ms: msOrZero(startMs) }).then(() =>
      applyRepeatAfterStart(target.id),
    ),
  )
}

export function next() {
  markPicked()
  if (localReady()) return run(() => localCommand({ command: 'skip_next' }))
  if (here() && upcoming[0]) switchTo(upcoming[0])
  return run(() => (here() ? player!.nextTrack() : spotifyCommand('POST', '/me/player/next')))
}

// Like Spotify: back to the start of the song, or to the previous song when
// already near the start.
export function previous() {
  markPicked()
  if (currentPosition() > 3000) return seek(0)
  if (localReady()) return run(() => localCommand({ command: 'skip_prev' }))
  if (here() && previousOnes.length) switchTo(previousOnes[previousOnes.length - 1])
  return run(() => (here() ? player!.previousTrack() : spotifyCommand('POST', '/me/player/previous')))
}

export function seek(ms: number) {
  seekedAt = Date.now()
  set({ position: ms, at: Date.now() })
  if (localReady()) return run(() => localCommand({ command: 'seek', position_ms: Math.round(ms) }))
  return run(() => (here() ? player!.seek(ms) : spotifyCommand('PUT', `/me/player/seek?position_ms=${Math.round(ms)}`)))
}

// Jump forward/back within the song, staying inside it.
export function seekBy(deltaMs: number) {
  if (!state.track) return
  return seek(Math.max(0, Math.min(currentPosition() + deltaMs, state.track.duration - 1000)))
}

// Soloist has separate repeat-one and repeat-all switches; one at a time.
const localRepeat = (mode: Repeat) => [
  { command: mode === 'track' ? 'set_repeat_context' : 'set_repeat_track', enabled: false },
  { command: mode === 'track' ? 'set_repeat_track' : 'set_repeat_context', enabled: mode !== 'off' },
]

export function setRepeat(mode: Repeat) {
  set({ repeat: mode })
  if (localReady()) return run(() => localCommand(...localRepeat(mode)))
  return run(() => spotifyCommand('PUT', `/me/player/repeat?state=${mode}`))
}

// Repeat is never off here: a playlist that ends starts over. This runs on
// every report, including a fresh device's "off" just before its song has
// started, when Spotify refuses (404); so it's quiet and simply tries again
// on a later report.
let lastRepeatFix = 0
function keepRepeatOn() {
  if (state.repeat !== 'off' || !state.device || !state.track || Date.now() - lastRepeatFix < 10_000) return
  lastRepeatFix = Date.now()
  ;(localReady() ? localCommand(...localRepeat('context')) : spotifyCommand('PUT', '/me/player/repeat?state=context'))
    .then(() => set({ repeat: 'context' }))
    .catch((e) => console.info('[player] repeat not set yet:', (e as Error).message))
}

// Playback just started on this device, whose repeat starts off: apply ours
// (repeat-one stays repeat-one) once Spotify has the song going.
function applyRepeatAfterStart(targetId: string | null = deviceId) {
  const mode = state.repeat === 'track' ? 'track' : 'context'
  setTimeout(() => {
    spotifyCommand('PUT', `/me/player/repeat?state=${mode}&device_id=${targetId}`)
      .then(() => set({ repeat: mode }))
      .catch((e) => console.info('[player] repeat not set yet:', (e as Error).message))
  }, 800)
}

export const toggleRepeatOne = () => setRepeat(state.repeat === 'track' ? 'context' : 'track')

// --- The main queue and detours ----------------------------------------------
// What you're listening to (a catalogue run, a playlist, an album) is the
// main queue: the first thing played, a catalogue run, or a song played "as
// main" (Alt+click, or from its menu). Starting a song from anywhere else
// while there's a main queue is a detour: the main queue's place (song and
// second) is kept, and the app offers to go back to it. A detour also goes
// back on its own when it ends: a song played on its own after it, a playlist
// or album after its last song (unless the song repeats, R).

type Main = { context: string | null; track: PlayingTrack | null; position: number }
export type MainQueue = { main: Main; onDetour: boolean } | null

const MAIN_KEY = 'main_queue'
let main: Main | null = (() => {
  try {
    return JSON.parse(localStorage.getItem(MAIN_KEY) ?? 'null')
  } catch {
    return null
  }
})()
let claimNext = false // the next song started becomes the main queue
let seekedAt = 0
let detour: { key: string; uris: string[] | null } | null = null
let mainView: MainQueue = null
const mainListeners = new Set<() => void>()

// The queue a context names: a playlist, album, artist or Liked Songs. A lone
// song has none (Soloist may still report something like "spotify:track:…").
const queueOf = (context: string | null) => (context && /^spotify:(playlist|album|artist|show):|:collection/.test(context) ? context : null)
const isMainQueue = (s: NowPlaying) =>
  !!main && !!s.track && !inLoop(s) && (main.context !== null ? queueOf(s.context) === main.context : queueOf(s.context) === null && s.track.uri === main.track?.uri)

function saveMain() {
  try {
    localStorage.setItem(MAIN_KEY, JSON.stringify(main))
  } catch {
    // storage blocked: kept for this visit only
  }
}

// Re-render the "back" button only when what it shows changes.
function publishMain() {
  const onDetour = !!main && !!state.track && !isMainQueue(state)
  const next: MainQueue = main ? { main, onDetour } : null
  const same =
    next === mainView ||
    (!!next && !!mainView && next.onDetour === mainView.onDetour && next.main.context === mainView.main.context && next.main.track?.uri === mainView.main.track?.uri)
  if (same) return
  mainView = next ? { main: { ...next.main }, onDetour } : null
  mainListeners.forEach((l) => l())
}

// --- Small loops ---
// A few chosen songs played over and over (select them, right-click
// "Repeat"). Always a detour: never the main queue, and it doesn't end by
// itself; "Back to" (or playing anything else) ends it.

let loop: PlayingTrack[] | null = null
const inLoop = (s: NowPlaying) => !!loop && queueOf(s.context) === null && !!s.track && loop.some((t) => t.uri === s.track!.uri)

function setLoop(next: PlayingTrack[] | null) {
  if (next === loop) return
  loop = next
  mainListeners.forEach((l) => l())
}

// The songs looping now (null: no loop).
export function useLoop(): PlayingTrack[] | null {
  return useSyncExternalStore(
    (l) => (mainListeners.add(l), () => mainListeners.delete(l)),
    () => loop,
  )
}

export async function playLoop(tracks: PlayingTrack[]) {
  const songs = tracks.filter((t) => t.uri.startsWith('spotify:track:'))
  if (!songs.length) return
  markPicked()
  player?.activateElement()
  const target = await resolveTarget()
  if (!target) return noTarget()
  setLoop(songs)
  // Repeat-all, so the songs go round (not repeat-one on the first).
  switchTo(songs[0], { device: { name: target.name, here: target.here }, context: null, repeat: 'context' })
  return run(() =>
    spotifyCommand('PUT', `/me/player/play?device_id=${target.id}`, { uris: songs.map((t) => t.uri), offset: { position: 0 } }).then(() =>
      applyRepeatAfterStart(target.id),
    ),
  )
}

export function useMainQueue(): MainQueue {
  return useSyncExternalStore(
    (l) => (mainListeners.add(l), () => mainListeners.delete(l)),
    () => mainView,
  )
}

// The next song started is the main queue (Alt+click, "Play as main", a run).
export function playNextAsMain() {
  claimNext = true
}

function takeMainClaim(context: string | null, track: PlayingTrack | null, startMs: number) {
  if (!claimNext) return
  claimNext = false
  main = { context: queueOf(context), track: track ?? (queueOf(state.context) === queueOf(context) ? state.track : null), position: startMs }
  saveMain()
  publishMain()
}

// Make what's playing now the main queue (dismissing the way back).
export function stayHere() {
  if (!state.track) return
  main = { context: queueOf(state.context), track: state.track, position: currentPosition() }
  saveMain()
  publishMain()
}

// After every change of what's playing: keep the main queue's place, notice
// detours, and end a detour that has played out.
function followMain(prev: NowPlaying) {
  const track = state.track
  if (!track) return
  if (loop && !inLoop(state)) setLoop(null) // moved on: the loop is over
  if (inLoop(state)) {
    // A detour that never ends by itself (and never becomes the main queue).
    if (main && isMainQueue(prev) && prev.track) {
      main.track = prev.track
      main.position = currentPosition(prev)
      saveMain()
    }
    detour = { key: 'loop', uris: null }
  } else if (!main) {
    main = { context: queueOf(state.context), track, position: currentPosition() }
    saveMain()
  } else if (isMainQueue(state)) {
    main.track = track
    main.position = currentPosition()
    detour = null
    clearTimeout(mainSaveTimer)
    mainSaveTimer = window.setTimeout(saveMain, 1000)
  } else {
    // Just left the main queue: keep where it was.
    if (isMainQueue(prev) && prev.track) {
      main.track = prev.track
      main.position = currentPosition(prev)
      saveMain()
    }
    const key = queueOf(state.context) ?? `track:${track.uri}`
    if (detour?.key !== key) {
      const d = { key, uris: null as string[] | null }
      detour = d
      detourSongs(queueOf(state.context), track.uri).then((uris) => (d.uris = uris))
    } else if (playedOut(prev, track)) {
      detour = null
      backToMain()
    }
  }
  publishMain()
}
let mainSaveTimer = 0

// The detour's songs, to tell when it has played out (null: can't tell).
async function detourSongs(context: string | null, uri: string): Promise<string[] | null> {
  const [, kind, id] = context?.split(':') ?? []
  try {
    if (!context) return [uri]
    if (kind === 'playlist') return (await getPlaylistTracks(id)).map((t) => t.uri)
    if (kind === 'album') return (await getAlbumTracks(await getAlbum(id))).map((t) => t.uri)
  } catch (e) {
    console.error(e)
  }
  return null
}

// Its last song ended and it started over (repeat is always on here), by
// itself: not a seek, not repeat-one.
function playedOut(prev: NowPlaying, track: PlayingTrack) {
  const uris = detour?.uris
  if (!uris?.length || !prev.track || state.repeat === 'track' || Date.now() - seekedAt < 2000) return false
  const ended = prev.track.duration > 0 && currentPosition(prev) > prev.track.duration - 15_000
  const startedOver = track.uri !== prev.track.uri || state.position < 5000
  return ended && startedOver && prev.track.uri === uris[uris.length - 1] && track.uri === uris[0]
}

// Back to the main queue, at the song and second it was left.
export async function backToMain() {
  if (!main?.track) return
  const { context, track, position } = main
  markPicked()
  player?.activateElement()
  const target = await resolveTarget()
  if (!target) return noTarget()
  switchTo(track, { device: { name: target.name, here: target.here }, context, position })
  const startable = !!context && /^spotify:(playlist|album):/.test(context)
  const position_ms = msOrZero(position)
  return run(() =>
    spotifyCommand(
      'PUT',
      `/me/player/play?device_id=${target.id}`,
      startable ? { context_uri: context, offset: { uri: track.uri }, position_ms } : { uris: [track.uri], position_ms },
    ).then(() => applyRepeatAfterStart(target.id)),
  )
}
