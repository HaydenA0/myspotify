import { useEffect, useState } from 'react'
import { Link } from 'react-router'
import { coverColor } from '../lib/color'
import { Highlight } from '../search'
import type { AlbumSummary } from '../spotify'

function formatRelease(album: AlbumSummary) {
  const [y, m, d] = album.release_date.split('-').map(Number)
  if (album.release_date_precision === 'year') return String(y)
  const date = new Date(y, m - 1, d || 1)
  return date.toLocaleDateString(undefined, {
    year: 'numeric',
    month: 'short',
    ...(album.release_date_precision === 'day' && { day: 'numeric' }),
  })
}

// Album cover that slides a vinyl record out of its sleeve on hover. The
// record's label takes its color from the cover.
export default function AlbumCard({
  album,
  onHoverChange,
}: {
  album: AlbumSummary
  onHoverChange?: (hovered: boolean) => void
}) {
  const cover = album.images[0]?.url
  const [label, setLabel] = useState('rgb(64 64 64)')

  useEffect(() => {
    if (cover) coverColor(cover).then(setLabel)
  }, [cover])

  return (
    <Link
      to={`/album/${album.id}`}
      viewTransition
      onMouseEnter={() => onHoverChange?.(true)}
      onMouseLeave={() => onHoverChange?.(false)}
      onFocus={() => onHoverChange?.(true)}
      onBlur={() => onHoverChange?.(false)}
      className="group relative block hover:z-10 focus:outline-none"
    >
      <div className="relative aspect-square">
        {/* The record, tucked behind the sleeve until hover. It slides far enough
            to show the whole label, overlapping the next card (hover raises z). */}
        <div
          aria-hidden
          className="absolute inset-[3%] rounded-full transition-transform duration-500 ease-out group-hover:translate-x-[72%] group-focus-visible:translate-x-[72%]"
        >
          <div
            className="size-full rounded-full shadow-xl shadow-black/60 group-hover:animate-[spin_4s_linear_infinite]"
            style={{
              background:
                'repeating-radial-gradient(circle, #0a0a0a 0 1.5px, #161616 1.5px 3px), #0a0a0a',
            }}
          >
            <div
              className="absolute inset-[33%] rounded-full ring-1 ring-black/40"
              style={{ backgroundColor: label }}
            >
              <div className="absolute inset-[42%] rounded-full bg-black" />
            </div>
          </div>
          {/* Light sheen so it reads as glossy vinyl; stays put while the record spins. */}
          <div className="absolute inset-0 rounded-full bg-[conic-gradient(from_45deg,transparent_0deg,rgb(255_255_255/0.07)_40deg,transparent_90deg,transparent_180deg,rgb(255_255_255/0.07)_220deg,transparent_270deg)]" />
        </div>

        {/* The sleeve. */}
        <div className="relative size-full overflow-hidden rounded-md bg-neutral-900 shadow-lg shadow-black/50 ring-1 ring-white/10 transition group-hover:ring-white/40">
          {cover ? (
            <img
              src={cover}
              alt=""
              loading="lazy"
              className="size-full object-cover"
              style={{ viewTransitionName: `cover-${album.id}` }} // morphs into the album page's cover
            />
          ) : (
            <div className="grid size-full place-items-center text-4xl text-neutral-700">♪</div>
          )}
        </div>
      </div>

      <p className="mt-4 truncate text-sm font-bold"><Highlight text={album.name} /></p>
      <p className="mt-0.5 text-xs text-white/40">{formatRelease(album)}</p>
    </Link>
  )
}
