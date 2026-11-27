import { useEffect, useRef, useState } from 'react'
import { useDataVersion } from '../lib/useDataVersion'
import { useNavigate } from 'react-router'
import { AuthError, describeError, logout } from '../auth'
import { useSearch } from '../search'
import ArtistLink from './ArtistLink'
import LinerNotes from './LinerNotes'
import TrackList, { artistKey } from './TrackList'
import BackButton from './BackButton'
import type { SyncOp } from '../lib/playlistSync'
import { groupArtists, type Track } from '../spotify'

export type Collection = {
  title: string
  // For albums: what the credits lookup needs to find the album on MusicBrainz.
  album?: { upc?: string; title: string; artist?: string; label?: string; copyright?: string }
  cover?: string
  tracks: Track[]
  showAlbum: boolean // false on album pages, where every row has the same album
  rename?: (title: string) => Promise<void> // makes the title editable (own playlists)
  applyOps?: (ops: SyncOp[]) => Promise<void> // makes songs editable (own playlists)
  onEditFailed?: () => void
}

// Shared layout for playlists and albums: title + numbered songs on the left,
// cover + artists on the right, blurred cover behind everything.
export default function CollectionPage({ load }: { load: () => Promise<Collection> }) {
  const navigate = useNavigate()
  const [collection, setCollection] = useState<Collection | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [notesOpen, setNotesOpen] = useState(false)

  const version = useDataVersion()
  const loadedFor = useRef<typeof load | null>(null)

  useEffect(() => {
    let cancelled = false
    // A new page starts blank; a data update swaps content in place.
    if (loadedFor.current !== load) {
      loadedFor.current = load
      setCollection(null)
      setError(null)
    }
    load()
      .then((c) => {
        if (cancelled) return
        setCollection(c)
        setError(null) // e.g. recovered after a rate-limit block
      })
      .catch((e: Error) => {
        console.error(e)
        if (cancelled) return
        if (e instanceof AuthError) {
          logout()
          navigate('/login', { replace: true })
        } else {
          setError(describeError(e))
        }
      })
    return () => {
      cancelled = true
    }
  }, [load, navigate, version])

  return (
    <div className="relative isolate min-h-screen bg-black text-white antialiased">
      <CoverBackdrop key={collection?.cover} url={collection?.cover} />

      <BackButton />

      <main className="mx-auto max-w-6xl px-4 sm:px-8 pt-20 pb-14 sm:pt-24">
        {error ? (
          <p className="text-center text-neutral-400">Couldn't load this page: {error}</p>
        ) : collection === null ? (
          <Skeleton />
        ) : (
          <div className="flex flex-col-reverse gap-12 lg:grid lg:grid-cols-[1fr_20rem] lg:items-start lg:gap-16">
            <section>
              <EditableTitle title={collection.title} rename={collection.rename} />
              <TrackList
                tracks={collection.tracks}
                showAlbum={collection.showAlbum}
                cover={collection.cover}
                applyOps={collection.applyOps}
                onEditFailed={collection.onEditFailed}
              />
            </section>
            <CollectionInfo cover={collection.cover} tracks={collection.tracks} onCoverClick={() => setNotesOpen(true)} />
          </div>
        )}
      </main>

      {notesOpen && collection && (
        <LinerNotes
          title={collection.title}
          cover={collection.cover}
          tracks={collection.tracks}
          mainArtists={leadArtists(collection.tracks)}
          album={collection.album ?? null}
          onClose={() => setNotesOpen(false)}
        />
      )}
    </div>
  )
}

// The artists a collection is about: its main tier, else its top three.
function leadArtists(tracks: Track[]) {
  const { main, featured } = groupArtists(tracks)
  return main.length ? main : featured.slice(0, 3)
}

// The cover, blown up and heavily blurred so only its colors remain, under a
// dark gradient that keeps text readable. Fades in once the image has loaded.
function CoverBackdrop({ url }: { url?: string }) {
  const [loaded, setLoaded] = useState(false)
  if (!url) return null
  return (
    <div aria-hidden className="fixed inset-0 -z-10 overflow-hidden">
      <img
        src={url}
        alt=""
        onLoad={() => setLoaded(true)}
        className={`size-full scale-125 object-cover blur-[100px] saturate-150 transition-opacity duration-1000 ${loaded ? 'opacity-70' : 'opacity-0'}`}
      />
      <div className="absolute inset-0 bg-gradient-to-b from-black/30 via-black/55 to-black/85" />
    </div>
  )
}

const TITLE_CLASS = 'text-3xl sm:text-4xl font-bold tracking-tight'

// The page title; with `rename`, click it to edit. Enter or clicking away
// saves, Escape cancels. Shows the new name right away and reverts on failure.
function EditableTitle({ title, rename }: { title: string; rename?: (title: string) => Promise<void> }) {
  const [editing, setEditing] = useState(false)
  const [draft, setDraft] = useState(title)
  const [shown, setShown] = useState(title)
  const [error, setError] = useState<string | null>(null)
  const cancelled = useRef(false) // Escape: the blur that follows must not save

  useEffect(() => setShown(title), [title])

  if (!rename) return <h1 className={`mb-6 px-3 ${TITLE_CLASS}`}>{title}</h1>

  function start() {
    setDraft(shown)
    setError(null)
    cancelled.current = false
    setEditing(true)
  }

  async function save() {
    setEditing(false)
    const name = draft.trim()
    if (cancelled.current || !name || name === shown) return
    const previous = shown
    setShown(name)
    try {
      await rename!(name)
    } catch (e) {
      console.error(e)
      setShown(previous)
      setError(e instanceof Error ? describeError(e) : "Couldn't rename")
    }
  }

  return (
    <div className="mb-6 px-3">
      {editing ? (
        <input
          autoFocus
          value={draft}
          maxLength={100}
          onChange={(e) => setDraft(e.target.value)}
          onFocus={(e) => e.target.select()}
          onBlur={save}
          onKeyDown={(e) => {
            if (e.key === 'Enter') e.currentTarget.blur()
            if (e.key === 'Escape') {
              cancelled.current = true
              e.currentTarget.blur()
            }
          }}
          aria-label="Playlist name"
          className={`w-full border-b-2 border-white/40 bg-transparent pb-1 focus:border-white focus:outline-none ${TITLE_CLASS}`}
        />
      ) : (
        <h1>
          <button
            onClick={start}
            title="Rename"
            className={`-mx-2 cursor-text rounded-md px-2 text-left transition hover:bg-white/10 ${TITLE_CLASS}`}
          >
            {shown}
          </button>
        </h1>
      )}
      {error && <p className="mt-2 text-sm text-white/60">Couldn't rename: {error}</p>}
    </div>
  )
}

function CollectionInfo({ cover, tracks, onCoverClick }: { cover?: string; tracks: Track[]; onCoverClick: () => void }) {
  const { matches } = useSearch()
  // Group over the whole collection so tiers stay put, then filter each tier.
  const groups = groupArtists(tracks)
  const [main, featured, rest] = [groups.main, groups.featured, groups.rest].map((g) =>
    g.filter((a) => matches(a.name)),
  )

  return (
    // On wide screens the panel stays in view while the song list scrolls.
    <aside className="mx-auto w-full max-w-xs text-center lg:sticky lg:top-24 lg:flex lg:max-h-[calc(100vh-8rem)] lg:flex-col">
      <button
        onClick={onCoverClick}
        aria-label="Open liner notes"
        className="block aspect-square w-full shrink-0 overflow-hidden rounded-md bg-neutral-900 shadow-2xl shadow-black/60 ring-1 ring-white/10 transition hover:scale-[1.02] hover:ring-white/40"
      >
        {cover ? (
          <img src={cover} alt="" className="size-full object-cover" />
        ) : (
          <div className="grid size-full place-items-center text-6xl text-neutral-700">♪</div>
        )}
      </button>
      {/* Scrolls when long, without a visible scrollbar. */}
      <div className="no-scrollbar mt-8 min-h-0 space-y-5 overflow-y-auto">
        {main.length > 0 && (
          <ul className="space-y-1">
            {main.map((a) => (
              <li key={artistKey(a)} className="truncate text-lg font-bold text-white">
                <ArtistLink artist={a} />
              </li>
            ))}
          </ul>
        )}
        {featured.length > 0 && (
          <div>
            {main.length > 0 && (
              <p className="mb-2 text-xs uppercase tracking-[0.2em] text-white/40">featuring</p>
            )}
            <ul className="space-y-1.5 text-sm text-white/60">
              {featured.map((a) => (
                <li key={artistKey(a)} className="truncate">
                  <ArtistLink artist={a} />
                </li>
              ))}
            </ul>
          </div>
        )}
        {rest.length > 0 && (
          <p className="text-xs leading-relaxed text-white/40">
            {rest.map((a, i) => (
              <span key={artistKey(a)}>
                {i > 0 && ', '}
                <ArtistLink artist={a} />
              </span>
            ))}
          </p>
        )}
      </div>
    </aside>
  )
}


function Skeleton() {
  return (
    <div className="flex flex-col-reverse gap-12 animate-pulse lg:grid lg:grid-cols-[1fr_20rem] lg:gap-16">
      <ul className="space-y-1">
        <li className="mb-6 px-3">
          <div className="h-9 w-1/3 rounded bg-neutral-900" />
        </li>
        {Array.from({ length: 12 }, (_, i) => (
          <li key={i} className="flex gap-4 px-3 py-2.5">
            <div className="h-4 w-6 rounded bg-neutral-900" />
            <div className="h-4 rounded bg-neutral-900" style={{ width: `${40 + ((i * 37) % 45)}%` }} />
          </li>
        ))}
      </ul>
      <div className="mx-auto w-full max-w-xs">
        <div className="aspect-square rounded-md bg-neutral-900" />
      </div>
    </div>
  )
}
