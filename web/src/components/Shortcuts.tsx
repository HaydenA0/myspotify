import { useEffect, useState } from 'react'

// Every keyboard shortcut, in one list opened with ? from anywhere.
const GROUPS: { title: string; keys: [string, string][] }[] = [
  {
    title: 'Playing',
    keys: [
      ['Space', 'Play / pause'],
      ['→ / ←', 'Skip forward / back 5 seconds'],
      ['Shift + → / ←', 'Next / previous song'],
      ['R', 'Repeat this song on / off'],
      ['F', 'Full player with lyrics'],
      ['F F (twice, quickly)', 'Epic mode: the cover, the lyrics word by word (Esc / F: leave)'],
      ['B', 'Put the playing song in the bucket'],
      ['Double-click a song / Enter', 'Play it (Enter: the selected one)'],
    ],
  },
  {
    title: 'Anywhere',
    keys: [
      ['/', 'Search Spotify'],
      ['H', 'Home (H again: back where you were)'],
      ['C', 'Your catalogues (C again: back)'],
      ['P', 'Your playlists and mixes (P again: back)'],
      ['S', 'Saved artists and albums (S again: back)'],
      ['Ctrl + click a catalogue', 'Line it up in the run (numbered)'],
      ['Ctrl + V a Spotify link', 'Open that song, album, artist or playlist'],
      ['Ctrl + F', 'Search this page'],
      ['Esc', 'Close / deselect, else back a page'],
      ['?', 'Show these shortcuts'],
    ],
  },
  {
    title: 'Tabs',
    keys: [
      ['Right-click an album, playlist or artist', 'Open it in a new tab'],
      ['Alt + Tab / Alt + Shift + Tab', 'Next / previous tab'],
      ['Alt + \\', 'Close this tab'],
      ['Click a dot (top left)', 'Go to that tab'],
    ],
  },
  {
    title: 'Songs in a list',
    keys: [
      ['Click / ↑ ↓', 'Select a song'],
      ['Ctrl + click', 'Add to / remove from selection'],
      ['Shift + click / ↑ ↓', 'Select a range'],
      ['Drag across songs', 'Select them with a box (bucket too)'],
      ['Ctrl + A', 'Select all'],
      ['Right-click a song', 'Playlist, bucket, album, Analyze'],
    ],
  },
  {
    title: 'Editing your playlists',
    keys: [
      ['Hold a song, then drag', 'Move it (and the rest of the selection)'],
      ['Shift + drag a selected run', 'Move it right away'],
      ['Alt + ↑ ↓', 'Move the selection'],
      ['Alt + Home / End', 'Move it to the top / bottom'],
      ['Delete', 'Remove the selection'],
      ['Right-click the page', 'Pull songs in from the bucket'],
      ['Drag a song from search (/)', 'Add it here (playlists, catalogues)'],
      ['Ctrl + Z', 'Undo'],
      ['Ctrl + Shift + Z / Ctrl + Y', 'Redo'],
    ],
  },
]

export default function Shortcuts() {
  const [open, setOpen] = useState(false)

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if ((e.target as HTMLElement).closest('input, textarea, select, [contenteditable="true"]')) return
      if (e.key === '?' && !e.ctrlKey && !e.metaKey && !e.altKey) {
        e.preventDefault()
        setOpen((o) => !o)
      } else if (e.key === 'Escape') setOpen(false)
    }
    document.addEventListener('keydown', onKeyDown)
    return () => document.removeEventListener('keydown', onKeyDown)
  }, [])

  if (!open) return null
  return (
    <div
      data-modal
      onClick={() => setOpen(false)}
      className="fixed inset-0 z-[60] grid place-items-center bg-black/70 p-4 backdrop-blur-sm animate-[fade-in_150ms_ease-out]"
    >
      <div
        role="dialog"
        aria-label="Keyboard shortcuts"
        onClick={(e) => e.stopPropagation()}
        className="no-scrollbar max-h-[90vh] w-full max-w-3xl overflow-y-auto rounded-xl bg-neutral-950 p-6 ring-1 ring-white/10"
      >
        <h2 className="mb-5 text-lg font-bold">Shortcuts</h2>
        <div className="grid gap-x-10 gap-y-6 sm:grid-cols-2">
          {GROUPS.map((g) => (
            <section key={g.title}>
              <h3 className="mb-2.5 text-xs font-bold uppercase tracking-[0.2em] text-white/40">{g.title}</h3>
              <dl className="space-y-2 text-sm">
                {g.keys.map(([keys, action]) => (
                  <div key={keys} className="flex items-center justify-between gap-4">
                    <dt className="text-white/60">{action}</dt>
                    <dd className="shrink-0 rounded bg-white/10 px-2 py-0.5 font-mono text-xs text-white/90">{keys}</dd>
                  </div>
                ))}
              </dl>
            </section>
          ))}
        </div>
      </div>
    </div>
  )
}
