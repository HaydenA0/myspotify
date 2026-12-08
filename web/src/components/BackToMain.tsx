import { useEffect, useState } from 'react'
import { catalogueOfContext } from '../lib/catalogues'
import { backToMain, stayHere, useLoop, useMainQueue } from '../lib/player'
import { runPlayingName } from '../lib/run'
import { withoutFeatures } from '../lib/title'
import { getPlaylist } from '../spotify'

function knownName(context: string | null, kind: string | undefined, track: { uri: string; name: string; album: { name: string } } | null) {
  const inRun = runPlayingName(context, track?.uri)
  if (inRun) return inRun
  const catalogue = catalogueOfContext(context)
  if (catalogue) return catalogue.name
  if (context?.includes(':collection')) return 'Liked Songs'
  if (kind === 'album') return track?.album.name ?? null
  if (!context && track) return withoutFeatures(track.name)
  return null
}

// The main queue's name: its catalogue (in a run, the one it was left in),
// playlist or album; a song played on its own is its own name.
function useMainName(context: string | null, track: { uri: string; name: string; album: { name: string } } | null) {
  const [playlistName, setPlaylistName] = useState<string | null>(null)
  const [, kind, id] = context?.split(':') ?? []
  const known = knownName(context, kind, track)
  useEffect(() => {
    setPlaylistName(null)
    if (known || kind !== 'playlist') return
    let cancelled = false
    getPlaylist(id)
      .then((p) => !cancelled && setPlaylistName(p.name))
      .catch(() => {})
    return () => {
      cancelled = true
    }
  }, [known, kind, id])
  return known ?? playlistName
}

// On a detour from the main queue: "↩ Back to <it>", and × to stay with
// what's playing (it becomes the main queue). `inline` in the full player;
// else floating at the bottom, above the bar when it shows (`aboveBar`).
export default function BackToMain({ inline, aboveBar, accent }: { inline?: boolean; aboveBar?: boolean; accent?: string }) {
  const queue = useMainQueue()
  const looping = useLoop() !== null // a loop is always a detour: no "stay here"
  const name = useMainName(queue?.main.context ?? null, queue?.main.track ?? null)
  if (!queue?.onDetour || !queue.main.track) return null
  const label = name ? `Back to ${name}` : 'Back to the main queue'

  const buttons = (
    <>
      <button
        onClick={backToMain}
        onMouseDown={(e) => e.preventDefault()} // keep Space as play/pause
        title="Carry on where the main queue was left"
        className={`min-w-0 truncate rounded-full py-1.5 pl-3.5 text-left text-sm font-medium transition hover:text-white ${looping ? 'pr-2.5' : 'pr-1'}`}
      >
        <span aria-hidden className="mr-1.5">↩</span>
        {label}
      </button>
      {!looping && (
        <button
          onClick={stayHere}
          onMouseDown={(e) => e.preventDefault()}
          aria-label="Stay here"
          title="Stay here: what's playing becomes the main queue"
          className="grid size-7 shrink-0 place-items-center rounded-full text-xs text-white/45 transition hover:bg-white/10 hover:text-white"
        >
          ✕
        </button>
      )}
    </>
  )

  if (inline) return <div className="mt-3 flex max-w-full items-center gap-1 text-white/70">{buttons}</div>
  return (
    <div
      className={`glass fixed left-1/2 z-40 flex max-w-[min(26rem,calc(100vw-11rem))] -translate-x-1/2 items-center gap-1 rounded-full pr-1 text-white/80 animate-[fade-in_200ms_ease-out] ${
        aboveBar ? 'bottom-[6.25rem]' : 'bottom-6'
      }`}
      style={{ ['--accent' as string]: accent }}
    >
      {buttons}
    </div>
  )
}
