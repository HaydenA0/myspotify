import { useEffect, useState } from 'react'
import { Link } from 'react-router'
import { hasMixTag } from '../lib/locks'
import type { SavedArtist } from '../lib/savedArtists'
import { Highlight } from '../search'
import type { Playlist, SavedAlbum } from '../spotify'
import ArtistLink from './ArtistLink'

// The library pages' pieces (Playlists, P; Saved, S): titled sections,
// centered grids of covers, and the page tinted by the cover under the mouse.

export function Section({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <section>
      <h2 className="mb-8 text-center text-3xl sm:text-4xl font-bold tracking-tight">{title}</h2>
      {children}
    </section>
  )
}

// A cover blurred behind the page; crossfades when it changes.
export function HoverBackdrop({ url }: { url: string | null }) {
  const [shown, setShown] = useState<string[]>([])
  useEffect(() => {
    if (url) setShown((prev) => [...prev.filter((u) => u !== url).slice(-1), url])
  }, [url])
  return (
    <div aria-hidden className="pointer-events-none fixed inset-0 -z-10 overflow-hidden">
      {shown.map((u) => (
        <img
          key={u}
          src={u}
          alt=""
          className={`backdrop-wander absolute inset-0 size-full scale-125 object-cover blur-(--backdrop-blur) saturate-150 transition-opacity duration-700 ${
            u === url ? 'opacity-[calc(var(--backdrop-opacity)*0.8)]' : 'opacity-0'
          }`}
        />
      ))}
      <div className="absolute inset-0 bg-gradient-to-b from-black/20 via-black/50 to-black/80 opacity-(--backdrop-shade)" />
    </div>
  )
}

export function Grid({ children }: { children: React.ReactNode }) {
  return (
    // Flex-wrap rather than CSS grid so a partly filled last row stays centered.
    // Each card is sized as if in an N-column grid (N-1 gaps of 1.25rem).
    <div className="flex flex-wrap justify-center gap-x-5 gap-y-8 *:w-[calc((100%-1.25rem)/2)] sm:*:w-[calc((100%-2.5rem)/3)] md:*:w-[calc((100%-3.75rem)/4)] lg:*:w-[calc((100%-5rem)/5)]">
      {children}
    </div>
  )
}

export function PlaylistCard({ playlist, onHover }: { playlist: Playlist; onHover: (cover: string | null) => void }) {
  const cover = playlist.images?.[0]?.url

  return (
    <Link
      to={`/playlist/${playlist.id}`}
      viewTransition
      onMouseEnter={() => onHover(cover ?? null)}
      onMouseLeave={() => onHover(null)}
      className="group block text-center space-y-3 focus:outline-none"
    >
      <div className="relative aspect-square overflow-hidden rounded-md bg-neutral-900 ring-1 ring-neutral-800 transition group-hover:ring-white group-focus-visible:ring-white">
        {cover ? (
          <img
            src={cover}
            alt=""
            loading="lazy"
            className="size-full object-cover transition duration-500 group-hover:scale-105"
            style={{ viewTransitionName: `cover-${playlist.id}` }} // morphs into the playlist page's cover
          />
        ) : (
          <div className="size-full grid place-items-center text-4xl text-neutral-700">♪</div>
        )}
        {hasMixTag(playlist.description) && (
          <span className="absolute top-2 right-2 rounded-full bg-black/60 px-2 py-0.5 text-[10px] font-bold tracking-[0.2em] text-white/90 backdrop-blur">
            MIX
          </span>
        )}
      </div>
      <p className="truncate font-bold"><Highlight text={playlist.name} /></p>
    </Link>
  )
}

// A saved album: cover and name to its page, artists to theirs.
export function AlbumTile({ album, onHover }: { album: SavedAlbum; onHover: (cover: string | null) => void }) {
  const cover = album.images[0]?.url
  return (
    <div className="group space-y-2 text-center" onMouseEnter={() => onHover(cover ?? null)} onMouseLeave={() => onHover(null)}>
      <Link to={`/album/${album.id}`} viewTransition className="block space-y-3 focus:outline-none">
        <div className="aspect-square overflow-hidden rounded-md bg-neutral-900 ring-1 ring-neutral-800 transition group-hover:ring-white">
          {cover ? (
            <img
              src={cover}
              alt=""
              loading="lazy"
              className="size-full object-cover transition duration-500 group-hover:scale-105"
              style={{ viewTransitionName: `cover-${album.id}` }} // morphs into the album page's cover
            />
          ) : (
            <div className="grid size-full place-items-center text-4xl text-neutral-700">♪</div>
          )}
        </div>
        <p className="truncate font-bold"><Highlight text={album.name} /></p>
      </Link>
      <p className="truncate text-sm text-white/50">
        {album.artists.map((a, i) => (
          <span key={a.id ?? a.name}>
            {i > 0 && ', '}
            <ArtistLink artist={a} />
          </span>
        ))}
      </p>
    </div>
  )
}

// A saved artist: their picture (round) and name, to their page.
export function ArtistTile({ artist, onHover }: { artist: SavedArtist; onHover: (cover: string | null) => void }) {
  return (
    <Link
      to={`/artist/${artist.id}`}
      viewTransition
      onMouseEnter={() => onHover(artist.image ?? null)}
      onMouseLeave={() => onHover(null)}
      className="group block space-y-3 text-center focus:outline-none"
    >
      <div className="aspect-square overflow-hidden rounded-full bg-neutral-900 ring-1 ring-neutral-800 transition group-hover:ring-white group-focus-visible:ring-white">
        {artist.image ? (
          <img src={artist.image} alt="" loading="lazy" className="size-full object-cover transition duration-500 group-hover:scale-105" />
        ) : (
          <div className="grid size-full place-items-center text-4xl text-neutral-700">♪</div>
        )}
      </div>
      <p className="truncate font-bold">
        <Highlight text={artist.name} />
      </p>
    </Link>
  )
}
