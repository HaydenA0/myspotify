import { useEffect, useRef, useState } from 'react'
import { useNavigate, useParams } from 'react-router'
import { AuthError, describeError, logout } from '../auth'
import AlbumCard from '../components/AlbumCard'
import BackButton from '../components/BackButton'
import { setArtistSaved, useSavedArtists } from '../lib/savedArtists'
import { toast } from '../lib/toast'
import { useDataVersion } from '../lib/useDataVersion'
import { useSearch } from '../search'
import { getArtist, getArtistImages, getArtistReleases, type AlbumSummary, type ArtistDetails, type ReleaseKind } from '../spotify'

const KINDS: Record<ReleaseKind, string> = { album: 'Albums', single: 'Singles', ep: 'EPs' }

export default function ArtistPage() {
  const { id } = useParams<{ id: string }>()
  const navigate = useNavigate()
  const [artist, setArtist] = useState<ArtistDetails | null>(null)
  // Each tab's releases, fetched the first time it's shown.
  const [releases, setReleases] = useState<Partial<Record<ReleaseKind, AlbumSummary[]>>>({})
  const [releasesError, setReleasesError] = useState<string | null>(null)
  const [kind, setKind] = useState<ReleaseKind>('album')
  // undefined while looking up, so the Spotify photo doesn't flash first.
  const [banner, setBanner] = useState<string | null | undefined>(undefined)
  // Cover of the album being hovered; its colors take over the backdrop.
  const [hoveredCover, setHoveredCover] = useState<string | null>(null)
  const { matches } = useSearch()
  const albums = releases[kind]
  const shownAlbums = albums?.filter((a) => matches(a.name))
  const [error, setError] = useState<string | null>(null)
  const version = useDataVersion()
  const retryKey = error ? version : 0 // re-run the load after a failure when told to

  useEffect(() => {
    if (!id) return
    let cancelled = false
    setArtist(null)
    setReleases({})
    setKind('album')
    setBanner(undefined)
    setError(null)
    const artistRequest = getArtist(id)
    artistRequest
      .then(getArtistImages)
      .then((images) => !cancelled && setBanner(images.backgrounds[0] ?? null))
      .catch(() => !cancelled && setBanner(null))
    artistRequest
      .then((a) => !cancelled && setArtist(a))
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
  }, [id, navigate, retryKey])

  // Re-runs on tab switches and data updates; repeat calls are answered from
  // cache, and the shown grid is only replaced once the new list is in.
  useEffect(() => {
    if (!id) return
    let cancelled = false
    setReleasesError(null)
    getArtistReleases(id, kind)
      .then((list) => {
        if (cancelled) return
        setReleases((prev) => ({ ...prev, [kind]: list }))
        setReleasesError(null)
      })
      .catch((e: Error) => {
        console.error(e)
        if (cancelled) return
        if (e instanceof AuthError) {
          logout()
          navigate('/login', { replace: true })
        } else {
          setReleasesError(describeError(e))
        }
      })
    return () => {
      cancelled = true
    }
  }, [id, kind, navigate, version])

  if (error) {
    return (
      <div className="min-h-screen bg-black text-white antialiased">
        <BackButton />
        <p className="pt-24 text-center text-neutral-400">Couldn't load this artist: {error}</p>
      </div>
    )
  }

  // Prefer a real wide photo; fall back to the square Spotify profile picture.
  const image = banner === undefined || !artist ? undefined : (banner ?? artist.images[0]?.url)

  return (
    // isolate: lets the fixed backdrop (-z-10) sit above this div's black background.
    // overflow-x-clip: records sliding out of the last column must not cause sideways scroll.
    <div className="relative isolate min-h-screen overflow-x-clip bg-black text-white antialiased">
      <BackButton />
      {image && <ArtistBackdrop key={image} url={image} accent={hoveredCover} />}

      {/* First screen: the photo with the artist's name over it. */}
      <header className="relative h-svh min-h-96">
        <div className="absolute inset-x-0 bottom-0 mx-auto max-w-6xl px-4 sm:px-8 pb-12">
          {artist ? (
            <div className="flex items-end gap-4">
              <h1 className="text-5xl sm:text-7xl font-bold tracking-tight drop-shadow-lg">{artist.name}</h1>
              <SaveArtistButton artist={{ id: artist.id, name: artist.name, image: artist.images[0]?.url }} />
            </div>
          ) : (
            <div className="h-14 w-1/2 animate-pulse rounded bg-white/10" />
          )}
        </div>
      </header>

      <main className="mx-auto max-w-6xl px-4 sm:px-8 pt-6 pb-14">
        <div className="mb-8 flex justify-end gap-2">
          {(Object.keys(KINDS) as ReleaseKind[]).map((k) => (
            <button
              key={k}
              onClick={() => {
                setKind(k)
                setReleasesError(null)
              }}
              aria-pressed={kind === k}
              className={`rounded-full px-4 py-1.5 text-sm font-medium transition ${
                kind === k ? 'bg-white text-black' : 'bg-white/10 text-white hover:bg-white/20'
              }`}
            >
              {KINDS[k]}
            </button>
          ))}
        </div>

        {releasesError ? (
          <p className="text-white/50">{releasesError}</p>
        ) : !albums ? (
          <AlbumGrid>
            {Array.from({ length: 8 }, (_, i) => (
              <div key={i} className="animate-pulse">
                <div className="aspect-square rounded-md bg-white/10" />
                <div className="mt-3 h-4 w-3/4 rounded bg-white/10" />
                <div className="mt-2 h-3 w-1/3 rounded bg-white/10" />
              </div>
            ))}
          </AlbumGrid>
        ) : albums.length === 0 ? (
          <p className="text-white/50">No {kind === 'ep' ? 'EPs' : KINDS[kind].toLowerCase()} yet.</p>
        ) : shownAlbums!.length === 0 ? (
          <p className="text-white/50">No matches.</p>
        ) : (
          <AlbumGrid>
            {shownAlbums!.map((a) => (
              <AlbumCard
                key={a.id}
                album={a}
                // Smallest size is plenty: it's blurred beyond recognition anyway.
                onHoverChange={(hovered) => setHoveredCover(hovered ? (a.images.at(-1)?.url ?? null) : null)}
              />
            ))}
          </AlbumGrid>
        )}
      </main>
    </div>
  )
}

// The photo stays fixed behind the whole page. At the top it's sharp with a
// blurred lower edge; as you scroll it blurs completely and darkens, leaving
// its colors as a readable backdrop for the discography.
function ArtistBackdrop({ url, accent }: { url: string; accent: string | null }) {
  const ref = useRef<HTMLDivElement>(null)
  // The current accent and the one before it, so they can crossfade.
  const [accents, setAccents] = useState<string[]>([])
  useEffect(() => {
    if (accent) setAccents((prev) => [...prev.filter((a) => a !== accent).slice(-1), accent])
  }, [accent])

  useEffect(() => {
    let frame = 0
    const update = () => {
      frame = 0
      const progress = Math.min(window.scrollY / (window.innerHeight * 0.8), 1)
      ref.current?.style.setProperty('--progress', String(progress))
    }
    const onScroll = () => (frame ||= requestAnimationFrame(update))
    update()
    window.addEventListener('scroll', onScroll, { passive: true })
    window.addEventListener('resize', onScroll)
    return () => {
      cancelAnimationFrame(frame)
      window.removeEventListener('scroll', onScroll)
      window.removeEventListener('resize', onScroll)
    }
  }, [])

  return (
    <div ref={ref} aria-hidden className="fixed inset-0 -z-10 overflow-hidden animate-[fade-in_700ms_ease-out] [--progress:0]">
      <img src={url} alt="" className="absolute inset-0 size-full object-cover object-[center_25%]" />
      {/* Blurred lower edge on the first screen. */}
      <div className="absolute inset-0 backdrop-blur-2xl [mask-image:linear-gradient(to_bottom,transparent_35%,black_80%)]" />
      {/* Fully blurred, color-boosted copy that takes over while scrolling. */}
      <img
        src={url}
        alt=""
        className="absolute inset-0 size-full scale-125 object-cover blur-[80px] saturate-125 brightness-60"
        style={{ opacity: 'var(--progress)' }}
      />
      {/* Hovered album's colors, fading over the artist's. */}
      <div className="absolute inset-0" style={{ opacity: 'var(--progress)' }}>
        {accents.map((a) => (
          <img
            key={a}
            src={a}
            alt=""
            className={`absolute inset-0 size-full scale-125 object-cover blur-[80px] saturate-125 brightness-60 transition-opacity duration-700 ${a === accent ? 'opacity-100' : 'opacity-0'}`}
          />
        ))}
      </div>
      {/* Fade to black at the bottom of the first screen, giving way to an even tint. */}
      <div
        className="absolute inset-0 bg-gradient-to-b from-transparent via-black/20 via-60% to-black"
        style={{ opacity: 'calc(1 - var(--progress))' }}
      />
      <div className="absolute inset-0 bg-black" style={{ opacity: 'calc(0.1 + var(--progress) * 0.6)' }} />
    </div>
  )
}

function AlbumGrid({ children }: { children: React.ReactNode }) {
  return (
    <div className="grid grid-cols-2 gap-x-10 gap-y-12 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-5 lg:gap-x-14 lg:gap-y-14">
      {children}
    </div>
  )
}

// The bookmark beside the name: the artist on your Saved page (S), or not.
function SaveArtistButton({ artist }: { artist: { id: string; name: string; image?: string } }) {
  const saved = useSavedArtists().some((a) => a.id === artist.id)
  const label = saved ? 'Remove from your saved artists' : 'Save this artist'
  return (
    <button
      onClick={() => {
        setArtistSaved(artist, !saved)
        toast(saved ? `Removed ${artist.name} from your artists` : `Saved ${artist.name} to your artists`)
      }}
      title={label}
      aria-label={label}
      aria-pressed={saved}
      className={`mb-2 grid size-11 shrink-0 place-items-center rounded-full drop-shadow-lg transition hover:bg-white/10 sm:mb-4 ${saved ? 'text-white' : 'text-white/60 hover:text-white'}`}
    >
      <svg viewBox="0 0 24 24" className="size-6" fill={saved ? 'currentColor' : 'none'} stroke="currentColor" strokeWidth="2" strokeLinejoin="round">
        <path d="M6 3.5h12a.5.5 0 0 1 .5.5v16.5l-6.5-4.5-6.5 4.5V4a.5.5 0 0 1 .5-.5z" />
      </svg>
    </button>
  )
}
