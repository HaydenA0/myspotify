import {
  closestCenter,
  DndContext,
  DragOverlay,
  PointerSensor,
  useDraggable,
  useSensor,
  useSensors,
  type DragEndEvent,
  type DragMoveEvent,
  type DragStartEvent,
} from '@dnd-kit/core'
import { restrictToVerticalAxis } from '@dnd-kit/modifiers'
import { arrayMove, rectSortingStrategy, SortableContext, useSortable, verticalListSortingStrategy } from '@dnd-kit/sortable'
import { CSS } from '@dnd-kit/utilities'
import { useCallback, useEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { planSync, type SyncOp } from '../lib/playlistSync'
import { useMarquee } from '../lib/useMarquee'
import { Link, useLocation, useNavigate } from 'react-router'
import { SEARCH_TRACK, songState, type SongLinkState } from '../lib/songLink'
import { useSettings } from '../lib/settings'
import { describeError } from '../auth'
import { Highlight, useSearch } from '../search'
import { addToBucket, useBucket, type BucketSong } from '../lib/bucket'
import { coverColor } from '../lib/color'
import { hasMixTag, isLocked, useLocks } from '../lib/locks'
import { playInContext, playLoop, playNextAsMain, useNowPlaying, type PlayingTrack } from '../lib/player'
import { toast } from '../lib/toast'
import { addToPlaylist, getMe, getMyPlaylists, searchSpotify, type Artist, type Playlist, type Track } from '../spotify'
import AnalyzeWindow from './AnalyzeWindow'
import ArtistLink from './ArtistLink'
import { displayTitle, withoutFeatures } from '../lib/title'

export const artistKey = (a: Artist) => a.id ?? a.name

type Entry = { key: string; track: Track }

// Songs of a playlist or album. Songs can always be selected and added to a
// playlist or the bucket (right-click). With `applyOps` (your own playlists)
// they can also be reordered and removed, with undo/redo (keys listed in Shortcuts.tsx).
// A + under the list (shown on hover); it opens a small song search right
// there, and a picked song goes at the end. It stays open for more.
function AddFromSearch({ have, alwaysShown, onAdd }: { have: Set<string>; alwaysShown: boolean; onAdd: (t: Track) => void }) {
  const [open, setOpen] = useState(false)
  const [query, setQuery] = useState('')
  const [results, setResults] = useState<Track[]>([])
  const [active, setActive] = useState(0)
  const ref = useRef<HTMLDivElement>(null)

  useEffect(() => {
    const q = query.trim()
    if (q.length < 2) return setResults([])
    let cancelled = false
    const timer = setTimeout(() => {
      searchSpotify(q)
        .then((r) => {
          if (cancelled) return
          setResults(r.tracks.slice(0, 6))
          setActive(0)
        })
        .catch((e) => console.error(e))
    }, 300) // spares Spotify a request per key
    return () => {
      cancelled = true
      clearTimeout(timer)
    }
  }, [query])

  // Closes on a click elsewhere.
  useEffect(() => {
    if (!open) return
    const onPointerDown = (e: PointerEvent) => !ref.current?.contains(e.target as Node) && setOpen(false)
    document.addEventListener('pointerdown', onPointerDown)
    return () => document.removeEventListener('pointerdown', onPointerDown)
  }, [open])

  function pick(track: Track | undefined) {
    if (!track) return
    if (have.has(track.uri)) return toast('Already here')
    onAdd(track)
  }

  if (!open) {
    return (
      <div className="group/add mt-1 flex h-12 items-center px-3">
        <button
          onClick={() => setOpen(true)}
          title="Add a song"
          aria-label="Add a song"
          className={`grid size-8 place-items-center rounded-full text-xl leading-none text-white/50 transition hover:bg-white/10 hover:text-white ${
            alwaysShown ? '' : 'opacity-0 group-hover/add:opacity-100 focus-visible:opacity-100'
          }`}
        >
          +
        </button>
      </div>
    )
  }
  return (
    <div ref={ref} data-escapable className="mt-2 max-w-xl rounded-xl bg-white/5 p-2 ring-1 ring-white/10 animate-[fade-in_120ms_ease-out]">
      <input
        autoFocus
        value={query}
        onChange={(e) => setQuery(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === 'Escape') setOpen(false)
          else if (e.key === 'Enter') pick(results[active])
          else if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
            e.preventDefault()
            const step = e.key === 'ArrowDown' ? 1 : -1
            setActive((a) => (results.length ? (a + step + results.length) % results.length : 0))
          }
        }}
        placeholder="Add a song…"
        className="w-full bg-transparent px-2 py-1.5 placeholder:text-white/35 focus:outline-none"
      />
      {results.length > 0 && (
        <ul className="mt-1 space-y-0.5">
          {results.map((t, i) => {
            const here = have.has(t.uri)
            return (
              <li key={t.uri}>
                <button
                  onClick={() => pick(t)}
                  onMouseMove={() => setActive(i)}
                  className={`flex w-full items-center gap-3 rounded-lg px-2 py-1.5 text-left transition-colors ${i === active ? 'bg-white/10' : ''}`}
                >
                  {t.album.images?.at(-1)?.url ? (
                    <img src={t.album.images.at(-1)!.url} alt="" className="size-9 shrink-0 rounded object-cover" />
                  ) : (
                    <span className="grid size-9 shrink-0 place-items-center rounded bg-white/10 text-white/30">♪</span>
                  )}
                  <span className="min-w-0 flex-1">
                    <span className="block truncate text-sm font-medium">{withoutFeatures(t.name)}</span>
                    <span className="block truncate text-xs text-white/50">{t.artists.map((a) => a.name).join(', ')}</span>
                  </span>
                  <span className="shrink-0 text-sm text-white/40">{here ? '✓' : '+'}</span>
                </button>
              </li>
            )
          })}
        </ul>
      )}
    </div>
  )
}

// A small round button at the end of a row, shown while the row is hovered.
// It never selects, plays, drags or draws a box.
function RowButton({ label, onClick, children }: { label: string; onClick: () => void; children: React.ReactNode }) {
  return (
    <button
      onClick={(e) => {
        e.stopPropagation()
        onClick()
      }}
      onDoubleClick={(e) => e.stopPropagation()}
      onPointerDown={(e) => e.stopPropagation()}
      title={label}
      aria-label={label}
      className="grid size-7 shrink-0 place-items-center rounded-full text-lg leading-none text-white/40 opacity-0 transition group-hover:opacity-100 hover:bg-white/15 hover:text-white"
    >
      {children}
    </button>
  )
}

// Drop spot meaning "after the last song" (e.g. in an empty list).
const END = '#end'

export default function TrackList({
  tracks,
  showAlbum,
  cover,
  contextUri,
  applyOps,
  onEditFailed,
  pageActions,
  rowExtra,
  emptyHint,
  selectionActions,
  removeButtons,
  addSearch,
  onPlay,
}: {
  tracks: Track[]
  showAlbum: boolean
  contextUri?: string // spotify:playlist:… / spotify:album:…, for double-click to play
  cover?: string // image for bucket entries when a track has none (album pages)
  applyOps?: (ops: SyncOp[]) => Promise<void>
  onEditFailed?: () => void
  pageActions?: { label: string; onClick: () => void }[] // extra items for the page's right-click menu
  rowExtra?: (track: Track) => React.ReactNode // e.g. a catalogue's +/− at the end of each row
  emptyHint?: React.ReactNode // shown in an empty list you can add to
  selectionActions?: (tracks: Track[]) => { label: string; onClick: () => void }[] // extra right-click items for the selected songs
  removeButtons?: boolean // a − on each row (shown on hover) that takes it out, like Delete
  addSearch?: boolean // a + after the last song (shown on hover) opening a song search to add from
  onPlay?: (index: number, track: PlayingTrack) => void // instead of playing it in contextUri (e.g. a catalogue in the run)
}) {
  const { matches, query } = useSearch()
  const wide = useMediaQuery('(min-width: 1280px)') // xl: room for two song columns
  const twoColumnsOn = useSettings().twoColumns
  const location = useLocation()
  const navigate = useNavigate()
  const [flashing, setFlashing] = useState<string | null>(null) // row key
  // Stable keys (a playlist can contain the same song twice).
  const [entries, setEntries] = useState<Entry[]>([])
  const entriesRef = useRef(entries)
  entriesRef.current = entries
  // What Spotify has once every queued change is sent.
  const remote = useRef<Entry[]>([])
  useEffect(() => {
    const fresh = tracks.map((track, i) => ({ key: `${track.id ?? track.name}#${i}`, track }))
    setEntries(fresh)
    remote.current = fresh
    undoStack.current = []
    redoStack.current = []
  }, [tracks])

  const [selected, setSelected] = useState<Set<string>>(new Set())
  const anchor = useRef<string | null>(null) // where Shift-selection ranges start
  const cursor = useRef<string | null>(null) // where ↑ ↓ move from
  const [error, setError] = useState<string | null>(null)
  const undoStack = useRef<Entry[][]>([])
  const redoStack = useRef<Entry[][]>([])
  // Changes must reach Spotify in order, so they're chained.
  const pending = useRef(Promise.resolve())

  // Editing a filtered list would be confusing, so search turns it off.
  const canEdit = !!applyOps && !query

  // Show `next` now and queue the Spotify operations that produce it.
  const show = useCallback(
    (next: Entry[]) => {
      if (!applyOps) return
      setEntries(next)
      setError(null)
      const toSync = (list: Entry[]) => list.map((e) => ({ key: e.key, uri: e.track.uri }))
      pending.current = pending.current
        .then(async () => {
          await applyOps(planSync(toSync(remote.current), toSync(next)))
          remote.current = next
        })
        .catch((e: Error) => {
          console.error(e)
          // Our order and Spotify's may now differ: reload the real one.
          setError(`Couldn't save that change (${describeError(e)}). Reloaded the playlist.`)
          pending.current = Promise.resolve()
          onEditFailed?.()
        })
    },
    [applyOps, onEditFailed],
  )

  const commit = useCallback(
    (next: Entry[]) => {
      undoStack.current.push(entriesRef.current)
      redoStack.current = []
      show(next)
    },
    [show],
  )

  const undo = useCallback(() => {
    const previous = undoStack.current.pop()
    if (!previous) return
    redoStack.current.push(entriesRef.current)
    show(previous)
  }, [show])

  const redo = useCallback(() => {
    const next = redoStack.current.pop()
    if (!next) return
    undoStack.current.push(entriesRef.current)
    show(next)
  }, [show])

  // Each selected song steps one place, without passing other selected ones.
  const moveSelectionBy = useCallback(
    (step: -1 | 1) => {
      const list = [...entriesRef.current]
      const order = step < 0 ? list.keys() : [...list.keys()].reverse()
      let changed = false
      for (const i of order) {
        const j = i + step
        if (!selected.has(list[i].key) || j < 0 || j >= list.length || selected.has(list[j].key)) continue
        ;[list[i], list[j]] = [list[j], list[i]]
        changed = true
      }
      if (changed) commit(list)
    },
    [selected, commit],
  )

  const moveSelectionToEdge = useCallback(
    (edge: 'top' | 'bottom') => {
      const list = entriesRef.current
      const picked = list.filter((e) => selected.has(e.key))
      const rest = list.filter((e) => !selected.has(e.key))
      commit(edge === 'top' ? [...picked, ...rest] : [...rest, ...picked])
    },
    [selected, commit],
  )

  const removeSelection = useCallback(() => {
    if (selected.size === 0) return
    commit(entriesRef.current.filter((e) => !selected.has(e.key)))
    setSelected(new Set())
  }, [selected, commit])

  function selectRange(fromKey: string | null, toKey: string) {
    const list = entriesRef.current
    const a = Math.max(0, list.findIndex((e) => e.key === fromKey))
    const b = list.findIndex((e) => e.key === toKey)
    const [lo, hi] = a < b ? [a, b] : [b, a]
    setSelected(new Set(list.slice(lo, hi + 1).map((e) => e.key)))
  }

  function onRowClick(e: React.MouseEvent, key: string) {
    // Alt+click: play it as the main queue (not a detour).
    if (e.altKey && (contextUri || onPlay)) {
      e.preventDefault()
      setSelected(new Set([key]))
      anchor.current = cursor.current = key
      playNextAsMain()
      playAt(entriesRef.current.findIndex((x) => x.key === key))
      return
    }
    if (e.shiftKey) {
      selectRange(anchor.current ?? key, key)
    } else if (e.ctrlKey || e.metaKey) {
      setSelected((prev) => {
        const next = new Set(prev)
        if (next.has(key)) next.delete(key)
        else next.add(key)
        return next
      })
      anchor.current = key
    } else {
      setSelected(new Set([key]))
      anchor.current = key
    }
    cursor.current = key
  }

  const [menu, setMenu] = useState<{ x: number; y: number } | null>(null)
  const [pageMenu, setPageMenu] = useState<{ x: number; y: number } | null>(null)
  const [analyzing, setAnalyzing] = useState<Track | null>(null) // the song in the Analyze window

  // "Pull from bucket": a panel of bucket songs to drag into the playlist.
  const bucket = useBucket()
  const [pullOpen, setPullOpen] = useState(false)
  const [pullSelected, setPullSelected] = useState<Set<string>>(new Set())
  const [dropTarget, setDropTarget] = useState<{ key: string; after: boolean } | null>(null)
  const fromBucket = useRef<string[] | null>(null) // URIs being dragged in from the panel
  const listRef = useRef<HTMLOListElement>(null)
  const inPlaylist = new Set(entries.map((e) => e.track.uri))
  useEffect(() => {
    if (!applyOps) setPullOpen(false) // e.g. the playlist was just locked
  }, [applyOps])

  // Right-click on the page outside a song: the page menu (own playlists only).
  const hasPageMenu = !!applyOps || !!pageActions?.length
  useEffect(() => {
    if (!hasPageMenu) return
    const onContextMenu = (e: MouseEvent) => {
      const target = e.target as HTMLElement
      if (target.closest('[data-row], [data-modal], [role="dialog"], [role="menu"], input, textarea, a')) return
      e.preventDefault()
      setPageMenu({ x: e.clientX, y: e.clientY })
    }
    document.addEventListener('contextmenu', onContextMenu)
    return () => document.removeEventListener('contextmenu', onContextMenu)
  }, [hasPageMenu])
  // The playing song, and its cover's color for the row's glow.
  const now = useNowPlaying()
  const [glow, setGlow] = useState('rgb(255 255 255)')
  useEffect(() => {
    if (now.track?.album.image) coverColor(now.track.album.image).then(setGlow)
  }, [now.track?.album.image])

  // The cover's color tints the right-click menu.
  const [accent, setAccent] = useState<string>()
  useEffect(() => {
    if (cover) coverColor(cover).then(setAccent)
  }, [cover])

  // Selected songs in list order.
  const selectedTracks = () => entriesRef.current.filter((e) => selected.has(e.key)).map((e) => e.track)

  async function addSelectionToPlaylist(playlist: Playlist) {
    if (isLocked(playlist)) return toast(`${playlist.name} is locked`)
    const tracks = selectedTracks()
    try {
      const added = await addToPlaylist(playlist.id, tracks)
      const skipped = tracks.length - added
      toast(
        added
          ? `Added ${songCount(added)} to ${playlist.name}${skipped ? ` (${skipped} local file${skipped > 1 ? 's' : ''} skipped)` : ''}`
          : 'Local files can’t be added to playlists',
      )
    } catch (e) {
      console.error(e)
      toast(`Couldn't add to ${playlist.name}: ${describeError(e as Error)}`)
    }
  }

  // Right-click acts on the selection; on a song outside it, selects that song first.
  function onRowContextMenu(e: React.MouseEvent, key: string) {
    e.preventDefault()
    if (!selected.has(key)) {
      setSelected(new Set([key]))
      anchor.current = cursor.current = key
    }
    setMenu({ x: e.clientX, y: e.clientY })
  }
  const rowRefs = useRef(new Map<string, HTMLLIElement>())

  // Plays the song at `index` in this playlist/album (double-click, Enter).
  function playAt(index: number) {
    const entry = entriesRef.current[index]
    if (!entry || (!contextUri && !onPlay)) return
    const track = toPlaying(entry.track)
    if (onPlay) onPlay(index, track)
    else playInContext(contextUri!, index, track)
  }
  function toPlaying(t: Track): PlayingTrack {
    return {
      uri: t.uri,
      name: t.name,
      artists: t.artists,
      album: { id: t.album.id, name: t.album.name, image: t.album.images?.at(-1)?.url ?? cover, imageLarge: t.album.images?.[0]?.url ?? cover },
      duration: t.duration_ms ?? 0,
    }
  }
  const playAtRef = useRef(playAt)
  playAtRef.current = playAt
  const selectedRef = useRef(selected)
  selectedRef.current = selected

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement
      if (target.closest('input, textarea, [contenteditable="true"]')) return
      if (document.querySelector('[data-modal]')) return // a window is open on top
      const mod = e.ctrlKey || e.metaKey
      const key = e.key.toLowerCase()
      const list = entriesRef.current

      if (mod && key === 'z' && !e.shiftKey) return e.preventDefault(), undo()
      if (mod && ((key === 'z' && e.shiftKey) || key === 'y')) return e.preventDefault(), redo()
      if (mod && key === 'a') {
        e.preventDefault()
        return setSelected(new Set(list.map((en) => en.key)))
      }
      if (e.key === 'Escape') return setSelected(new Set()), setPullOpen(false)
      // Enter plays the selected song (the one ↑ ↓ last moved to, else the first selected).
      if (e.key === 'Enter' && !mod && !e.altKey && !e.shiftKey) {
        if (target.closest('button, a, [role="menuitem"]')) return // Enter activates those
        const chosen = selectedRef.current
        const at = chosen.has(cursor.current ?? '')
          ? list.findIndex((en) => en.key === cursor.current)
          : list.findIndex((en) => chosen.has(en.key))
        if (at === -1) return
        e.preventDefault()
        return playAtRef.current(at)
      }
      if ((e.key === 'Delete' || e.key === 'Backspace') && canEdit) return e.preventDefault(), removeSelection()

      if (e.key === 'ArrowUp' || e.key === 'ArrowDown') {
        e.preventDefault()
        const step = e.key === 'ArrowUp' ? -1 : 1
        if (e.altKey) {
          if (canEdit) moveSelectionBy(step)
          return
        }
        const at = list.findIndex((en) => en.key === cursor.current)
        const next = list[at < 0 ? 0 : Math.min(Math.max(at + step, 0), list.length - 1)]
        if (!next) return
        cursor.current = next.key
        if (e.shiftKey) selectRange(anchor.current ?? next.key, next.key)
        else {
          anchor.current = next.key
          setSelected(new Set([next.key]))
        }
        rowRefs.current.get(next.key)?.scrollIntoView({ block: 'nearest', behavior: 'smooth' })
        return
      }
      if (e.altKey && canEdit && (e.key === 'Home' || e.key === 'End')) {
        e.preventDefault()
        moveSelectionToEdge(e.key === 'Home' ? 'top' : 'bottom')
      }
    }
    document.addEventListener('keydown', onKeyDown)
    return () => document.removeEventListener('keydown', onKeyDown)
  }, [applyOps, canEdit, undo, redo, removeSelection, moveSelectionBy, moveSelectionToEdge])

  // Two gestures from the same press: hold a song still for a moment, then
  // drag, to move it; drag right away to draw a selection box instead.
  const sensors = useSensors(useSensor(SongSensor))
  const justDragged = useRef(false)
  const [dragging, setDragging] = useState<string | null>(null)
  const draggingRef = useRef<string | null>(null)
  draggingRef.current = dragging

  const marqueeBase = useRef<Set<string>>(new Set())
  const marquee = useMarquee({
    enabled: true,
    rows: () => rowRefs.current.entries(),
    isBlocked: () => draggingRef.current !== null,
    ignore: isShiftBlockDrag, // that press moves the block instead
    // Ctrl/Shift while drawing adds to the current selection.
    onStart: (additive) => (marqueeBase.current = additive ? new Set(selected) : new Set()),
    onChange: (hits) => setSelected(new Set([...marqueeBase.current, ...hits])),
    onEmptyClick: () => setSelected(new Set()),
  })

  function onDragStart({ active }: DragStartEvent) {
    const id = String(active.id)
    if (id.startsWith('bucket:')) {
      const uri = id.slice('bucket:'.length)
      // Dragging a selected panel song brings the panel selection, in bucket order.
      fromBucket.current = pullSelected.has(uri) ? bucket.filter((s) => pullSelected.has(s.uri)).map((s) => s.uri) : [uri]
    }
    setDragging(id)
  }

  // While dragging in from the bucket, track where the songs would land
  // (on every move: the spot can flip above/below within the same song).
  function onDragMove({ active, over }: DragMoveEvent) {
    if (!fromBucket.current) return
    const dragged = active.rect.current.translated
    // Only while the card is over the song list (not still over the panel).
    const list = listRef.current?.getBoundingClientRect()
    const x = dragged ? dragged.left + dragged.width / 2 : -1
    if (!dragged || !list || x < list.left || x > list.right) return setDropTarget(null)
    if (entriesRef.current.length === 0) return setDropTarget({ key: END, after: true })
    if (!over) return setDropTarget(null)
    const after = dragged.top + dragged.height / 2 > over.rect.top + over.rect.height / 2
    setDropTarget({ key: String(over.id), after })
  }

  function endBucketDrag(over: DragEndEvent['over']) {
    const uris = fromBucket.current ?? []
    const target = dropTarget
    fromBucket.current = null
    setDropTarget(null)
    if (!target || (!over && target.key !== END)) return
    if (!canEdit) {
      toast('Close the search to add songs')
      return
    }
    const songs = bucket.filter((s) => uris.includes(s.uri))
    const addable = songs.filter((s) => !inPlaylist.has(s.uri) && s.uri.startsWith('spotify:track:'))
    const skipped = songs.length - addable.length
    if (addable.length === 0) {
      toast(skipped > 1 ? 'Those are already in this playlist' : 'Already in this playlist')
      return
    }
    insertAt(
      target,
      addable.map((s) => ({ id: s.id, uri: s.uri, name: s.name, type: 'track', album: s.album, artists: s.artists })),
    )
    setPullSelected(new Set())
    if (skipped) toast(`${skipped} skipped (already here or local)`)
  }

  // Puts songs in at a drop spot (before/after a row, or END), selects them.
  function insertAt(target: { key: string; after: boolean }, added: Track[]) {
    const list = entriesRef.current
    const at = target.key === END ? list.length : list.findIndex((e) => e.key === target.key) + (target.after ? 1 : 0)
    const stamp = Date.now()
    const entries: Entry[] = added.map((track, i) => ({ key: `${track.uri}#added-${stamp}-${i}`, track }))
    commit([...list.slice(0, at), ...entries, ...list.slice(at)])
    setSelected(new Set(entries.map((e) => e.key)))
    toast(`Added ${songCount(entries.length)}`)
  }

  // Songs dragged in from the "/" search (a native drag, not dnd-kit's).
  const [searchDrag, setSearchDrag] = useState(false)
  function searchDropSpot(e: React.DragEvent): { key: string; after: boolean } | null {
    const list = entriesRef.current
    if (list.length === 0) return { key: END, after: true }
    // The row under the pointer, or the closest one above it.
    let best: { key: string; after: boolean } | null = null
    for (const entry of list) {
      const r = rowRefs.current.get(entry.key)?.getBoundingClientRect()
      if (!r || e.clientX < r.left || e.clientX > r.right) continue
      if (e.clientY >= r.top && e.clientY <= r.bottom) return { key: entry.key, after: e.clientY > r.top + r.height / 2 }
      if (e.clientY > r.bottom) best = { key: entry.key, after: true }
    }
    return best ?? { key: list[0].key, after: false }
  }
  const searchDropHandlers = canEdit
    ? {
        onDragOver: (e: React.DragEvent) => {
          if (!e.dataTransfer.types.includes(SEARCH_TRACK)) return
          e.preventDefault()
          e.dataTransfer.dropEffect = 'copy'
          setSearchDrag(true)
          setDropTarget(searchDropSpot(e))
        },
        onDragLeave: (e: React.DragEvent) => {
          if (e.currentTarget.contains(e.relatedTarget as Node)) return
          setSearchDrag(false)
          setDropTarget(null)
        },
        onDrop: (e: React.DragEvent) => {
          const raw = e.dataTransfer.getData(SEARCH_TRACK)
          const target = searchDropSpot(e)
          setSearchDrag(false)
          setDropTarget(null)
          if (!raw || !target) return
          e.preventDefault()
          const track = JSON.parse(raw) as Track
          if (inPlaylist.has(track.uri)) return toast('Already here')
          insertAt(target, [track])
        },
      }
    : {}

  function onDragEnd({ active, over }: DragEndEvent) {
    setDragging(null)
    justDragged.current = true
    setTimeout(() => (justDragged.current = false))
    if (fromBucket.current) return endBucketDrag(over)
    if (!over || active.id === over.id) return
    const list = entriesRef.current
    const activeKey = String(active.id)
    const overKey = String(over.id)
    const from = list.findIndex((e) => e.key === activeKey)
    const to = list.findIndex((e) => e.key === overKey)

    // Dragging one of several selected songs carries all of them along.
    if (selected.has(activeKey) && selected.size > 1) {
      if (selected.has(overKey)) return
      const picked = list.filter((e) => selected.has(e.key))
      const rest = list.filter((e) => !selected.has(e.key))
      const at = rest.findIndex((e) => e.key === overKey) + (from < to ? 1 : 0)
      commit([...rest.slice(0, at), ...picked, ...rest.slice(at)])
    } else {
      setSelected(new Set([activeKey]))
      anchor.current = cursor.current = activeKey
      commit(arrayMove(list, from, to))
    }
  }

  // Arrived from a link to one of these songs: scroll to it and flash it.
  // Once per visit (location.key), as soon as the songs are there.
  const highlight = (location.state as SongLinkState | null)?.highlight
  const flashedFor = useRef<string | null>(null)
  useEffect(() => {
    if (!highlight || flashedFor.current === location.key) return
    const entry = entries.find((e) => e.track.uri === highlight)
    if (!entry) return
    flashedFor.current = location.key
    setFlashing(entry.key)
    // Selected too, so Enter plays it.
    setSelected(new Set([entry.key]))
    anchor.current = cursor.current = entry.key
    // After the page transition has settled.
    const scroll = setTimeout(() => rowRefs.current.get(entry.key)?.scrollIntoView({ block: 'center', behavior: 'smooth' }), 150)
    const done = setTimeout(() => setFlashing(null), 2000)
    return () => {
      clearTimeout(scroll)
      clearTimeout(done)
    }
  }, [highlight, location.key, entries])

  if (tracks.length === 0 && entries.length === 0 && !applyOps) {
    return <p className="text-center text-white/50">No songs here.</p>
  }
  // Keep each song's position in the full list, so numbers don't shift.
  const shown = entries
    .map((entry, i) => ({ entry, i }))
    .filter(({ entry: { track: t } }) => matches(t.name, t.album.name, ...t.artists.map((a) => a.name)))
  const carried = dragging && selected.has(dragging) ? selected.size - 1 : 0
  const twoColumns = wide && twoColumnsOn && shown.length >= 6
  // Whether the selection is one unbroken run (Shift+drag can then move it).
  const selectedAt = entries.flatMap((e, i) => (selected.has(e.key) ? [i] : []))
  const contiguous = selectedAt.length > 0 && selectedAt[selectedAt.length - 1] - selectedAt[0] + 1 === selectedAt.length

  return (
    <>
      {error && <p className="mb-3 px-3 text-sm text-white/60">{error}</p>}
      {shown.length === 0 && !(entries.length === 0 && canEdit) ? (
        <p className="px-3 text-white/50">{entries.length === 0 ? 'No songs here.' : 'No matching songs.'}</p>
      ) : (
        <DndContext
          sensors={sensors}
          collisionDetection={closestCenter}
          // Reordering stays vertical; songs from the bucket panel move freely.
          // In two columns, songs can move across, so no axis lock there.
          modifiers={dragging?.startsWith('bucket:') || twoColumns ? [] : [restrictToVerticalAxis]}
          onDragStart={onDragStart}
          onDragMove={onDragMove}
          onDragCancel={() => {
            setDragging(null)
            fromBucket.current = null
            setDropTarget(null)
          }}
          onDragEnd={onDragEnd}
        >
          <SortableContext items={shown.map(({ entry }) => entry.key)} strategy={twoColumns ? rectSortingStrategy : verticalListSortingStrategy}>
            {/* Swallow the click that ends a drag or a box, so it doesn't follow a link. */}
            <ol
              ref={listRef}
              {...searchDropHandlers}
              data-contiguous={contiguous}
              // Two columns on wide screens, read down the left then the right.
              style={{
                ['--glow' as string]: glow,
                ...(twoColumns && { gridTemplateRows: `repeat(${Math.ceil(shown.length / 2)}, auto)` }),
              }}
              className={`song-colors select-none ${twoColumns ? 'grid grid-flow-col grid-cols-2 gap-x-6' : ''} ${
                entries.length === 0 ? `min-h-48 rounded-xl border border-dashed transition ${searchDrag || dropTarget ? 'border-white/50 bg-white/5' : 'border-white/15'}` : ''
              }`}
              onClickCapture={(e) => {
                if (justDragged.current || marquee.justEnded.current) {
                  e.preventDefault()
                  e.stopPropagation()
                }
              }}
            >
              {entries.length === 0 && (
                <li className="grid min-h-48 place-items-center px-6 text-center text-sm text-white/45">{emptyHint ?? 'Drag songs here'}</li>
              )}
              {shown.map(({ entry, i }) => (
                <Row
                  key={entry.key}
                  entry={entry}
                  position={i + 1}
                  showAlbum={showAlbum}
                  draggable={canEdit}
                  selected={selected.has(entry.key)}
                  carried={entry.key === dragging ? carried : 0}
                  dropLine={dropTarget?.key === entry.key ? (dropTarget.after ? 'after' : 'before') : null}
                  nowPlaying={entry.track.uri === now.track?.uri ? (now.paused ? 'paused' : 'playing') : null}
                  flash={entry.key === flashing}
                  extra={
                    <>
                      {rowExtra?.(entry.track)}
                      {removeButtons && canEdit && (
                        <RowButton label="Remove" onClick={() => commit(entriesRef.current.filter((x) => x.key !== entry.key))}>
                          −
                        </RowButton>
                      )}
                    </>
                  }
                  onClick={(e) => onRowClick(e, entry.key)}
                  onDoubleClick={contextUri || onPlay ? () => playAt(i) : undefined}
                  onContextMenu={(e) => onRowContextMenu(e, entry.key)}
                  rowRef={(el) => {
                    if (el) rowRefs.current.set(entry.key, el)
                    else rowRefs.current.delete(entry.key)
                  }}
                />
              ))}
            </ol>
          </SortableContext>
          {addSearch && canEdit && (
            <AddFromSearch
              have={inPlaylist}
              alwaysShown={entries.length === 0}
              onAdd={(track) => insertAt({ key: END, after: true }, [track])}
            />
          )}
          {pullOpen && (
            <BucketPanel
              songs={bucket}
              inPlaylist={inPlaylist}
              selected={pullSelected}
              setSelected={setPullSelected}
              onClose={() => setPullOpen(false)}
            />
          )}
          <DragOverlay dropAnimation={null}>
            {dragging?.startsWith('bucket:') && fromBucket.current && (
              <BucketDragCard songs={bucket.filter((s) => fromBucket.current!.includes(s.uri))} />
            )}
          </DragOverlay>
        </DndContext>
      )}

      {pageMenu && (
        <PageMenu
          x={pageMenu.x}
          y={pageMenu.y}
          bucketCount={bucket.length}
          onClose={() => setPageMenu(null)}
          onPull={applyOps ? () => setPullOpen(true) : undefined}
          actions={pageActions ?? []}
        />
      )}

      {menu && (
        <SelectionMenu
          x={menu.x}
          y={menu.y}
          accent={accent}
          count={selected.size}
          onClose={() => setMenu(null)}
          onAddToPlaylist={addSelectionToPlaylist}
          onAddToBucket={() => {
            const added = addToBucket(selectedTracks(), cover)
            toast(added ? `Added ${songCount(added)} to the bucket` : 'Already in the bucket')
          }}
          onRemove={canEdit ? removeSelection : undefined}
          onPullFromBucket={canEdit && bucket.length ? () => setPullOpen(true) : undefined}
          onAnalyze={() => setAnalyzing(selectedTracks()[0] ?? null)}
          onLoop={selected.size >= 2 ? () => playLoop(selectedTracks().map(toPlaying)) : undefined}
          onPlayAsMain={(() => {
            if (selected.size !== 1 || (!contextUri && !onPlay)) return undefined
            const index = entriesRef.current.findIndex((x) => selected.has(x.key))
            return () => {
              playNextAsMain()
              playAt(index)
            }
          })()}
          extra={selectionActions?.(selectedTracks())}
          // Not on album pages (that's where you are). The song is pointed out there.
          onGoToAlbum={(() => {
            const t = selectedTracks()[0]
            if (!showAlbum || selected.size !== 1 || !t?.album.id) return undefined
            return () => navigate(`/album/${t.album.id}`, { viewTransition: true, state: songState(t.uri) })
          })()}
        />
      )}
      {marquee.box &&
        createPortal(
          <div
            className="pointer-events-none absolute z-50 rounded-sm border border-white/60 bg-white/10"
            style={marquee.box}
          />,
          document.body,
        )}
      {analyzing && <AnalyzeWindow track={analyzing} cover={cover} onClose={() => setAnalyzing(null)} />}
    </>
  )
}

// A soft halo in the playing song's cover color (--glow, set on the list);
// just a faint tint while paused. A selected row keeps its selection color.
function glowStyle(state: 'playing' | 'paused', selected: boolean): React.CSSProperties {
  const tint = selected ? {} : { backgroundColor: `color-mix(in srgb, var(--glow) ${state === 'playing' ? 12 : 7}%, transparent)` }
  return state === 'playing'
    ? {
        ...tint,
        boxShadow:
          'inset 0 0 0 1px color-mix(in srgb, var(--glow) 30%, transparent), 0 0 24px -6px color-mix(in srgb, var(--glow) 55%, transparent)',
      }
    : tint
}

function Row({
  entry: { key, track: t },
  position,
  showAlbum,
  draggable,
  selected,
  carried,
  dropLine,
  nowPlaying,
  flash,
  extra,
  onClick,
  onDoubleClick,
  onContextMenu,
  rowRef,
}: {
  entry: Entry
  position: number
  showAlbum: boolean
  draggable: boolean
  selected: boolean
  carried: number // other selected songs moving along with this one
  dropLine: 'before' | 'after' | null // where songs from the bucket would land
  nowPlaying: 'playing' | 'paused' | null // this is the song playing right now
  flash: boolean // pointed out after a link to it
  extra?: React.ReactNode // at the end of the row
  onClick: (e: React.MouseEvent) => void
  onDoubleClick?: () => void
  onContextMenu: (e: React.MouseEvent) => void
  rowRef: (el: HTMLLIElement | null) => void
}) {
  const { attributes, listeners, setNodeRef, transform, transition, isDragging } = useSortable({
    id: key,
    disabled: !draggable,
  })

  return (
    <li
      ref={(el) => {
        setNodeRef(el)
        rowRef(el)
      }}
      style={{
        transform: CSS.Translate.toString(transform),
        // Moving (dnd-kit's); the glow's halo fades with the song change, the
        // background stays quick (it's also the hover highlight).
        transition: [transition, 'background-color 150ms', 'box-shadow var(--song-transition, 500ms)'].filter(Boolean).join(', '),
        ...(nowPlaying && !isDragging && glowStyle(nowPlaying, selected)),
      }}
      {...attributes}
      {...listeners}
      data-row
      data-selected={selected}
      tabIndex={-1} // selection is handled by our own shortcuts
      onClick={onClick}
      onDoubleClick={onDoubleClick}
      onContextMenu={onContextMenu}
      onMouseDown={(e) => e.shiftKey && e.preventDefault()} // no text selection on Shift+click
      className={`group relative flex items-center gap-4 rounded-md px-3 py-2 outline-none ${
        isDragging
          ? 'z-10 bg-white/20 shadow-2xl shadow-black/60 backdrop-blur-md'
          : selected
            ? 'bg-white/15'
            : 'transition-colors hover:bg-white/10'
      } ${isDragging ? 'cursor-grabbing' : ''} ${flash ? 'animate-[song-flash_2s_ease-out]' : ''}`}
    >
      <span className="w-6 shrink-0 text-right text-sm tabular-nums text-white/40 group-hover:text-white/70">
        {position}
      </span>
      {dropLine && (
        <span
          aria-hidden
          className={`pointer-events-none absolute right-2 left-2 h-0.5 rounded-full bg-white shadow-[0_0_8px_white] ${
            dropLine === 'before' ? '-top-px' : '-bottom-px'
          }`}
        />
      )}
      {carried > 0 && (
        <span className="absolute -top-2 -right-2 rounded-full bg-white px-2 py-0.5 text-xs font-bold text-black shadow">
          +{carried}
        </span>
      )}
      <div className="min-w-0 flex-1">
        <p
          className="truncate font-medium text-white/90 group-hover:text-white"
          style={nowPlaying ? { color: 'color-mix(in srgb, var(--glow) 40%, white)' } : undefined}
        >
          <Highlight text={displayTitle(t.name).title} />
          {/* Version words (REMIX, LIVE…) as small tags instead of in the title. */}
          {displayTitle(t.name).tags.map((tag) => (
            <span key={tag} className="ml-2 rounded bg-white/10 px-1.5 py-px align-[0.1em] text-[10px] font-bold tracking-[0.15em] text-white/55">
              {tag}
            </span>
          ))}
        </p>
        <p className="truncate text-sm text-white/50"><ArtistLine track={t} /></p>
      </div>
      {showAlbum &&
        (t.album.id ? (
          <Link
            to={`/album/${t.album.id}`}
            state={songState(t.uri)}
            viewTransition
            className="min-w-0 max-w-[40%] truncate text-right text-sm text-white/50 transition hover:text-white hover:underline underline-offset-4"
          >
            <Highlight text={t.album.name} />
          </Link>
        ) : (
          <span className="min-w-0 max-w-[40%] truncate text-right text-sm text-white/50"><Highlight text={t.album.name} /></span>
        ))}
      {extra}
    </li>
  )
}

// "Main Artist" or "Main Artist (feat. Second, Third)", each name a link.
function ArtistLine({ track }: { track: Track }) {
  const [main, ...featured] = track.artists
  if (!main) return null
  return (
    <>
      <ArtistLink artist={main} />
      {featured.length > 0 && (
        <>
          {' (feat. '}
          {featured.map((a, i) => (
            <span key={artistKey(a)}>
              {i > 0 && ', '}
              <ArtistLink artist={a} />
            </span>
          ))}
          {')'}
        </>
      )}
    </>
  )
}

// How a press turns into a drag: bucket-panel songs and Shift+drag on a
// selected, unbroken run start right away; any other song needs a short hold
// (so a plain press-and-move draws a selection box instead). One sensor that
// picks per press, because dnd-kit only routes a press to one sensor per item.
const isBucketItem = (e: PointerEvent) => !!(e.target as Element).closest('[data-bucket-item]')
export const isShiftBlockDrag = (e: PointerEvent) => {
  const row = (e.target as Element).closest<HTMLElement>('[data-row]')
  return e.shiftKey && row?.dataset.selected === 'true' && row.closest<HTMLElement>('ol')?.dataset.contiguous === 'true'
}
class SongSensor extends PointerSensor {
  constructor(props: ConstructorParameters<typeof PointerSensor>[0]) {
    const e = props.event as PointerEvent
    const immediate = isBucketItem(e) || isShiftBlockDrag(e)
    super({
      ...props,
      options: { ...props.options, activationConstraint: immediate ? { distance: 4 } : { delay: 250, tolerance: 5 } },
    })
  }
}

// The bucket's songs beside the playlist, to drag in at a chosen spot.
function BucketPanel({
  songs,
  inPlaylist,
  selected,
  setSelected,
  onClose,
}: {
  songs: BucketSong[]
  inPlaylist: Set<string>
  selected: Set<string>
  setSelected: (s: Set<string>) => void
  onClose: () => void
}) {
  return createPortal(
    <aside
      data-no-marquee
      data-escapable
      aria-label="Bucket"
      className="glass fixed top-20 bottom-6 left-4 z-40 flex w-72 flex-col overflow-hidden rounded-2xl animate-[fade-in_150ms_ease-out] sm:left-6"
    >
      <div className="flex items-start justify-between gap-2 border-b border-white/10 px-4 py-3">
        <div>
          <p className="font-bold">From the bucket</p>
          <p className="text-xs text-white/50">Drag songs into the playlist. Ctrl+click picks several.</p>
        </div>
        <button
          onClick={onClose}
          aria-label="Close"
          className="grid size-7 shrink-0 place-items-center rounded-full text-white/50 transition hover:bg-white/10 hover:text-white"
        >
          ✕
        </button>
      </div>
      <ul className="min-h-0 flex-1 space-y-0.5 overflow-y-auto p-2 select-none">
        {songs.length === 0 ? (
          <p className="px-2 py-6 text-center text-sm text-white/45">The bucket is empty.</p>
        ) : (
          songs.map((s) => (
            <PanelSong
              key={s.uri}
              song={s}
              here={inPlaylist.has(s.uri)}
              selected={selected.has(s.uri)}
              onClick={(e) => {
                const next = new Set(e.ctrlKey || e.metaKey ? selected : [])
                if (selected.has(s.uri) && (e.ctrlKey || e.metaKey)) next.delete(s.uri)
                else next.add(s.uri)
                setSelected(next)
              }}
            />
          ))
        )}
      </ul>
    </aside>,
    document.body,
  )
}

function PanelSong({
  song,
  here,
  selected,
  onClick,
}: {
  song: BucketSong
  here: boolean
  selected: boolean
  onClick: (e: React.MouseEvent) => void
}) {
  const { setNodeRef, attributes, listeners, isDragging } = useDraggable({ id: `bucket:${song.uri}` })
  return (
    <li
      ref={setNodeRef}
      {...attributes}
      {...listeners}
      data-bucket-item
      onClick={onClick}
      className={`flex cursor-grab items-center gap-2.5 rounded-lg px-2 py-1.5 outline-none active:cursor-grabbing ${
        selected ? 'bg-white/15' : 'hover:bg-white/5'
      } ${isDragging ? 'opacity-40' : ''} ${here ? 'opacity-50' : ''}`}
    >
      {song.image ? (
        <img src={song.image} alt="" className="size-9 shrink-0 rounded object-cover" />
      ) : (
        <span className="grid size-9 shrink-0 place-items-center rounded bg-white/10 text-white/30">♪</span>
      )}
      <span className="min-w-0 flex-1">
        <span className="block truncate text-sm font-medium">{withoutFeatures(song.name)}</span>
        <span className="block truncate text-xs text-white/50">
          {here ? 'In this playlist' : song.artists.map((a) => a.name).join(', ')}
        </span>
      </span>
    </li>
  )
}

function BucketDragCard({ songs }: { songs: BucketSong[] }) {
  const [first] = songs
  if (!first) return null
  return (
    <div className="glass flex w-60 cursor-grabbing items-center gap-3 rounded-xl p-2 shadow-2xl">
      {first.image ? (
        <img src={first.image} alt="" className="size-10 shrink-0 rounded object-cover" />
      ) : (
        <span className="grid size-10 shrink-0 place-items-center rounded bg-white/10">♪</span>
      )}
      <span className="min-w-0">
        <span className="block truncate text-sm font-medium">{songs.length > 1 ? `${songs.length} songs` : withoutFeatures(first.name)}</span>
        <span className="block truncate text-xs text-white/50">Drop between two songs</span>
      </span>
    </div>
  )
}

// Right-click menu for the page itself (not on a song).
function PageMenu({
  x,
  y,
  bucketCount,
  onClose,
  onPull,
  actions,
}: {
  x: number
  y: number
  bucketCount: number
  onClose: () => void
  onPull?: () => void // missing when the playlist can't be edited (e.g. locked)
  actions: { label: string; onClick: () => void }[]
}) {
  const ref = useRef<HTMLDivElement>(null)
  useEffect(() => {
    const close = (e?: Event) => !(e && ref.current?.contains(e.target as Node)) && onClose()
    const onKeyDown = (e: KeyboardEvent) => e.key === 'Escape' && onClose()
    document.addEventListener('pointerdown', close)
    document.addEventListener('keydown', onKeyDown)
    const onScroll = () => onClose()
    window.addEventListener('scroll', onScroll, { passive: true })
    return () => {
      document.removeEventListener('pointerdown', close)
      document.removeEventListener('keydown', onKeyDown)
      window.removeEventListener('scroll', onScroll)
    }
  }, [onClose])

  return createPortal(
    <div
      ref={ref}
      role="menu"
      className="glass fixed z-50 min-w-48 rounded-lg p-1 animate-[fade-in_100ms_ease-out]"
      style={{ left: Math.min(x, window.innerWidth - 210), top: Math.min(y, window.innerHeight - 140) }}
    >
      {onPull &&
        (bucketCount > 0 ? (
          <button
            role="menuitem"
            className="glass-hover block w-full rounded px-3 py-1.5 text-left text-sm font-medium transition"
            onClick={() => (onPull(), onClose())}
          >
            Pull from bucket <span className="text-white/45">({bucketCount})</span>
          </button>
        ) : (
          <p className="px-3 py-1.5 text-sm text-white/45">The bucket is empty</p>
        ))}
      {actions.map((a) => (
        <button
          key={a.label}
          role="menuitem"
          className="glass-hover block w-full rounded px-3 py-1.5 text-left text-sm font-medium transition"
          onClick={() => (a.onClick(), onClose())}
        >
          {a.label}
        </button>
      ))}
    </div>,
    document.body,
  )
}

const songCount = (n: number) => `${n} song${n === 1 ? '' : 's'}`

// Right-click menu for the selected songs, kept inside the window.
function SelectionMenu({
  x,
  y,
  accent,
  count,
  onClose,
  onAddToPlaylist,
  onAddToBucket,
  onRemove,
  onPullFromBucket,
  onAnalyze,
  onGoToAlbum,
  onPlayAsMain,
  onLoop,
  extra,
}: {
  x: number
  y: number
  accent?: string // tints the glass
  count: number
  onClose: () => void
  onAddToPlaylist: (playlist: Playlist) => void
  onAddToBucket: () => void
  onRemove?: () => void // only on your own playlists
  onPullFromBucket?: () => void
  onAnalyze: () => void
  onGoToAlbum?: () => void // one song, outside its album
  onPlayAsMain?: () => void // one song: play it as the main queue (Alt+click)
  onLoop?: () => void // several songs: play just them, over and over
  extra?: { label: string; onClick: () => void }[]
}) {
  const ref = useRef<HTMLDivElement>(null)
  const [pos, setPos] = useState({ left: x, top: y })
  const [picking, setPicking] = useState(false)

  useEffect(() => {
    const el = ref.current
    if (el) {
      const { width, height } = el.getBoundingClientRect()
      setPos({ left: Math.min(x, window.innerWidth - width - 8), top: Math.min(y, window.innerHeight - height - 8) })
    }
    const onPointerDown = (e: PointerEvent) => !el?.contains(e.target as Node) && onClose()
    const onKeyDown = (e: KeyboardEvent) => e.key === 'Escape' && onClose()
    document.addEventListener('pointerdown', onPointerDown)
    document.addEventListener('keydown', onKeyDown)
    window.addEventListener('scroll', onClose, { passive: true })
    window.addEventListener('resize', onClose)
    return () => {
      document.removeEventListener('pointerdown', onPointerDown)
      document.removeEventListener('keydown', onKeyDown)
      window.removeEventListener('scroll', onClose)
      window.removeEventListener('resize', onClose)
    }
  }, [x, y, onClose])

  const item = 'glass-hover block w-full rounded px-3 py-1.5 text-left text-sm font-medium transition'
  return createPortal(
    <div
      ref={ref}
      role="menu"
      onContextMenu={(e) => e.preventDefault()}
      className="glass fixed z-50 min-w-40 rounded-lg p-1 animate-[fade-in_100ms_ease-out]"
      style={{ ...pos, ['--accent' as string]: accent }}
    >
      {onPlayAsMain && (
        <button role="menuitem" className={`${item} flex items-center justify-between gap-4`} onClick={() => (onPlayAsMain(), onClose())}>
          Play as main <span className="text-xs text-white/40">Alt+click</span>
        </button>
      )}
      {onLoop && (
        <button role="menuitem" className={item} onClick={() => (onLoop(), onClose())}>
          Repeat these {count}
        </button>
      )}
      <button
        role="menuitem"
        aria-haspopup="menu"
        aria-expanded={picking}
        className={`${item} flex items-center justify-between gap-4`}
        onClick={() => setPicking((p) => !p)}
      >
        Add to playlist <span aria-hidden>›</span>
      </button>
      <button role="menuitem" className={item} onClick={() => (onAddToBucket(), onClose())}>
        Add to bucket
      </button>
      {onRemove && (
        <button role="menuitem" className={item} onClick={() => (onRemove(), onClose())}>
          Remove{count > 1 ? ` ${count} songs` : ''}
        </button>
      )}
      {onPullFromBucket && (
        <button role="menuitem" className={item} onClick={() => (onPullFromBucket(), onClose())}>
          Pull from bucket
        </button>
      )}
      <button role="menuitem" className={item} onClick={() => (onAnalyze(), onClose())}>
        Analyze
      </button>
      {onGoToAlbum && (
        <button role="menuitem" className={item} onClick={() => (onGoToAlbum(), onClose())}>
          Go to album
        </button>
      )}
      {extra?.map((action) => (
        <button key={action.label} role="menuitem" className={item} onClick={() => (action.onClick(), onClose())}>
          {action.label}
        </button>
      ))}
      {picking && (
        <PlaylistPicker
          // Beside the menu, on whichever side has room.
          side={pos.left + 560 > window.innerWidth ? 'left' : 'right'}
          onPick={(p) => (onAddToPlaylist(p), onClose())}
        />
      )}
    </div>,
    document.body,
  )
}

// Your playlists, filterable, for "Add to playlist".
function PlaylistPicker({ side, onPick }: { side: 'left' | 'right'; onPick: (p: Playlist) => void }) {
  const locks = useLocks()
  const [playlists, setPlaylists] = useState<Playlist[] | null>(null)
  const [filter, setFilter] = useState('')
  const [error, setError] = useState<string | null>(null)

  useEffect(() => {
    getMe()
      .then((me) => getMyPlaylists(me.id))
      .then(setPlaylists)
      .catch((e: Error) => setError(describeError(e)))
  }, [])

  const shown = playlists?.filter((p) => p.name.toLowerCase().includes(filter.trim().toLowerCase()))

  return (
    <div
      role="menu"
      className={`glass absolute top-0 flex max-h-[60vh] w-64 flex-col rounded-lg p-1 ${
        side === 'right' ? 'left-full ml-1' : 'right-full mr-1'
      }`}
    >
      <input
        autoFocus
        value={filter}
        onChange={(e) => setFilter(e.target.value)}
        placeholder="Find a playlist"
        className="mb-1 rounded bg-white/10 px-3 py-1.5 text-sm text-white placeholder:text-white/40 focus:outline-none"
      />
      <div className="overflow-y-auto">
        {error ? (
          <p className="px-3 py-2 text-sm text-white/60">{error}</p>
        ) : !shown ? (
          <p className="px-3 py-2 text-sm text-white/45">Loading…</p>
        ) : shown.length === 0 ? (
          <p className="px-3 py-2 text-sm text-white/45">No playlists</p>
        ) : (
          shown.map((p) => (
            <button
              key={p.id}
              role="menuitem"
              disabled={locks.has(p.id) || hasMixTag(p.description)}
              title={hasMixTag(p.description) ? 'Mix (#mix): locked' : locks.has(p.id) ? 'Locked playlist' : undefined}
              onClick={() => onPick(p)}
              className="glass-hover flex w-full items-center gap-2 rounded px-2 py-1.5 text-left text-sm font-medium transition disabled:pointer-events-none disabled:opacity-40"
            >
              {p.images?.at(-1)?.url ? (
                <img src={p.images.at(-1)!.url} alt="" className="size-7 shrink-0 rounded-sm object-cover" />
              ) : (
                <span className="grid size-7 shrink-0 place-items-center rounded-sm bg-white/10 text-white/40">♪</span>
              )}
              <span className="truncate">{p.name}</span>
              {(locks.has(p.id) || hasMixTag(p.description)) && <span className="ml-auto shrink-0 text-xs">🔒</span>}
            </button>
          ))
        )}
      </div>
    </div>
  )
}

// Whether a CSS media query matches, following changes (e.g. window resizes).
function useMediaQuery(query: string) {
  const [matches, setMatches] = useState(() => window.matchMedia(query).matches)
  useEffect(() => {
    const list = window.matchMedia(query)
    const update = () => setMatches(list.matches)
    update()
    list.addEventListener('change', update)
    return () => list.removeEventListener('change', update)
  }, [query])
  return matches
}
