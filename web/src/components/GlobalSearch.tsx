import { useEffect, useMemo, useState } from 'react'
import { createPortal } from 'react-dom'
import { SEARCH_TRACK, songState } from '../lib/songLink'
import { isShortSpotifyLink, openSpotifyLink, parseSpotifyLink } from '../lib/spotifyLink'
import { toast } from '../lib/toast'
import { useLocation, useNavigate } from 'react-router'
import { describeError, isLoggedIn } from '../auth'
import { searchSpotify, type SearchResults, type Track } from '../spotify'
import { withoutFeatures } from '../lib/title'

type Item = { key: string; to: string; uri?: string; track?: Track; kind: string; name: string; sub: string; image?: string; round?: boolean }

// Spotify search, opened with "/" from anywhere: a bar at the top with a
// preview of the best matches. Arrow keys + Enter, or click, to open one.
export default function GlobalSearch() {
  const location = useLocation()
  const navigate = useNavigate()
  const [open, setOpen] = useState(false)
  const [query, setQuery] = useState('')
  const [results, setResults] = useState<SearchResults | null>(null)
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [active, setActive] = useState(0)
  // Dragging a song out to a playlist/catalogue: the page shows through and takes the drop.
  const [dragging, setDragging] = useState(false)
  const enabled = isLoggedIn() && !['/login', '/callback'].includes(location.pathname)

  // "/" opens it, unless you're typing somewhere.
  useEffect(() => {
    if (!enabled) return
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key !== '/' || e.ctrlKey || e.metaKey || e.altKey) return
      if ((e.target as HTMLElement).closest('input, textarea, [contenteditable="true"]')) return
      e.preventDefault()
      setOpen(true)
    }
    document.addEventListener('keydown', onKeyDown)
    return () => document.removeEventListener('keydown', onKeyDown)
  }, [enabled])

  // A Spotify link pasted anywhere (not into a text field) opens it.
  useEffect(() => {
    if (!enabled) return
    const onPaste = (e: ClipboardEvent) => {
      if ((e.target as HTMLElement).closest('input, textarea, [contenteditable="true"]')) return
      const text = e.clipboardData?.getData('text') ?? ''
      const link = parseSpotifyLink(text)
      if (link) {
        e.preventDefault()
        openSpotifyLink(link, navigate)
      } else if (isShortSpotifyLink(text)) {
        toast('Short spotify.link links can’t be read here: open it in a browser and copy the full link')
      }
    }
    document.addEventListener('paste', onPaste)
    return () => document.removeEventListener('paste', onPaste)
  }, [enabled, navigate])

  useEffect(() => setOpen(false), [location.pathname])

  // Search shortly after typing stops, to spare Spotify a request per key.
  const trimmed = query.trim()
  const pastedLink = parseSpotifyLink(trimmed)
  // A Spotify link in the search box opens straight away.
  useEffect(() => {
    if (!pastedLink) return
    setOpen(false)
    setQuery('')
    openSpotifyLink(pastedLink, navigate)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [pastedLink?.kind, pastedLink?.id])
  useEffect(() => {
    if (pastedLink) return
    if (isShortSpotifyLink(trimmed)) {
      setResults(null)
      setError('short spotify.link links can’t be read here: open it in a browser and copy the full link')
      return
    }
    if (trimmed.length < 2) {
      setResults(null)
      setError(null)
      return
    }
    let cancelled = false
    setLoading(true)
    const timer = setTimeout(() => {
      searchSpotify(trimmed)
        .then((r) => {
          if (cancelled) return
          setResults(r)
          setError(null)
          setActive(0)
        })
        .catch((e: Error) => !cancelled && setError(describeError(e)))
        .finally(() => !cancelled && setLoading(false))
    }, 300)
    return () => {
      cancelled = true
      clearTimeout(timer)
    }
  }, [trimmed])

  const sections = useMemo(() => (results ? toSections(results, trimmed) : []), [results, trimmed])
  const flat = sections.flatMap((s) => s.items)

  function close() {
    setOpen(false)
  }

  function go(item: Item | undefined) {
    if (!item) return
    close()
    navigate(item.to, { viewTransition: true, state: songState(item.uri) })
  }

  function onKeyDown(e: React.KeyboardEvent) {
    if (e.key === 'Escape') return close()
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      e.preventDefault()
      const step = e.key === 'ArrowDown' ? 1 : -1
      setActive((a) => (flat.length ? (a + step + flat.length) % flat.length : 0))
    }
    if (e.key === 'Enter') go(flat[active])
  }

  if (!open || !enabled) return null

  return createPortal(
    <div
      data-modal
      className={`fixed inset-0 z-50 animate-[fade-in_120ms_ease-out] transition ${dragging ? 'pointer-events-none' : 'bg-black/60 backdrop-blur-sm'}`}
      onPointerDown={(e) => e.target === e.currentTarget && close()}
    >
      <div
        role="dialog"
        aria-label="Search Spotify"
        className={`mx-auto mt-6 flex max-h-[80vh] w-[min(42rem,calc(100vw-2rem))] flex-col overflow-hidden rounded-2xl bg-neutral-950/95 text-white shadow-2xl shadow-black ring-1 ring-white/10 transition-opacity sm:mt-10 ${
          dragging ? 'pointer-events-auto opacity-40' : ''
        }`}
      >
        <div className="flex items-center gap-3 border-b border-white/10 px-5 py-4">
          <svg viewBox="0 0 24 24" className="size-5 shrink-0 text-white/50" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round">
            <circle cx="11" cy="11" r="7" />
            <path d="M20 20l-3.5-3.5" />
          </svg>
          <input
            autoFocus
            // The last search comes back selected: type to replace it, or keep it.
            onFocus={(e) => e.currentTarget.select()}
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            onKeyDown={onKeyDown}
            placeholder="Search, or paste a Spotify link"
            className="min-w-0 flex-1 bg-transparent text-lg placeholder:text-white/35 focus:outline-none"
          />
          {loading && <span className="size-4 shrink-0 animate-spin rounded-full border-2 border-white/20 border-t-white/70" />}
        </div>

        <div className="no-scrollbar overflow-y-auto">
          {error ? (
            <p className="px-5 py-6 text-sm text-white/50">{error}</p>
          ) : trimmed.length < 2 ? (
            <p className="px-5 py-6 text-sm text-white/35">Type to search Spotify. ↑ ↓ to move, Enter to open, Esc to close.</p>
          ) : results && flat.length === 0 ? (
            <p className="px-5 py-6 text-sm text-white/50">No results for “{trimmed}”.</p>
          ) : (
            sections.map((section) => (
              <section key={section.title} className="px-3 py-3">
                <h3 className="px-2 pb-2 text-xs uppercase tracking-[0.2em] text-white/40">{section.title}</h3>
                <ul className={section.title === 'Top result' ? '' : 'space-y-0.5'}>
                  {section.items.map((item) => {
                    const index = flat.indexOf(item)
                    const big = section.title === 'Top result'
                    return (
                      <li key={item.key}>
                        <button
                          draggable={!!item.track}
                          onDragStart={(e) => {
                            if (!item.track) return
                            e.dataTransfer.setData(SEARCH_TRACK, JSON.stringify(item.track))
                            e.dataTransfer.effectAllowed = 'copy'
                            setDragging(true)
                          }}
                          onDragEnd={(e) => {
                            setDragging(false)
                            if (e.dataTransfer.dropEffect !== 'none') close() // dropped somewhere
                          }}
                          onClick={() => go(item)}
                          onMouseMove={() => setActive(index)}
                          className={`flex w-full items-center gap-3 rounded-lg px-2 text-left transition-colors ${big ? 'py-3' : 'py-1.5'} ${
                            index === active ? 'bg-white/10' : ''
                          }`}
                        >
                          <Thumb src={item.image} round={item.round} size={big ? 'size-16' : 'size-10'} />
                          <span className="min-w-0 flex-1">
                            <span className={`block truncate ${big ? 'text-xl font-bold' : 'font-medium'}`}>{item.name}</span>
                            <span className="block truncate text-sm text-white/50">{item.sub}</span>
                          </span>
                          {big && <span className="rounded-full bg-white/10 px-2.5 py-1 text-xs text-white/70">{item.kind}</span>}
                        </button>
                      </li>
                    )
                  })}
                </ul>
              </section>
            ))
          )}
        </div>
      </div>
    </div>,
    document.body,
  )
}

function Thumb({ src, round, size }: { src?: string; round?: boolean; size: string }) {
  return src ? (
    <img src={src} alt="" className={`${size} shrink-0 object-cover ${round ? 'rounded-full' : 'rounded'}`} />
  ) : (
    <span className={`${size} grid shrink-0 place-items-center bg-white/10 text-white/30 ${round ? 'rounded-full' : 'rounded'}`}>♪</span>
  )
}

const smallest = (images?: { url: string }[] | null) => images?.at(-1)?.url
const names = (artists: { name: string }[]) => artists.map((a) => a.name).join(', ')

function toSections(r: SearchResults, query: string) {
  const songs: Item[] = r.tracks.map((t) => ({
    key: `t:${t.id}`,
    to: `/album/${t.album.id}`, // songs have no page of their own yet
    uri: t.uri, // pointed out on the album page
    track: t, // can be dragged into a playlist or catalogue
    kind: 'Song',
    name: withoutFeatures(t.name),
    sub: `${names(t.artists)} · ${t.album.name}`,
    image: smallest(t.album.images),
  }))
  const artists: Item[] = r.artists.map((a) => ({
    key: `ar:${a.id}`,
    to: `/artist/${a.id}`,
    kind: 'Artist',
    name: a.name,
    sub: 'Artist',
    image: smallest(a.images),
    round: true,
  }))
  const albums: Item[] = r.albums.map((a) => ({
    key: `al:${a.id}`,
    to: `/album/${a.id}`,
    kind: a.album_type === 'single' ? 'Single' : 'Album',
    name: a.name,
    sub: `${names(a.artists)} · ${a.release_date.slice(0, 4)}`,
    image: smallest(a.images),
  }))
  const playlists: Item[] = r.playlists.map((p) => ({
    key: `pl:${p.id}`,
    to: `/playlist/${p.id}`,
    kind: 'Playlist',
    name: p.name,
    sub: `Playlist · ${p.owner.display_name}`,
    image: smallest(p.images),
  }))

  // Spotify doesn't say which result is best, so prefer an exact name match
  // (artist, then album, then song), else the first artist that starts with
  // the query, else the first song.
  const q = query.toLowerCase()
  const exact = (i: Item) => i.name.toLowerCase() === q
  const top =
    artists.find(exact) ??
    albums.find(exact) ??
    songs.find(exact) ??
    artists.find((i) => i.name.toLowerCase().startsWith(q)) ??
    songs[0] ??
    artists[0] ??
    albums[0]
  const without = (list: Item[]) => list.filter((i) => i !== top)

  return [
    { title: 'Top result', items: top ? [top] : [] },
    { title: 'Songs', items: without(songs).slice(0, 4) },
    { title: 'Artists', items: without(artists).slice(0, 3) },
    { title: 'Albums', items: without(albums).slice(0, 3) },
    { title: 'Playlists', items: without(playlists).slice(0, 3) },
  ].filter((s) => s.items.length > 0)
}
