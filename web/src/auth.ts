// Spotify Authorization Code + PKCE flow. No client secret needed.
// https://developer.spotify.com/documentation/web-api/tutorials/code-pkce-flow

import { clearStored, deleteStoredWhere, readStored, writeStored } from './lib/storedResponses'
import { setOnline } from './lib/online'

// Fired when open pages should re-read their data (fresh data arrived, or a
// rate-limit block ended).
export const DATA_UPDATED_EVENT = 'spotify-data-updated'

const CLIENT_ID = import.meta.env.VITE_SPOTIFY_CLIENT_ID as string | undefined
// Must match a Redirect URI in the Spotify dashboard character for character.
export const REDIRECT_URI =
  (import.meta.env.VITE_SPOTIFY_REDIRECT_URI as string | undefined) ?? 'http://127.0.0.1:4321/callback'
const SCOPES = [
  'streaming', // Web Playback SDK (Premium only)
  'user-read-email',
  'user-read-private',
  'user-read-playback-state',
  'user-modify-playback-state',
  'playlist-read-private',
  'playlist-read-collaborative',
  'playlist-modify-public', // renaming playlists
  'playlist-modify-private',
  'user-library-read', // saved albums on the home page
  'user-library-modify', // saving / removing albums
]

const VERIFIER_KEY = 'spotify_code_verifier'
const TOKEN_KEY = 'spotify_token'

type Token = { access_token: string; refresh_token: string; expires_at: number; scope?: string }

export const isConfigured = Boolean(CLIENT_ID)

function randomString(length: number) {
  const chars = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789'
  const values = crypto.getRandomValues(new Uint8Array(length))
  return Array.from(values, (v) => chars[v % chars.length]).join('')
}

async function challengeFor(verifier: string) {
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(verifier))
  return btoa(String.fromCharCode(...new Uint8Array(digest)))
    .replace(/=/g, '')
    .replace(/\+/g, '-')
    .replace(/\//g, '_')
}

export async function login() {
  const verifier = randomString(64)
  localStorage.setItem(VERIFIER_KEY, verifier)

  const params = new URLSearchParams({
    client_id: CLIENT_ID!,
    response_type: 'code',
    redirect_uri: REDIRECT_URI,
    scope: SCOPES.join(' '),
    code_challenge_method: 'S256',
    code_challenge: await challengeFor(verifier),
  })
  window.location.href = `https://accounts.spotify.com/authorize?${params}`
}

// The stored login is no longer valid; the user has to sign in again.
export class AuthError extends Error {}

async function requestToken(body: Record<string, string>) {
  const res = await fetch('https://accounts.spotify.com/api/token', {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({ client_id: CLIENT_ID!, ...body }),
  })
  if (!res.ok) {
    const detail = await res.text()
    // 400 means the code/refresh token was rejected; anything else (5xx,
    // 429, offline) is temporary and must not cost the user their login.
    const Err = res.status === 400 ? AuthError : Error
    throw new Err(`Token request failed: ${res.status} ${detail}`)
  }
  const data = await res.json()
  const token: Token = {
    access_token: data.access_token,
    refresh_token: data.refresh_token ?? getStoredToken()?.refresh_token,
    expires_at: Date.now() + data.expires_in * 1000,
    // A new login grants a new set of scopes; a refresh never changes them,
    // so only then fall back to what the original login granted.
    scope:
      body.grant_type === 'refresh_token' ? (getStoredToken()?.scope ?? data.scope) : data.scope,
  }
  localStorage.setItem(TOKEN_KEY, JSON.stringify(token))
  return token
}

// The code can only be exchanged once; share the promise so StrictMode's
// double effect run doesn't fire a second request.
let pendingExchange: Promise<Token> | null = null

export function handleCallback(code: string) {
  pendingExchange ??= requestToken({
    grant_type: 'authorization_code',
    code,
    redirect_uri: REDIRECT_URI,
    code_verifier: localStorage.getItem(VERIFIER_KEY) ?? '',
  }).finally(() => localStorage.removeItem(VERIFIER_KEY))
  return pendingExchange
}

function getStoredToken(): Token | null {
  const raw = localStorage.getItem(TOKEN_KEY)
  return raw ? JSON.parse(raw) : null
}

// A token granted before a scope was added to SCOPES counts as logged out,
// so the user re-consents and gets the new permissions.
export function isLoggedIn() {
  const granted = getStoredToken()?.scope?.split(' ') ?? []
  return SCOPES.every((s) => granted.includes(s))
}

// Spotify rotates refresh tokens, so two concurrent refreshes would make the
// second one use an already-spent token. Share a single in-flight refresh.
let pendingRefresh: Promise<Token> | null = null

export async function getAccessToken() {
  const token = getStoredToken()
  if (!token) throw new AuthError('Not logged in')
  if (Date.now() < token.expires_at - 60_000) return token.access_token
  pendingRefresh ??= requestToken({
    grant_type: 'refresh_token',
    refresh_token: token.refresh_token,
  }).finally(() => (pendingRefresh = null))
  return (await pendingRefresh).access_token
}

// A new access token now (the stored one was refused). False if there's no
// login to refresh, or the refresh itself was refused.
async function forceRefresh() {
  const token = getStoredToken()
  if (!token?.refresh_token) return false
  try {
    pendingRefresh ??= requestToken({ grant_type: 'refresh_token', refresh_token: token.refresh_token }).finally(() => (pendingRefresh = null))
    await pendingRefresh
    return true
  } catch (e) {
    return !(e instanceof AuthError) // offline: not a logout; the request fails normally
  }
}

export function logout() {
  localStorage.removeItem(TOKEN_KEY)
  localStorage.removeItem('playlist_snapshots')
  localStorage.removeItem('last_playing')
  localStorage.removeItem('default_device')
  responseCache.clear()
  clearStored() // saved responses include private playlists
}

export class SpotifyApiError extends Error {
  readonly status: number

  // `reason`: Spotify's own message from the error body, when it gives one.
  constructor(status: number, path: string, reason?: string) {
    super(`Spotify API ${path} failed: ${status}${reason ? ` (${reason})` : ''}`)
    this.status = status
  }
}

// Spotify told us to back off until `until` (ms timestamp).
export class RateLimitError extends SpotifyApiError {
  readonly until: number

  constructor(path: string, until: number) {
    super(429, path)
    this.until = until
  }
}

// Spotify rate-limits endpoints separately (e.g. an artist's album list can be
// refused while albums and playlists work), so blocks are per endpoint type.
// While one lasts, nothing is sent to that endpoint (requests during a block
// don't help and may extend it); stored data is still shown. Kept in
// localStorage so a reload doesn't start hammering again.
// v2: drops blocks saved while the app was asking for page sizes Spotify refuses.
const BLOCKS_KEY = 'spotify_rate_limits_v2'
// Each block remembers how many 429s in a row this endpoint got, so waits
// grow until a request succeeds.
type Block = { until: number; strikes: number }
const blocks: Record<string, Block> = (() => {
  try {
    return JSON.parse(localStorage.getItem(BLOCKS_KEY) ?? '{}')
  } catch {
    return {}
  }
})()
// Superseded storage from earlier versions.
localStorage.removeItem('spotify_blocked_until')
localStorage.removeItem('spotify_rate_limits')

// Browsers can't read Spotify's Retry-After (it isn't CORS-exposed), so when
// it's missing, back off: 30s, 1m, 2m, 5m, 10m, then 30m.
const BACKOFF_S = [30, 60, 120, 300, 600, 1800]

// "/artists/5pKC…/albums?x=1" -> "/artists/{id}/albums"
function endpointOf(path: string) {
  return path.split('?')[0].replace(/\/[0-9A-Za-z]{22}(?=\/|$)/g, '/{id}')
}

function saveBlocks() {
  localStorage.setItem(BLOCKS_KEY, JSON.stringify(blocks))
}

function block(endpoint: string, retryAfterS: number | null) {
  const strikes = (blocks[endpoint]?.strikes ?? 0) + 1
  const waitS = retryAfterS ?? BACKOFF_S[Math.min(strikes, BACKOFF_S.length) - 1]
  blocks[endpoint] = { until: Date.now() + waitS * 1000, strikes }
  saveBlocks()
  scheduleUnblock()
  return blocks[endpoint].until
}

function unblock(endpoint: string) {
  if (!blocks[endpoint]) return
  delete blocks[endpoint]
  saveBlocks()
}

// When the soonest block ends, nudge open pages to retry (they re-load on this event).
let unblockTimer = 0
function scheduleUnblock() {
  clearTimeout(unblockTimer)
  const upcoming = Object.values(blocks).map((b) => b.until).filter((t) => t > Date.now())
  if (upcoming.length === 0) return
  unblockTimer = window.setTimeout(() => {
    window.dispatchEvent(new Event(DATA_UPDATED_EVENT))
    scheduleUnblock()
  }, Math.min(...upcoming) - Date.now() + 500)
}
scheduleUnblock()

function formatWait(ms: number) {
  const s = Math.ceil(ms / 1000)
  if (s < 90) return `${s} seconds`
  const m = Math.ceil(s / 60)
  if (m < 90) return `${m} minutes`
  return `${Math.round(m / 60)} hours`
}

// A message fit for the page, with the real wait for rate limits.
export function describeError(e: Error) {
  if (e instanceof RateLimitError) {
    return `Spotify is rate-limiting this app. Retrying automatically in about ${formatWait(e.until - Date.now())}.`
  }
  return e.message
}

// Spotify rate-limits Development-mode apps tightly, so identical GETs within
// a few minutes are answered from memory (and concurrent ones share a request).
const CACHE_TTL_MS = 5 * 60_000
const responseCache = new Map<string, { expires: number; response: Promise<unknown> }>()

const DAY = 24 * 60 * 60_000
// How long a stored response is used without asking Spotify. Past that it's
// still shown instantly while a background refresh runs; if the refresh
// brings changes, open pages update (see useDataVersion).
function freshFor(path: string) {
  // A playlist's songs are kept until its version (snapshot_id) changes; its
  // details, which carry that version, are re-checked on every visit.
  if (/^\/playlists\/[^/?]+\/(items|tracks)/.test(path)) return Infinity
  if (path.startsWith('/playlists/')) return 0
  if (path.startsWith('/me/playlists')) return 10 * 60_000
  if (/^\/artists\/[^/]+\/albums/.test(path) || path.startsWith('/search')) return 60 * 60_000 // new releases
  if (path.startsWith('/me')) return DAY
  return 7 * DAY // album contents and artist details: rarely change
}

// Refresh a stale stored response; if Spotify's answer changed, swap it into
// the memory cache and tell open pages to re-read.
async function refreshInBackground(path: string, stale: unknown) {
  try {
    const fresh = await fetchAndStore(path)
    if (JSON.stringify(fresh) === JSON.stringify(stale)) return
    responseCache.set(path, { expires: Date.now() + CACHE_TTL_MS, response: Promise.resolve(fresh) })
    window.dispatchEvent(new Event(DATA_UPDATED_EVENT))
  } catch {
    // keep showing what we have
  }
}

// On 429, wait as long as Spotify's Retry-After asks (if it's reasonable).
const MAX_RETRIES = 3
const MAX_RETRY_WAIT_S = 30

// Console log of every request that actually reaches Spotify (not cache
// hits), numbered per page, to see what each page costs.
const requestCounts = new Map<string, number>()
function logRequest(path: string, status: number, started: number, retryAfter: string | null) {
  // The player's routine "what's playing?" checks would drown everything else.
  if (path === '/me/player' && status < 300) return
  const page = window.location.pathname
  const n = (requestCounts.get(page) ?? 0) + 1
  requestCounts.set(page, n)
  const wait = retryAfter ? ` Retry-After ${retryAfter}s` : ''
  console.info(`[spotify] #${n} on ${page}: ${status} ${path} (${Math.round(performance.now() - started)}ms)${wait}`)
}

async function fetchSpotify<T>(path: string, init?: { method: string; body?: unknown }): Promise<T> {
  const method = init?.method ?? 'GET'
  const endpoint = `${method} ${endpointOf(path)}`
  for (let attempt = 0; ; attempt++) {
    const blockedUntil = blocks[endpoint]?.until ?? 0
    if (Date.now() < blockedUntil) throw new RateLimitError(path, blockedUntil)
    const accessToken = await getAccessToken()
    const started = performance.now()
    const res = await fetch(`https://api.spotify.com/v1${path}`, {
      method,
      headers: {
        Authorization: `Bearer ${accessToken}`,
        ...(init?.body !== undefined && { 'Content-Type': 'application/json' }),
      },
      body: init?.body !== undefined ? JSON.stringify(init.body) : undefined,
    }).catch((e) => {
      setOnline(false) // the request couldn't get through at all
      throw e
    })
    setOnline(true)
    logRequest(`${method === 'GET' ? '' : `${method} `}${path}`, res.status, started, res.headers.get('Retry-After'))
    // 401: the access token wasn't accepted (e.g. it ran out while the
    // computer slept). Refresh it once and retry before calling it logged out.
    if (res.status === 401) {
      if (attempt === 0 && (await forceRefresh())) continue
      throw new AuthError(`Spotify API ${path}: 401`)
    }
    if (res.status === 429) {
      // Spotify's docs: the body says which limit was hit (rate vs. quota).
      console.warn(`[spotify] 429 body for ${path}:`, await res.text().catch(() => '(unreadable)'))
      const retryAfter = Number(res.headers.get('Retry-After')) || null
      // Retry in place only when Spotify's wait is known and short.
      if (retryAfter !== null && retryAfter <= MAX_RETRY_WAIT_S && attempt < MAX_RETRIES) {
        await new Promise((r) => setTimeout(r, retryAfter * 1000))
        continue
      }
      throw new RateLimitError(path, block(endpoint, retryAfter))
    }
    if (!res.ok) {
      const reason = await res
        .json()
        .then((b: { error?: { message?: string } }) => b?.error?.message)
        .catch(() => undefined)
      throw new SpotifyApiError(res.status, path, reason)
    }
    unblock(endpoint)
    // Commands often answer with an empty body, and some (play, pause) with
    // plain text, so only JSON replies are parsed.
    const text = await res.text()
    const isJson = res.headers.get('Content-Type')?.includes('json')
    if (!text || !isJson) return undefined as T
    try {
      return JSON.parse(text) as T
    } catch {
      return undefined as T
    }
  }
}

async function fetchAndStore<T>(path: string): Promise<T> {
  const data = await fetchSpotify<T>(path)
  writeStored(path, data)
  return data
}

async function storedOrFetch<T>(path: string): Promise<T> {
  const stored = await readStored(path)
  if (!stored) return fetchAndStore<T>(path)
  if (Date.now() - stored.fetchedAt > freshFor(path)) refreshInBackground(path, stored.data)
  return stored.data as T
}

// Changes something on Spotify (never cached). Pass `invalidates` to drop the
// cached reads it makes stale; open pages then re-read them, unless `notify`
// is false (the page already shows the change itself).
export async function spotifyWrite<T = unknown>(
  method: 'PUT' | 'POST' | 'DELETE',
  path: string,
  body: unknown,
  invalidates: (path: string) => boolean,
  { notify = true } = {},
): Promise<T> {
  const response = await fetchSpotify<T>(path, { method, body })
  await invalidate(invalidates, { notify })
  return response
}

// Drops cached reads (memory and stored) whose path matches.
export async function invalidate(match: (path: string) => boolean, { notify = true } = {}) {
  for (const cachedPath of [...responseCache.keys()]) {
    if (match(cachedPath)) responseCache.delete(cachedPath)
  }
  await deleteStoredWhere(match)
  if (notify) window.dispatchEvent(new Event(DATA_UPDATED_EVENT))
}

// Live reads that must never be cached (e.g. what's playing right now).
export function spotifyLive<T>(path: string): Promise<T> {
  return fetchSpotify<T>(path)
}

// Commands with no cached data to drop (play, pause, skip, …).
export function spotifyCommand(method: 'PUT' | 'POST' | 'DELETE', path: string, body?: unknown) {
  return fetchSpotify<unknown>(path, { method, body })
}

export function spotifyApi<T>(path: string): Promise<T> {
  const cached = responseCache.get(path)
  if (cached && cached.expires > Date.now()) return cached.response as Promise<T>

  const response = storedOrFetch<T>(path)
  responseCache.set(path, { expires: Date.now() + CACHE_TTL_MS, response })
  response.catch(() => responseCache.delete(path)) // never cache failures
  return response
}
