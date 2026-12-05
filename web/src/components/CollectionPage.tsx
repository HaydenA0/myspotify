import { useEffect, useRef, useState } from 'react'
import { useDataVersion } from '../lib/useDataVersion'
import { Link, useNavigate } from 'react-router'
import { AuthError, describeError, logout } from '../auth'
import { useSearch } from '../search'
import ArtistLink from './ArtistLink'
import { AlbumTitleAbout } from './Genius'
import { toggleLock, useLocks } from '../lib/locks'
import { addAlbumSongs, createCatalogue, deleteCatalogue, removeSongs, useCatalogues } from '../lib/catalogues'
import type { PlayingTrack } from '../lib/player'
import { catalogueEdited } from '../lib/run'
import { toast } from '../lib/toast'
import LinerNotes from './LinerNotes'
import TrackList, { artistKey } from './TrackList'
import BackButton from './BackButton'
import type { SyncOp } from '../lib/playlistSync'
import { getPlaylistTracks, groupArtists, isAlbumSaved, setAlbumSaved, type Track } from '../spotify'

export type Collection = {
  title: string
  contextUri?: string // spotify:playlist:… / spotify:album:…, to play songs in it
  // For albums: what the credits lookup needs to find the album on MusicBrainz.
  album?: { upc?: string; title: string; artist?: string; label?: string; copyright?: string }
  cover?: string
  tracks: Track[]
  showAlbum: boolean // false on album pages, where every row has the same album
  rename?: (title: string) => Promise<void> // makes the title editable (own playlists)
  albumId?: string // album pages: save to library (bookmark), catalogue (+/−)
  catalogueOf?: string // catalogue pages: the album it's made from
  onPlay?: (index: number, track: PlayingTrack) => void // play a song some other way than in contextUri
  applyOps?: (ops: SyncOp[]) => Promise<void> // makes songs editable (own playlists)
  playlistId?: string
  own?: boolean // your own playlist: can be locked
  mix?: boolean // tagged #mix in its Spotify description: always locked
  onEditFailed?: () => void
}

// Shared layout for playlists and albums: title + numbered songs on the left,
// cover + artists on the right, blurred cover behind everything.
export default function CollectionPage({ load }: { load: () => Promise<Collection> }) {
  const navigate = useNavigate()
  const [collection, setCollection] = useState<Collection | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [notesOpen, setNotesOpen] = useState(false)
  const locks = useLocks()
  const mix = !!collection?.mix
  const locked = mix || (!!collection?.playlistId && locks.has(collection.playlistId))

  // Right-click on the page (own playlists): lock / unlock.
  const pageActions =
    collection?.own && collection.playlistId
      ? mix
        ? [{ label: 'Locked by #mix tag', onClick: () => {} }]
        : [{ label: locked ? 'Unlock playlist' : 'Lock playlist', onClick: () => toggleLock(collection.playlistId!) }]
      : undefined

  // Album pages with a catalogue: + / − on each song.
  const catalogue = useCatalogues().find((c) => c.albumId === collection?.albumId) ?? null
  const catalogueVersion = useDataVersion() // e.g. songs removed on the catalogue's own page
  const [inCatalogue, setInCatalogue] = useState<Set<string>>(new Set())
  useEffect(() => {
    setInCatalogue(new Set())
    if (!catalogue) return
    let cancelled = false
    getPlaylistTracks(catalogue.playlistId)
      .then((t) => !cancelled && setInCatalogue(new Set(t.map((x) => x.uri))))
      .catch((e) => console.error(e))
    return () => {
      cancelled = true
    }
  }, [catalogue, catalogueVersion])
  // Adds or removes songs, showing it at once; on failure, re-reads the truth.
  async function updateCatalogue(tracks: Track[], adding: boolean) {
    if (!catalogue || !collection) return
    const uris = tracks.map((t) => t.uri)
    setInCatalogue((s) => {
      const next = new Set(s)
      uris.forEach((u) => (adding ? next.add(u) : next.delete(u)))
      return next
    })
    try {
      if (adding) await addAlbumSongs(catalogue, tracks, collection.tracks)
      else await removeSongs(catalogue, uris)
      catalogueEdited(catalogue.playlistId) // the run is rewritten before it next plays
      if (tracks.length > 1) toast(`${adding ? 'Added' : 'Removed'} ${tracks.length} songs ${adding ? 'to' : 'from'} the catalogue`)
    } catch (e) {
      console.error(e)
      toast(`Couldn't update the catalogue: ${describeError(e as Error)}`)
      setInCatalogue(new Set((await getPlaylistTracks(catalogue.playlistId)).map((x) => x.uri)))
    }
  }
  const catalogueToggle = catalogue
    ? (t: Track) => <SongCatalogueToggle added={inCatalogue.has(t.uri)} onToggle={() => updateCatalogue([t], !inCatalogue.has(t.uri))} />
    : undefined
  // Right-click on selected songs: add the ones not in it, remove the ones in it.
  const catalogueActions = catalogue
    ? (tracks: Track[]) => {
        const out = tracks.filter((t) => !inCatalogue.has(t.uri))
        const inside = tracks.filter((t) => inCatalogue.has(t.uri))
        const n = (list: Track[]) => (list.length > 1 ? `${list.length} songs` : '')
        return [
          ...(out.length ? [{ label: `Add ${n(out)} to the catalogue`.replace('  ', ' '), onClick: () => updateCatalogue(out, true) }] : []),
          ...(inside.length ? [{ label: `Remove ${n(inside)} from the catalogue`.replace('  ', ' '), onClick: () => updateCatalogue(inside, false) }] : []),
        ]
      }
    : undefined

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

      <main className="mx-auto max-w-6xl px-4 sm:px-8 pt-20 pb-14 sm:pt-24 xl:max-w-[96rem]">
        {error ? (
          <p className="text-center text-neutral-400">Couldn't load this page: {error}</p>
        ) : collection === null ? (
          <Skeleton />
        ) : (
          <div className="flex flex-col-reverse gap-12 lg:grid lg:grid-cols-[1fr_20rem] lg:items-start lg:gap-16">
            <section>
              <div className="group/title flex items-start gap-1">
                <div className="min-w-0 flex-1">
                  {/* Album pages: click the name for what Genius says about the album. */}
                  {collection.albumId && collection.album?.artist && collection.tracks[0] ? (
                    <h1 className={`mb-6 px-3 ${TITLE_CLASS}`}>
                      <AlbumTitleAbout
                        album={{ name: collection.title, artist: collection.album.artist, track: collection.tracks[0].name, cover: collection.cover }}
                      >
                        {collection.title}
                      </AlbumTitleAbout>
                    </h1>
                  ) : (
                    <EditableTitle title={collection.title} rename={collection.rename} />
                  )}
                </div>
                {collection.albumId && <SaveAlbumButton albumId={collection.albumId} />}
                {collection.albumId && <CatalogueButton albumId={collection.albumId} albumTracks={collection.tracks} />}
                {collection.catalogueOf && (
                  <span
                    title="Your catalogue of this album"
                    className="mt-3.5 shrink-0 rounded-full bg-white/15 px-2 py-0.5 text-[10px] font-bold tracking-[0.2em] text-white/80"
                  >
                    CATALOGUE
                  </span>
                )}
                {mix && (
                  <span
                    title="Tagged #mix in its Spotify description"
                    className="mt-3.5 shrink-0 rounded-full bg-white/15 px-2 py-0.5 text-[10px] font-bold tracking-[0.2em] text-white/80"
                  >
                    MIX
                  </span>
                )}
                {collection.own && collection.playlistId && (
                  <LockButton locked={locked} fromTag={mix} onToggle={() => toggleLock(collection.playlistId!)} />
                )}
              </div>
              <TrackList
                tracks={collection.tracks}
                showAlbum={collection.showAlbum}
                cover={collection.cover}
                contextUri={collection.contextUri}
                applyOps={locked ? undefined : collection.applyOps}
                onEditFailed={collection.onEditFailed}
                pageActions={pageActions}
                rowExtra={catalogueToggle}
                selectionActions={catalogueActions}
                removeButtons={!!collection.catalogueOf}
                addSearch={!!collection.catalogueOf}
                onPlay={collection.onPlay}
                emptyHint={
                  collection.catalogueOf && (
                    <span>
                      Nothing here yet.
                      <br />
                      Add songs with + on{' '}
                      <Link to={`/album/${collection.catalogueOf}`} viewTransition className="text-white/80 underline underline-offset-4 hover:text-white">
                        {collection.title}
                      </Link>
                      , pull them from the bucket (right-click), or drag them in from search (/).
                    </span>
                  )
                }
              />
            </section>
            <CollectionInfo
              cover={collection.cover}
              // Same name as the cover on the page we came from, so it morphs.
              coverName={collection.contextUri ? `cover-${collection.contextUri.split(':')[2]}` : undefined}
              tracks={collection.tracks}
              onCoverClick={() => setNotesOpen(true)}
            />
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
        className={`backdrop-wander size-full scale-125 object-cover blur-(--backdrop-blur) saturate-150 transition-opacity duration-1000 ${loaded ? 'opacity-(--backdrop-opacity)' : 'opacity-0'}`}
      />
      <div className="absolute inset-0 bg-gradient-to-b from-black/30 via-black/55 to-black/85 opacity-(--backdrop-shade)" />
    </div>
  )
}

// Bookmark: the album saved in your library (filled) or not. Hidden until
// the title row is hovered.
function SaveAlbumButton({ albumId }: { albumId: string }) {
  const [saved, setSaved] = useState<boolean | null>(null)
  const [busy, setBusy] = useState(false)
  useEffect(() => {
    let cancelled = false
    setSaved(null)
    isAlbumSaved(albumId)
      .then((s) => !cancelled && setSaved(s))
      .catch((e) => {
        // Still offer saving if the check fails (e.g. a login from before the
        // library permission); the click itself reports any problem.
        console.error('Checking whether the album is saved failed:', e)
        if (!cancelled) setSaved(false)
      })
    return () => {
      cancelled = true
    }
  }, [albumId])

  if (saved === null) return null
  async function toggle() {
    setBusy(true)
    try {
      await setAlbumSaved(albumId, !saved)
      setSaved(!saved)
      toast(saved ? 'Removed from your albums' : 'Saved to your albums')
    } catch (e) {
      console.error(e)
      toast(`Couldn't update your albums: ${describeError(e as Error)}`)
    }
    setBusy(false)
  }
  const label = saved ? 'Remove from your albums' : 'Save to your albums'
  return (
    <button
      onClick={toggle}
      disabled={busy}
      title={label}
      aria-label={label}
      aria-pressed={saved}
      className={`${titleButton} ${saved ? 'text-white' : 'text-white/60'}`}
    >
      <svg viewBox="0 0 24 24" className="size-5" fill={saved ? 'currentColor' : 'none'} stroke="currentColor" strokeWidth="2" strokeLinejoin="round">
        <path d="M6 3.5h12a.5.5 0 0 1 .5.5v16.5l-6.5-4.5-6.5 4.5V4a.5.5 0 0 1 .5-.5z" />
      </svg>
    </button>
  )
}

// + makes a catalogue of the album (with all its songs), − deletes it (a
// second click confirms).
function CatalogueButton({ albumId, albumTracks }: { albumId: string; albumTracks: Track[] }) {
  const catalogue = useCatalogues().find((c) => c.albumId === albumId) ?? null
  const [busy, setBusy] = useState(false)
  const [confirming, setConfirming] = useState(false)
  useEffect(() => {
    if (!confirming) return
    const t = setTimeout(() => setConfirming(false), 3000)
    return () => clearTimeout(t)
  }, [confirming])

  async function toggle() {
    if (catalogue && !confirming) return setConfirming(true)
    setBusy(true)
    try {
      if (catalogue) {
        await deleteCatalogue(catalogue)
        toast('Catalogue deleted')
      } else {
        await createCatalogue(albumId, albumTracks)
        toast('Catalogue made with every song · take out the ones you don’t want with −')
      }
    } catch (e) {
      console.error(e)
      toast(`Couldn't update your catalogues: ${describeError(e as Error)}`)
    }
    setConfirming(false)
    setBusy(false)
  }
  const label = catalogue ? (confirming ? 'Click again to delete the catalogue' : 'Delete the catalogue') : 'Make a catalogue of this album'
  return (
    <button onClick={toggle} disabled={busy} title={label} aria-label={label} className={`${titleButton} text-2xl text-white/60 ${confirming ? '!opacity-100 !text-white' : ''}`}>
      {confirming ? <span className="text-xs font-bold whitespace-nowrap">Delete?</span> : catalogue ? '−' : '+'}
    </button>
  )
}

const titleButton =
  'mt-2 grid h-9 min-w-9 shrink-0 place-items-center rounded-full px-1 leading-none opacity-0 transition group-hover/title:opacity-100 hover:bg-white/10 hover:text-white focus-visible:opacity-100 disabled:opacity-40'

// A song's + / − for the album's catalogue, at the end of its row.
function SongCatalogueToggle({ added, onToggle }: { added: boolean; onToggle: () => void }) {
  const label = added ? 'Remove from the catalogue' : 'Add to the catalogue'
  return (
    <button
      onClick={(e) => {
        e.stopPropagation() // not a row selection
        onToggle()
      }}
      onDoubleClick={(e) => e.stopPropagation()} // not "play"
      onPointerDown={(e) => e.stopPropagation()} // not a drag or a selection box
      title={label}
      aria-label={label}
      className={`grid size-7 shrink-0 place-items-center rounded-full text-lg leading-none transition hover:bg-white/15 hover:text-white ${
        added ? 'text-white/70' : 'text-white/30 opacity-0 group-hover:opacity-100'
      }`}
    >
      {added ? '−' : '+'}
    </button>
  )
}

// Lock/unlock the playlist's songs (moving, removing, adding).
function LockButton({ locked, fromTag, onToggle }: { locked: boolean; fromTag: boolean; onToggle: () => void }) {
  return (
    <button
      onClick={fromTag ? undefined : onToggle}
      aria-disabled={fromTag}
      title={
        fromTag
          ? 'Locked by the #mix tag in its Spotify description. Remove the tag in Spotify to unlock.'
          : locked
            ? 'Locked: songs can’t be moved, removed or added here. Click to unlock.'
            : 'Lock this playlist'
      }
      aria-label={locked ? 'Unlock playlist' : 'Lock playlist'}
      aria-pressed={locked}
      // Hidden until the title row is hovered, like the title's other buttons.
      className={`mt-2 grid size-9 shrink-0 place-items-center rounded-full opacity-0 transition group-hover/title:opacity-100 focus-visible:opacity-100 ${
        fromTag ? 'cursor-default' : 'hover:bg-white/10'
      } ${locked ? 'text-white' : 'text-white/25 hover:text-white/70'}`}
    >
      <svg viewBox="0 0 24 24" className="size-5" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
        <rect x="5" y="11" width="14" height="10" rx="2" />
        <path d={locked ? 'M8 11V8a4 4 0 0 1 8 0v3' : 'M8 11V8a4 4 0 0 1 7.5-2'} />
      </svg>
    </button>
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

function CollectionInfo({
  cover,
  coverName,
  tracks,
  onCoverClick,
}: {
  cover?: string
  coverName?: string
  tracks: Track[]
  onCoverClick: () => void
}) {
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
          <img src={cover} alt="" className="size-full object-cover" style={{ viewTransitionName: coverName }} />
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
