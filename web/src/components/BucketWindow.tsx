import {
  DndContext,
  DragOverlay,
  PointerSensor,
  pointerWithin,
  useDraggable,
  useDroppable,
  useSensor,
  useSensors,
  type DragEndEvent,
  type DragStartEvent,
} from '@dnd-kit/core'
import { useEffect, useMemo, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { describeError } from '../auth'
import { clearBucket, removeFromBucket, useBucket, type BucketSong } from '../lib/bucket'
import { playClimax } from '../lib/climax'
import { songState } from '../lib/songLink'
import { toast } from '../lib/toast'
import { usePlaylistContents, type Contents } from '../lib/usePlaylistContents'
import { hasMixTag, isLocked, useLocks } from '../lib/locks'
import { Link } from 'react-router'
import { addToPlaylist, getMe, getMyPlaylists, type Playlist } from '../spotify'
import ArtistLink from './ArtistLink'
import { withoutFeatures } from '../lib/title'

// The bucket as a workspace: your playlists on the left, the bucket on the
// right. Drag songs (or a selection) onto a playlist, or select and press Add.
// Songs stay in the bucket, so one song can go into several playlists, and
// each playlist shows which of the selected songs it already has.
export default function BucketWindow({ onClose }: { onClose: () => void }) {
  const songs = useBucket()
  const [playlists, setPlaylists] = useState<Playlist[] | null>(null)
  const [loadError, setLoadError] = useState<string | null>(null)
  const { contents, progress, append } = usePlaylistContents(playlists)

  useEffect(() => {
    getMe()
      .then((me) => getMyPlaylists(me.id))
      .then(setPlaylists)
      .catch((e: Error) => setLoadError(describeError(e)))
  }, [])

  // Selection (by URI), with Shift ranges from an anchor.
  const [selected, setSelected] = useState<Set<string>>(new Set())
  const anchor = useRef<string | null>(null)
  useEffect(() => {
    // Forget songs that left the bucket.
    setSelected((prev) => new Set([...prev].filter((uri) => songs.some((s) => s.uri === uri))))
  }, [songs])

  function onSongClick(e: React.MouseEvent, uri: string) {
    if (e.shiftKey && anchor.current) {
      const a = songs.findIndex((s) => s.uri === anchor.current)
      const b = songs.findIndex((s) => s.uri === uri)
      const [lo, hi] = a < b ? [a, b] : [b, a]
      setSelected(new Set(songs.slice(lo, hi + 1).map((s) => s.uri)))
      return
    }
    anchor.current = uri
    if (e.ctrlKey || e.metaKey) {
      setSelected((prev) => {
        const next = new Set(prev)
        if (next.has(uri)) next.delete(uri)
        else next.add(uri)
        return next
      })
    } else {
      setSelected((prev) => (prev.size === 1 && prev.has(uri) ? new Set() : new Set([uri])))
    }
  }

  // Esc closes; Ctrl+A selects all; Delete takes the selection out of the bucket.
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if ((e.target as HTMLElement).closest('input, textarea')) {
        if (e.key === 'Escape') (e.target as HTMLElement).blur()
        return
      }
      if (e.key === 'Escape') onClose()
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'a') {
        e.preventDefault()
        setSelected(new Set(songs.map((s) => s.uri)))
      }
      if (e.key === 'Delete' || e.key === 'Backspace') {
        selected.forEach(removeFromBucket)
      }
    }
    document.addEventListener('keydown', onKeyDown)
    document.body.style.overflow = 'hidden'
    return () => {
      document.removeEventListener('keydown', onKeyDown)
      document.body.style.overflow = ''
    }
  }, [onClose, songs, selected])

  // Adds songs to a playlist, skipping ones it already has.
  async function add(playlist: Playlist, uris: string[]) {
    if (isLocked(playlist)) return toast(`${playlist.name} is locked`)
    const have = contents.get(playlist.id)?.uris
    const picked = songs.filter((s) => uris.includes(s.uri))
    const missing = picked.filter((s) => !have?.has(s.uri))
    const already = picked.length - missing.length
    if (missing.length === 0) {
      toast(`Already in ${playlist.name}`)
      return
    }
    try {
      const added = await addToPlaylist(playlist.id, missing)
      append(
        playlist.id,
        missing.filter((s) => s.uri.startsWith('spotify:track:')).map((s) => ({ uri: s.uri, name: s.name, artists: s.artists })),
      )
      const skippedLocal = missing.length - added
      const notes = [already && `${already} already there`, skippedLocal && `${skippedLocal} local skipped`].filter(Boolean)
      toast(`Added ${added} song${added === 1 ? '' : 's'} to ${playlist.name}${notes.length ? ` · ${notes.join(' · ')}` : ''}`)
    } catch (e) {
      console.error(e)
      toast(`Couldn't add to ${playlist.name}: ${describeError(e as Error)}`)
    }
  }

  // Dragging a selected song carries the whole selection. Songs drag after a
  // short hold (as in playlists), so a quick drag draws a selection box.
  const sensors = useSensors(useSensor(PointerSensor, { activationConstraint: { delay: 250, tolerance: 5 } }))
  const [dragging, setDragging] = useState<string[] | null>(null)

  function onDragStart({ active }: DragStartEvent) {
    const uri = String(active.id)
    if (selected.has(uri)) setDragging([...selected])
    else {
      setSelected(new Set([uri]))
      anchor.current = uri
      setDragging([uri])
    }
  }

  function onDragEnd({ over }: DragEndEvent) {
    const uris = dragging
    setDragging(null)
    const playlist = playlists?.find((p) => `pl:${p.id}` === over?.id)
    if (playlist && uris) add(playlist, uris)
  }

  // Which playlists each bucket song is already in.
  const membership = useMemo(() => {
    const map = new Map<string, Playlist[]>()
    for (const s of songs) map.set(s.uri, (playlists ?? []).filter((p) => contents.get(p.id)?.uris.has(s.uri)))
    return map
  }, [songs, playlists, contents])

  const active = dragging ?? [...selected] // what the playlist column reports on
  const checking = progress.total > 0 && progress.done < progress.total

  return createPortal(
    <div
      data-modal
      className="fixed inset-0 z-50 grid place-items-center bg-black/70 p-4 backdrop-blur-md animate-[fade-in_150ms_ease-out]"
      onPointerDown={(e) => e.target === e.currentTarget && onClose()}
    >
      <DndContext
        sensors={sensors}
        collisionDetection={pointerWithin}
        onDragStart={onDragStart}
        onDragCancel={() => setDragging(null)}
        onDragEnd={onDragEnd}
      >
        <div
          role="dialog"
          aria-label="Bucket"
          className="glass flex h-[min(46rem,90vh)] w-[min(68rem,100%)] flex-col overflow-hidden rounded-2xl"
        >
          <header className="flex items-center justify-between gap-4 border-b border-white/10 px-6 py-4">
            <div>
              <h2 className="text-xl font-bold">Bucket</h2>
              <p className="text-sm text-white/50">
                Drag songs onto a playlist, or select some and press Add. They stay in the bucket.
              </p>
            </div>
            <button
              onClick={onClose}
              aria-label="Close"
              className="grid size-9 shrink-0 place-items-center rounded-full text-white/60 transition hover:bg-white/10 hover:text-white"
            >
              ✕
            </button>
          </header>

          <div className="grid min-h-0 flex-1 grid-cols-1 md:grid-cols-[minmax(0,1fr)_minmax(0,1.15fr)]">
            <PlaylistColumn
              playlists={playlists}
              error={loadError}
              contents={contents}
              active={active}
              dragging={!!dragging}
              checking={checking ? progress : null}
              failed={progress.failed}
              bucketUris={new Set(songs.map((s) => s.uri))}
              onAdd={(p) => add(p, [...selected])}
            />
            <BucketColumn
              songs={songs}
              selected={selected}
              membership={membership}
              checking={checking}
              onSongClick={onSongClick}
              onSelectAll={() => setSelected(new Set(songs.map((s) => s.uri)))}
              onBox={(uris, additive) => setSelected((prev) => new Set([...(additive ? prev : []), ...uris]))}
              onSelectNone={() => setSelected(new Set())}
            />
          </div>
        </div>

        <DragOverlay dropAnimation={null}>
          {dragging && <DragCard songs={songs.filter((s) => dragging.includes(s.uri))} />}
        </DragOverlay>
      </DndContext>
    </div>,
    document.body,
  )
}

function PlaylistColumn({
  playlists,
  error,
  contents,
  active,
  dragging,
  checking,
  failed,
  bucketUris,
  onAdd,
}: {
  playlists: Playlist[] | null
  error: string | null
  contents: Contents
  active: string[]
  dragging: boolean
  checking: { done: number; total: number } | null
  failed: number
  bucketUris: Set<string>
  onAdd: (p: Playlist) => void
}) {
  const [filter, setFilter] = useState('')
  const [expanded, setExpanded] = useState<string | null>(null)
  const locks = useLocks()
  const shown = playlists?.filter((p) => p.name.toLowerCase().includes(filter.trim().toLowerCase()))

  return (
    <section className="flex min-h-0 flex-col border-white/10 md:border-r">
      <div className="space-y-2 px-4 pt-4 pb-2">
        <h3 className="text-xs uppercase tracking-[0.2em] text-white/45">Your playlists</h3>
        <input
          value={filter}
          onChange={(e) => setFilter(e.target.value)}
          placeholder="Find a playlist"
          className="w-full rounded-lg bg-white/10 px-3 py-2 text-sm placeholder:text-white/40 focus:outline-none"
        />
        <p className="h-4 text-xs text-white/40">
          {checking
            ? `Checking what's in your playlists… ${checking.done} / ${checking.total}`
            : failed
              ? `Couldn't check ${failed} playlist${failed > 1 ? 's' : ''} (Spotify busy); duplicates there aren't detected.`
              : ''}
        </p>
      </div>
      <ul className="min-h-0 flex-1 space-y-1 overflow-y-auto px-2 pb-3">
        {error ? (
          <p className="px-2 text-sm text-white/60">{error}</p>
        ) : !shown ? (
          <p className="px-2 text-sm text-white/40">Loading…</p>
        ) : (
          shown.map((p) => (
            <PlaylistRow
              key={p.id}
              playlist={p}
              locked={locks.has(p.id) || hasMixTag(p.description)}
              content={contents.get(p.id)}
              active={active}
              dragging={dragging}
              expanded={expanded === p.id}
              bucketUris={bucketUris}
              onToggle={() => setExpanded((e) => (e === p.id ? null : p.id))}
              onAdd={() => onAdd(p)}
            />
          ))
        )}
      </ul>
    </section>
  )
}

function PlaylistRow({
  playlist,
  locked,
  content,
  active,
  dragging,
  expanded,
  bucketUris,
  onToggle,
  onAdd,
}: {
  playlist: Playlist
  locked: boolean // songs can't be added
  content: Contents extends Map<string, infer V> ? V | undefined : never
  active: string[]
  dragging: boolean
  expanded: boolean
  bucketUris: Set<string>
  onToggle: () => void
  onAdd: () => void
}) {
  const { setNodeRef, isOver } = useDroppable({ id: `pl:${playlist.id}`, disabled: locked })
  const already = content ? active.filter((uri) => content.uris.has(uri)).length : 0
  const missing = active.length - already

  // What adding the active songs here would do.
  let status: React.ReactNode = null
  if (active.length && content) {
    status =
      missing === 0 ? (
        <span className="text-white/60">✓ {active.length > 1 ? 'all here' : 'already here'}</span>
      ) : already ? (
        <span className="text-white/60">
          {already} of {active.length} here
        </span>
      ) : null
  }

  return (
    <li>
      <div
        ref={setNodeRef}
        className={`group flex items-center gap-3 rounded-lg px-2 py-2 transition ${locked ? 'opacity-50 ' : ''}${
          isOver ? 'glass-hover bg-white/15 ring-2 ring-white/60' : dragging ? 'ring-1 ring-white/10' : 'hover:bg-white/5'
        }`}
      >
        {playlist.images?.at(-1)?.url ? (
          <img src={playlist.images.at(-1)!.url} alt="" className="size-11 shrink-0 rounded object-cover" />
        ) : (
          <span className="grid size-11 shrink-0 place-items-center rounded bg-white/10 text-white/30">♪</span>
        )}
        <button onClick={onToggle} className="min-w-0 flex-1 text-left" aria-expanded={expanded}>
          <span className="block truncate font-medium">{playlist.name}</span>
          <span className="block truncate text-xs text-white/45">
            {isOver
              ? missing === 0
                ? 'All already here'
                : `Add ${missing}${already ? ` · ${already} already here` : ''}`
              : locked
                ? '🔒 Locked'
                : content
                  ? `${content.songs.length} song${content.songs.length === 1 ? '' : 's'}`
                  : '…'}
          </span>
        </button>
        <span className="shrink-0 text-xs">{!isOver && status}</span>
        {active.length > 0 && !dragging && missing > 0 && !locked && (
          <button
            onClick={onAdd}
            className="shrink-0 rounded-full bg-white/15 px-3 py-1 text-xs font-medium opacity-0 transition group-hover:opacity-100 hover:bg-white/25 focus-visible:opacity-100"
          >
            Add {missing}
          </button>
        )}
      </div>

      {/* The playlist's songs, with those also in the bucket marked. */}
      {expanded && (
        <ol className="mt-1 mb-2 ml-[3.75rem] max-h-64 space-y-0.5 overflow-y-auto border-l border-white/10 pl-3 text-sm">
          {!content ? (
            <li className="text-white/40">Loading…</li>
          ) : content.songs.length === 0 ? (
            <li className="text-white/40">Empty playlist</li>
          ) : (
            content.songs.map((s, i) => {
              const inBucket = bucketUris.has(s.uri)
              const isActive = active.includes(s.uri)
              return (
                <li key={`${s.uri}-${i}`} className={`flex gap-2 truncate ${isActive ? 'text-white' : inBucket ? 'text-white/85' : 'text-white/45'}`}>
                  <span className="w-5 shrink-0 text-right text-xs tabular-nums text-white/30">{i + 1}</span>
                  <span className="truncate">
                    {withoutFeatures(s.name)}
                    {inBucket && <span className="ml-1.5 text-xs text-white/50">{isActive ? '● selected' : '● in bucket'}</span>}
                  </span>
                </li>
              )
            })
          )}
        </ol>
      )}
    </li>
  )
}

// A selection box in the bucket list: press anywhere in it and drag (songs
// themselves drag only after a hold). Every song the box touches is
// selected; Ctrl or Shift adds to the selection. Scrolls at the list's edges.
function useBoxSelect(onBox: (uris: string[], additive: boolean) => void) {
  const listRef = useRef<HTMLUListElement>(null)
  const [rect, setRect] = useState<{ left: number; top: number; width: number; height: number } | null>(null)
  const justEnded = useRef(false)

  function onPointerDown(e: React.PointerEvent) {
    const list = listRef.current
    if (!list || e.pointerType !== 'mouse' || e.button !== 0) return
    if ((e.target as HTMLElement).closest('button, a, input')) return
    const additive = e.ctrlKey || e.metaKey || e.shiftKey
    // In the list's own coordinates (its content scrolls).
    const at = (x: number, y: number) => {
      const r = list.getBoundingClientRect()
      return { x: x - r.left + list.scrollLeft, y: y - r.top + list.scrollTop }
    }
    const start = at(e.clientX, e.clientY)
    const startedAt = { x: e.clientX, y: e.clientY }
    let pointer = startedAt
    let active = false

    const update = () => {
      const p = at(pointer.x, pointer.y)
      const box = { left: Math.min(start.x, p.x), top: Math.min(start.y, p.y), right: Math.max(start.x, p.x), bottom: Math.max(start.y, p.y) }
      setRect({ left: box.left, top: box.top, width: box.right - box.left, height: box.bottom - box.top })
      const listBox = list.getBoundingClientRect()
      const hits = [...list.querySelectorAll<HTMLElement>('[data-uri]')]
        .filter((row) => {
          const r = row.getBoundingClientRect()
          const top = r.top - listBox.top + list.scrollTop
          return top < box.bottom && top + r.height > box.top
        })
        .map((row) => row.dataset.uri!)
      onBox(hits, additive)
    }
    const scroller = window.setInterval(() => {
      if (!active) return
      const r = list.getBoundingClientRect()
      const dy = pointer.y < r.top + 40 ? -12 : pointer.y > r.bottom - 40 ? 12 : 0
      if (dy) {
        list.scrollTop += dy
        update()
      }
    }, 16)
    const onMove = (ev: PointerEvent) => {
      pointer = { x: ev.clientX, y: ev.clientY }
      // Moving right away draws a box; a hold first means a song is being dragged.
      if (!active && Math.hypot(ev.clientX - startedAt.x, ev.clientY - startedAt.y) > 6) active = true
      if (active) update()
    }
    const onUp = () => {
      window.clearInterval(scroller)
      document.removeEventListener('pointermove', onMove)
      document.removeEventListener('pointerup', onUp)
      document.removeEventListener('pointercancel', onUp)
      if (active) {
        justEnded.current = true
        setTimeout(() => (justEnded.current = false))
      }
      setRect(null)
    }
    const holdCheck = window.setTimeout(() => {
      if (!active) onUp() // held still: the song drag takes over
    }, 240)
    document.addEventListener('pointermove', onMove)
    document.addEventListener('pointerup', () => window.clearTimeout(holdCheck), { once: true })
    document.addEventListener('pointerup', onUp)
    document.addEventListener('pointercancel', onUp)
  }

  // The click that ends a box isn't a click on a song.
  const swallowClick = (e: React.MouseEvent) => {
    if (!justEnded.current) return
    e.preventDefault()
    e.stopPropagation()
  }
  return { listRef, rect, onPointerDown, swallowClick }
}

function BucketColumn({
  songs,
  selected,
  membership,
  checking,
  onSongClick,
  onSelectAll,
  onSelectNone,
  onBox,
}: {
  songs: BucketSong[]
  selected: Set<string>
  membership: Map<string, Playlist[]>
  checking: boolean
  onSongClick: (e: React.MouseEvent, uri: string) => void
  onSelectAll: () => void
  onSelectNone: () => void
  onBox: (uris: string[], additive: boolean) => void // songs inside a selection box
}) {
  const box = useBoxSelect(onBox)
  return (
    <section className="flex min-h-0 flex-col">
      <div className="flex items-center justify-between gap-3 px-4 pt-4 pb-2">
        <h3 className="text-xs uppercase tracking-[0.2em] text-white/45">
          In the bucket · {songs.length}
          {selected.size > 0 && ` · ${selected.size} selected`}
        </h3>
        <div className="flex gap-1 text-xs">
          {selected.size > 0 ? (
            <>
              <button onClick={() => selected.forEach(removeFromBucket)} className="rounded-full px-2.5 py-1 text-white/60 transition hover:bg-white/10 hover:text-white">
                Remove from bucket
              </button>
              <button onClick={onSelectNone} className="rounded-full px-2.5 py-1 text-white/60 transition hover:bg-white/10 hover:text-white">
                Deselect
              </button>
            </>
          ) : (
            <>
              <button onClick={onSelectAll} className="rounded-full px-2.5 py-1 text-white/60 transition hover:bg-white/10 hover:text-white">
                Select all
              </button>
              <button onClick={clearBucket} className="rounded-full px-2.5 py-1 text-white/60 transition hover:bg-white/10 hover:text-white">
                Empty bucket
              </button>
            </>
          )}
        </div>
      </div>
      <ul
        ref={box.listRef}
        onPointerDown={box.onPointerDown}
        onClickCapture={box.swallowClick}
        className="relative min-h-0 flex-1 space-y-0.5 overflow-y-auto px-2 pb-3 select-none"
      >
        {box.rect && <span aria-hidden className="pointer-events-none absolute z-10 rounded-sm border border-white/60 bg-white/10" style={box.rect} />}
        {songs.length === 0 ? (
          <p className="px-2 py-8 text-center text-sm text-white/45">
            The bucket is empty. Right-click songs anywhere and choose “Add to bucket”.
          </p>
        ) : (
          songs.map((s) => (
            <BucketRow
              key={s.uri}
              song={s}
              selected={selected.has(s.uri)}
              inPlaylists={membership.get(s.uri) ?? []}
              checking={checking}
              onClick={(e) => onSongClick(e, s.uri)}
            />
          ))
        )}
      </ul>
    </section>
  )
}

function BucketRow({
  song,
  selected,
  inPlaylists,
  checking,
  onClick,
}: {
  song: BucketSong
  selected: boolean
  inPlaylists: Playlist[]
  checking: boolean
  onClick: (e: React.MouseEvent) => void
}) {
  const { setNodeRef, attributes, listeners, isDragging } = useDraggable({ id: song.uri })
  return (
    <li
      ref={setNodeRef}
      data-uri={song.uri}
      {...attributes}
      {...listeners}
      onClick={onClick}
      onMouseDown={(e) => e.shiftKey && e.preventDefault()}
      className={`group flex cursor-grab items-center gap-3 rounded-lg px-2 py-1.5 outline-none transition-colors active:cursor-grabbing ${
        selected ? 'bg-white/15' : 'hover:bg-white/5'
      } ${isDragging ? 'opacity-40' : ''}`}
    >
      <Cover src={song.image} className="size-11" />
      <span className="min-w-0 flex-1">
        {/* Links don't start a drag (that needs movement) and don't select the row. */}
        <span className="block truncate font-medium" onClick={(e) => e.stopPropagation()}>
          {song.album.id ? (
            <Link to={`/album/${song.album.id}`} state={songState(song.uri)} viewTransition className="transition hover:underline underline-offset-4">
              {withoutFeatures(song.name)}
            </Link>
          ) : (
            withoutFeatures(song.name)
          )}
        </span>
        <span className="block truncate text-sm text-white/50" onClick={(e) => e.stopPropagation()}>
          {song.artists.map((a, i) => (
            <span key={a.id ?? a.name}>
              {i > 0 && ', '}
              <ArtistLink artist={a} />
            </span>
          ))}
        </span>
      </span>
      <span
        className="shrink-0 rounded-full bg-white/10 px-2 py-0.5 text-xs text-white/60"
        title={inPlaylists.length ? `In: ${inPlaylists.map((p) => p.name).join(', ')}` : undefined}
      >
        {inPlaylists.length ? `in ${inPlaylists.length} playlist${inPlaylists.length > 1 ? 's' : ''}` : checking ? '…' : 'in none'}
      </span>
      <button
        onClick={(e) => {
          e.stopPropagation()
          playClimax(song)
        }}
        onPointerDown={(e) => e.stopPropagation()} // not a drag
        title="Play from the chorus"
        aria-label={`Play ${song.name} from the chorus`}
        className="grid size-7 shrink-0 place-items-center rounded-full text-xs text-white/40 opacity-0 transition group-hover:opacity-100 hover:bg-white/10 hover:text-white"
      >
        ▶
      </button>
      <button
        onClick={(e) => {
          e.stopPropagation()
          removeFromBucket(song.uri)
        }}
        onPointerDown={(e) => e.stopPropagation()} // not a drag
        aria-label={`Remove ${song.name} from the bucket`}
        className="grid size-7 shrink-0 place-items-center rounded-full text-white/30 opacity-0 transition group-hover:opacity-100 hover:bg-white/10 hover:text-white"
      >
        ✕
      </button>
    </li>
  )
}

// What follows the pointer while dragging: a little stack of covers.
function DragCard({ songs }: { songs: BucketSong[] }) {
  const [first] = songs
  if (!first) return null
  return (
    <div className="glass flex w-64 cursor-grabbing items-center gap-3 rounded-xl p-2 shadow-2xl">
      <span className="relative size-11 shrink-0">
        {songs.slice(0, 3).map((s, i) => (
          <Cover
            key={s.uri}
            src={s.image}
            className="absolute size-11 shadow-md"
            style={{ transform: `translate(${i * 4}px, ${-i * 4}px) rotate(${i * 4}deg)`, zIndex: 3 - i }}
          />
        ))}
      </span>
      <span className="min-w-0">
        <span className="block truncate font-medium">{songs.length > 1 ? `${songs.length} songs` : withoutFeatures(first.name)}</span>
        <span className="block truncate text-xs text-white/50">Drop on a playlist</span>
      </span>
    </div>
  )
}

function Cover({ src, className, style }: { src?: string; className: string; style?: React.CSSProperties }) {
  return src ? (
    <img src={src} alt="" className={`${className} shrink-0 rounded object-cover`} style={style} />
  ) : (
    <span className={`${className} grid shrink-0 place-items-center rounded bg-white/10 text-white/30`} style={style}>
      ♪
    </span>
  )
}
