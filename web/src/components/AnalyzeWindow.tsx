import { useEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { addToBucket } from '../lib/bucket'
import { coverColor } from '../lib/color'
import { CREDIT_GROUPS, creditsForIsrc, type GroupedCredits } from '../lib/credits'
import { getAnalysis, getSuggestions, SOURCES, type Analysis, type Source, type SuggestionGroup } from '../lib/discover'
import { playTrack } from '../lib/player'
import { toast } from '../lib/toast'
import { findOnSpotify, getTrackIsrc, type Track } from '../spotify'
import ArtistLink from './ArtistLink'
import { withoutFeatures } from '../lib/title'

// What's known about a song (genres, who made it) and songs related to it:
// played together by listeners, made by the same producers, or by similar
// artists. Each suggestion is found on Spotify to play or keep in the bucket.
export default function AnalyzeWindow({ track, cover, onClose }: { track: Track; cover?: string; onClose: () => void }) {
  const [isrc, setIsrc] = useState<string | null | undefined>(undefined) // undefined: looking it up
  const [analysis, setAnalysis] = useState<Analysis | null>(null)
  const [credits, setCredits] = useState<GroupedCredits | null | undefined>(undefined)
  // Per source, so groups show in a fixed order whatever arrives first.
  const [bySource, setBySource] = useState<Partial<Record<Source, SuggestionGroup[]>>>({})
  const groups = SOURCES.flatMap((s) => bySource[s] ?? [])
  const [pending, setPending] = useState<number>(SOURCES.length)
  const [accent, setAccent] = useState<string>()
  const image = track.album.images?.[0]?.url ?? cover

  useEffect(() => {
    if (image) coverColor(image).then(setAccent)
  }, [image])

  useEffect(() => {
    let cancelled = false
    getTrackIsrc(track)
      .then((i) => !cancelled && setIsrc(i))
      .catch(() => !cancelled && setIsrc(null))
    return () => {
      cancelled = true
    }
  }, [track])

  // Analysis, credits and each suggestion source load independently.
  useEffect(() => {
    if (!isrc) return
    let cancelled = false
    getAnalysis(isrc).then((a) => !cancelled && setAnalysis(a)).catch(() => !cancelled && setAnalysis({ found: false } as Analysis))
    creditsForIsrc(isrc).then((c) => !cancelled && setCredits(c)).catch(() => !cancelled && setCredits(null))
    for (const source of SOURCES) {
      getSuggestions(isrc, source)
        .then((g) => !cancelled && setBySource((prev) => ({ ...prev, [source]: g })))
        .catch((e) => console.error(e))
        .finally(() => !cancelled && setPending((n) => n - 1))
    }
    return () => {
      cancelled = true
    }
  }, [isrc])

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => e.key === 'Escape' && onClose()
    document.addEventListener('keydown', onKeyDown)
    document.body.style.overflow = 'hidden'
    return () => {
      document.removeEventListener('keydown', onKeyDown)
      document.body.style.overflow = ''
    }
  }, [onClose])

  const people = credits ? CREDIT_GROUPS.filter((g) => credits[g].length > 0) : []

  return createPortal(
    <div
      data-modal
      className="fixed inset-0 z-50 grid place-items-center bg-black/70 p-4 backdrop-blur-md animate-[fade-in_150ms_ease-out]"
      onPointerDown={(e) => e.target === e.currentTarget && onClose()}
    >
      <div
        role="dialog"
        aria-label={`Analysis of ${track.name}`}
        className="glass flex max-h-[90vh] w-[min(56rem,100%)] flex-col overflow-hidden rounded-2xl"
        style={{ ['--accent' as string]: accent }}
      >
        <header className="flex items-center gap-4 border-b border-white/10 p-5">
          {image ? (
            <img src={image} alt="" className="size-16 shrink-0 rounded-lg object-cover shadow-lg" />
          ) : (
            <span className="grid size-16 shrink-0 place-items-center rounded-lg bg-white/10 text-2xl text-white/30">♪</span>
          )}
          <div className="min-w-0 flex-1">
            <p className="text-xs uppercase tracking-[0.25em] text-white/45">Analysis</p>
            <h2 className="truncate text-2xl font-bold">{withoutFeatures(track.name)}</h2>
            <p className="truncate text-white/60">
              {track.artists.map((a, i) => (
                <span key={a.id ?? a.name}>
                  {i > 0 && ', '}
                  <ArtistLink artist={a} />
                </span>
              ))}
            </p>
          </div>
          <button
            onClick={onClose}
            aria-label="Close"
            className="grid size-9 shrink-0 place-items-center self-start rounded-full text-white/60 transition hover:bg-white/10 hover:text-white"
          >
            ✕
          </button>
        </header>

        <div className="min-h-0 flex-1 space-y-8 overflow-y-auto p-5">
          {isrc === null ? (
            <p className="text-white/50">This song can’t be analyzed (it has no ISRC, e.g. a local file).</p>
          ) : (
            <>
              {/* What it is */}
              <section>
                <Heading>Genres</Heading>
                {analysis?.genres_from_artist && analysis.genres.length > 0 && (
                  <p className="-mt-1 mb-2 text-xs text-white/40">This song has few genres on MusicBrainz, so these are the artist’s.</p>
                )}
                {!analysis ? (
                  <Loading>Looking it up on MusicBrainz… (the first time takes a few seconds)</Loading>
                ) : analysis.genres?.length ? (
                  <div className="flex flex-wrap gap-2">
                    {analysis.genres.map((g) => (
                      <span key={g} className="rounded-full bg-white/10 px-3 py-1 text-sm text-white/85">
                        {g}
                      </span>
                    ))}
                  </div>
                ) : (
                  <p className="text-sm text-white/45">No genres on MusicBrainz for this song.</p>
                )}
              </section>

              {/* Who made it */}
              <section>
                <Heading>Who made it</Heading>
                {credits === undefined ? (
                  <Loading>Reading credits…</Loading>
                ) : people.length === 0 ? (
                  <p className="text-sm text-white/45">No credits on MusicBrainz for this song.</p>
                ) : (
                  <div className="grid gap-6 sm:grid-cols-2 lg:grid-cols-4">
                    {people.map((g) => (
                      <div key={g}>
                        <p className="mb-2 text-xs text-white/45">{g}</p>
                        <ul className="space-y-1 text-sm">
                          {credits![g].slice(0, 8).map((p) => (
                            <li key={p.name} className="text-white/85">
                              {p.name}
                              {p.details.length > 0 && (
                                <span className="text-white/40"> · {p.details.slice(0, 2).map((d) => d.replace(/\s*\(.*\)/, '')).join(', ')}</span>
                              )}
                            </li>
                          ))}
                        </ul>
                      </div>
                    ))}
                  </div>
                )}
              </section>

              {/* Related songs */}
              <section>
                <Heading>Similar songs</Heading>
                <p className="-mt-1 mb-4 text-xs text-white/40">
                  Ranked by shared style tags and era, from MusicBrainz and ListenBrainz (not by listening to the audio).
                </p>
                {groups.length === 0 && pending === 0 && (
                  <p className="text-sm text-white/45">No suggestions found for this song.</p>
                )}
                <div className="space-y-6">
                  {groups.map((g) => (
                    <SuggestionList key={g.reason} group={g} />
                  ))}
                  {pending > 0 && <Loading>Finding more… ({pending} source{pending > 1 ? 's' : ''} left)</Loading>}
                </div>
              </section>
            </>
          )}
        </div>
      </div>
    </div>,
    document.body,
  )
}

function Heading({ children }: { children: React.ReactNode }) {
  return <h3 className="mb-3 text-xs font-bold uppercase tracking-[0.25em] text-[color-mix(in_srgb,var(--accent,white)_50%,white)]">{children}</h3>
}

function Loading({ children }: { children: React.ReactNode }) {
  return (
    <p className="flex items-center gap-2 text-sm text-white/45">
      <span className="size-3.5 shrink-0 animate-spin rounded-full border-2 border-white/15 border-t-white/60" />
      {children}
    </p>
  )
}

function SuggestionList({ group }: { group: SuggestionGroup }) {
  return (
    <div>
      <p className="mb-2 text-sm text-white/60">{group.reason}</p>
      <ul className="grid gap-1 sm:grid-cols-2">
        {group.songs.map((s) => (
          <Suggestion key={`${s.title}|${s.artist}`} song={s} />
        ))}
      </ul>
    </div>
  )
}

// Spotify lookups are spread out a little so a window full of suggestions
// doesn't hit Spotify's rate limit all at once.
let lookupChain = Promise.resolve()
function queued<T>(task: () => Promise<T>): Promise<T> {
  const run = lookupChain.then(task)
  lookupChain = run.then(
    () => new Promise((r) => setTimeout(r, 120)),
    () => new Promise((r) => setTimeout(r, 120)),
  )
  return run
}

function Suggestion({ song }: { song: SuggestionGroup['songs'][number] }) {
  const [match, setMatch] = useState<Track | null | undefined>(undefined)
  const mounted = useRef(true)

  useEffect(() => {
    mounted.current = true
    // A failed lookup (e.g. Spotify's rate limit) is retried a couple of
    // times; only a lookup that finds nothing means "not on Spotify".
    const attempt = (n: number): Promise<void> =>
      queued(() => findOnSpotify(song.isrc, song.title, song.artist))
        .then((t) => void (mounted.current && setMatch(t)))
        .catch(() =>
          n < 2 && mounted.current ? new Promise<void>((r) => setTimeout(r, 2000 * (n + 1))).then(() => attempt(n + 1)) : undefined,
        )
    attempt(0)
    return () => {
      mounted.current = false
    }
  }, [song])

  const image = match?.album.images?.at(-1)?.url

  function play() {
    if (!match) return
    playTrack({
      uri: match.uri,
      name: match.name,
      artists: match.artists,
      album: { id: match.album.id, name: match.album.name, image, imageLarge: match.album.images?.[0]?.url },
      duration: match.duration_ms ?? 0,
    })
  }

  function keep() {
    if (!match) return
    const added = addToBucket([match])
    toast(added ? `Added “${match.name}” to the bucket` : 'Already in the bucket')
  }

  return (
    <li
      onDoubleClick={play}
      className={`group flex items-center gap-3 rounded-lg px-2 py-1.5 transition hover:bg-white/5 ${match === null ? 'opacity-40' : ''}`}
    >
      {image ? (
        <img src={image} alt="" className="size-10 shrink-0 rounded object-cover" />
      ) : (
        <span className="grid size-10 shrink-0 place-items-center rounded bg-white/10 text-white/30">{match === undefined ? '…' : '♪'}</span>
      )}
      <span className="min-w-0 flex-1">
        <span className="block truncate text-sm font-medium">{withoutFeatures(match?.name ?? song.title)}</span>
        <span className="block truncate text-xs text-white/50">
          {match ? match.artists.map((a) => a.name).join(', ') : song.artist}
          {match === null && ' · not on Spotify'}
        </span>
        {(song.shared.length > 0 || song.year) && (
          <span className="mt-1 flex flex-wrap gap-1">
            {song.shared.map((t) => (
              <span key={t} className="rounded-full bg-white/8 px-1.5 py-px text-[10px] text-white/55">
                {t}
              </span>
            ))}
            {song.year && <span className="px-1 py-px text-[10px] text-white/35">{song.year}</span>}
          </span>
        )}
      </span>
      {match && (
        <span className="flex shrink-0 gap-1 opacity-0 transition group-hover:opacity-100 focus-within:opacity-100">
          <button onClick={play} aria-label={`Play ${match.name}`} title="Play" className="grid size-8 place-items-center rounded-full hover:bg-white/15">
            ▶
          </button>
          <button onClick={keep} aria-label={`Add ${match.name} to the bucket`} title="Add to bucket" className="grid size-8 place-items-center rounded-full text-lg hover:bg-white/15">
            +
          </button>
        </span>
      )}
    </li>
  )
}
