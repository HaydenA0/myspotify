import { useEffect, useState } from 'react'
import { Link } from 'react-router'
import BackButton from '../components/BackButton'
import CrossfadeImage from '../components/CrossfadeImage'
import { useCatalogues, type Catalogue } from '../lib/catalogues'
import { coverPalette, isLight } from '../lib/color'
import { clearRun, playRunFromStart, toggleInRun, useRun } from '../lib/run'
import { useSettings } from '../lib/settings'
import { Highlight, useSearch } from '../search'
import { getArtist } from '../spotify'

// Your catalogues (C), and the run: Ctrl+click lines them up (numbered) to
// play one after another (lib/run). In sections by artist (most albums first, each
// artist's albums in release order; artists with fewer than 3 share a grid
// at the end), or as one grid (Settings). A catalogue sits under its
// album's main artist. Hovering a cover tints the page.
export default function CataloguesPage() {
  const catalogues = useCatalogues()
  const { cataloguesByArtist } = useSettings()
  const { matches } = useSearch()
  const [hovered, setHovered] = useState<string | null>(null)
  const shown = catalogues.filter((c) => matches(c.name, ...c.artists.map((a) => a.name)))
  const onHover = setHovered

  return (
    <div className="relative isolate min-h-screen bg-black text-white antialiased">
      <AmbientBackdrop covers={catalogues.map((c) => c.cover).filter((c): c is string => !!c)} hovered={hovered} />
      <BackButton />

      <main className="mx-auto max-w-7xl px-4 pt-20 pb-14 sm:px-8 sm:pt-24">
        <h1 className="mb-3 text-center text-3xl font-bold tracking-tight sm:text-4xl">Catalogues</h1>
        <RunBar />
        {catalogues.length === 0 ? (
          <p className="text-center text-white/50">
            None yet. On an album, hover its title and press <span className="font-bold text-white/80">+</span>.
          </p>
        ) : shown.length === 0 ? (
          <p className="text-center text-white/50">No matches.</p>
        ) : cataloguesByArtist ? (
          <ArtistSections list={shown} onHover={onHover} />
        ) : (
          <Grid center>
            {[...shown].sort((a, b) => a.name.localeCompare(b.name)).map((c) => (
              <Cover key={c.playlistId} catalogue={c} onHover={onHover} showArtist />
            ))}
          </Grid>
        )}
      </main>
    </div>
  )
}

// Artists with at least this many catalogues get a section of their own;
// the rest share one grid at the end, so there's no long trail of one-album
// sections.
const SECTION_MIN = 3

function ArtistSections({ list, onHover }: { list: Catalogue[]; onHover: (cover: string | null) => void }) {
  const groups = byArtist(list)
  const sections = groups.filter((g) => g.items.length >= SECTION_MIN)
  // The rest by artist (A–Z), each artist's albums oldest first.
  const rest = groups
    .filter((g) => g.items.length < SECTION_MIN)
    .sort((a, b) => a.artist.name.localeCompare(b.artist.name))
    .flatMap((g) => g.items)
  return (
    <div className="space-y-14">
      {sections.map(({ artist, items }) => (
        <section key={artist.id ?? artist.name}>
          <ArtistHeading artist={artist} />
          <Grid>
            {items.map((c) => (
              <Cover key={c.playlistId} catalogue={c} onHover={onHover} />
            ))}
          </Grid>
        </section>
      ))}
      {rest.length > 0 && (
        <section>
          {sections.length > 0 && <h2 className="mb-5 text-xl font-bold tracking-tight text-white/70">More</h2>}
          <Grid>
            {rest.map((c) => (
              <Cover key={c.playlistId} catalogue={c} onHover={onHover} showArtist />
            ))}
          </Grid>
        </section>
      )}
    </div>
  )
}

// The albums' colors behind the page, slowly morphing from one cover to the
// next (every 8 s); a hovered cover takes over, quicker.
function AmbientBackdrop({ covers, hovered }: { covers: string[]; hovered: string | null }) {
  const [index, setIndex] = useState(0)
  useEffect(() => {
    if (covers.length < 2) return
    const timer = setInterval(() => setIndex((i) => i + 1), 8000)
    return () => clearInterval(timer)
  }, [covers.length])
  const shown = hovered ?? covers[index % Math.max(covers.length, 1)]
  return (
    <div
      aria-hidden
      className="pointer-events-none fixed inset-0 -z-10 overflow-hidden"
      // How long each change takes (CrossfadeImage reads it).
      style={{ ['--song-transition' as string]: hovered ? '700ms' : '3500ms' }}
    >
      <span className="backdrop-wander absolute inset-0 scale-125 opacity-[calc(var(--backdrop-opacity)*0.8)]">
        <CrossfadeImage src={shown} className="size-full object-cover blur-(--backdrop-blur) saturate-150" />
      </span>
      <div className="absolute inset-0 bg-gradient-to-b from-black/20 via-black/50 to-black/80 opacity-(--backdrop-shade)" />
    </div>
  )
}

// Sections under each catalogue's main artist, most albums first; albums oldest first.
function byArtist(list: Catalogue[]) {
  const groups = new Map<string, { artist: Catalogue['artists'][number]; items: Catalogue[] }>()
  for (const c of list) {
    const artist = c.artists[0] ?? { id: null, name: 'Unknown artist' }
    const key = artist.id ?? artist.name
    const group = groups.get(key) ?? { artist, items: [] }
    group.items.push(c)
    groups.set(key, group)
  }
  for (const g of groups.values()) g.items.sort((a, b) => (a.released ?? '').localeCompare(b.released ?? '') || a.name.localeCompare(b.name))
  // Artists with the most catalogues first; ties A–Z.
  return [...groups.values()].sort((a, b) => b.items.length - a.items.length || a.artist.name.localeCompare(b.artist.name))
}

// A small round photo and the name, linking to the artist's page.
function ArtistHeading({ artist }: { artist: Catalogue['artists'][number] }) {
  const [photo, setPhoto] = useState<string | null>(null)
  useEffect(() => {
    if (!artist.id) return
    let cancelled = false
    getArtist(artist.id)
      .then((a) => !cancelled && setPhoto(a.images.at(-1)?.url ?? null))
      .catch(() => {})
    return () => {
      cancelled = true
    }
  }, [artist.id])
  const content = (
    <>
      {photo ? <img src={photo} alt="" className="size-10 rounded-full object-cover" /> : <span className="grid size-10 place-items-center rounded-full bg-white/10 text-white/30">♪</span>}
      <span className="text-xl font-bold tracking-tight">
        <Highlight text={artist.name} />
      </span>
    </>
  )
  return artist.id ? (
    <Link to={`/artist/${artist.id}`} viewTransition className="mb-5 inline-flex items-center gap-3 transition hover:opacity-80">
      {content}
    </Link>
  ) : (
    <div className="mb-5 flex items-center gap-3">{content}</div>
  )
}

function Grid({ children, center }: { children: React.ReactNode; center?: boolean }) {
  return (
    <div
      className={`flex flex-wrap gap-x-5 gap-y-8 *:w-[calc((100%-1.25rem)/2)] sm:*:w-[calc((100%-2.5rem)/3)] md:*:w-[calc((100%-3.75rem)/4)] lg:*:w-[calc((100%-5rem)/5)] ${
        center ? 'justify-center' : ''
      }`}
    >
      {children}
    </div>
  )
}

// The run (lib/run): ▶ plays it from the first, × clears it. Ctrl+click on
// covers lines them up.
function RunBar() {
  const run = useRun()
  if (!run.order.length) {
    return <div className="mb-10" />
  }
  const button = 'grid size-9 place-items-center rounded-full text-white/60 transition hover:bg-white/10 hover:text-white'
  return (
    <div className="mb-10 flex items-center justify-center gap-1">
      <button onClick={() => playRunFromStart()} title="Play them in order" aria-label="Play them in order" className={button}>
        <svg viewBox="0 0 24 24" className="size-5" fill="currentColor">
          <path d="M7 4.5v15a.5.5 0 0 0 .76.43l12.5-7.5a.5.5 0 0 0 0-.86L7.76 4.07A.5.5 0 0 0 7 4.5z" />
        </svg>
      </button>
      <button onClick={clearRun} title="Clear the line-up" aria-label="Clear the line-up" className={`${button} text-lg`}>
        ×
      </button>
    </div>
  )
}

function Cover({ catalogue: c, onHover, showArtist }: { catalogue: Catalogue; onHover: (cover: string | null) => void; showArtist?: boolean }) {
  const run = useRun()
  const place = run.order.indexOf(c.playlistId) + 1 // 0: not lined up
  return (
    <Link
      to={`/catalogue/${c.playlistId}`}
      viewTransition
      // Ctrl+click lines it up (or takes it out) instead of opening it.
      onClick={(e) => {
        if (!e.ctrlKey && !e.metaKey) return
        e.preventDefault()
        toggleInRun(c.playlistId)
      }}
      onMouseEnter={() => onHover(c.cover ?? null)}
      onMouseLeave={() => onHover(null)}
      className="group block space-y-3 text-center focus:outline-none"
    >
      <div
        className={`relative aspect-square overflow-hidden rounded-md bg-neutral-900 ring-1 transition group-hover:ring-white group-focus-visible:ring-white ${
          place ? 'ring-white/40' : 'ring-neutral-800'
        }`}
      >
        {c.cover ? (
          <img
            src={c.cover}
            alt=""
            loading="lazy"
            className="size-full object-cover transition duration-500 group-hover:scale-105"
            style={{ viewTransitionName: `cover-${c.playlistId}` }} // morphs into the catalogue's cover
          />
        ) : (
          <div className="grid size-full place-items-center text-4xl text-neutral-700">♪</div>
        )}
        {place > 0 && <RunBadge place={place} cover={c.cover} />}
      </div>
      <div>
        <p className="truncate font-bold">
          <Highlight text={c.name} />
        </p>
        {showArtist && <p className="truncate text-sm text-white/50">{c.artists.map((a) => a.name).join(', ')}</p>}
        {!showArtist && c.released && <p className="text-sm text-white/40">{c.released.slice(0, 4)}</p>}
      </div>
    </Link>
  )
}

// A lined-up album's number, in its cover's own color.
function RunBadge({ place, cover }: { place: number; cover?: string }) {
  const [color, setColor] = useState<{ bg: string; light: boolean } | null>(null)
  useEffect(() => {
    if (!cover) return
    let cancelled = false
    coverPalette(cover)
      .then((p) => !cancelled && setColor({ bg: p.accent, light: isLight(p.rgb) }))
      .catch(() => {})
    return () => {
      cancelled = true
    }
  }, [cover])
  return (
    <span
      className="absolute top-2 left-2 grid size-7 place-items-center rounded-full text-sm font-bold shadow-lg ring-1 ring-white/30"
      style={{
        background: color?.bg ?? 'white',
        color: !color || color.light ? 'black' : 'white',
        boxShadow: color ? `0 0 14px ${color.bg}` : undefined,
      }}
    >
      {place}
    </span>
  )
}
