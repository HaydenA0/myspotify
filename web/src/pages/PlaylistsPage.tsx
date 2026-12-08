import { useEffect, useState } from 'react'
import { useNavigate } from 'react-router'
import { AuthError, describeError, logout } from '../auth'
import BackButton from '../components/BackButton'
import { Grid, HoverBackdrop, PlaylistCard, Section } from '../components/LibraryTiles'
import { hasMixTag } from '../lib/locks'
import { useNowPlaying } from '../lib/player'
import { useDataVersion } from '../lib/useDataVersion'
import { useSearch } from '../search'
import { getMe, getMyPlaylists, type Playlist } from '../spotify'

// Your mixes and playlists (P; P again goes back). Washed in the playing
// song's colors; hovering a cover tints it with that cover's instead.
export default function PlaylistsPage() {
  const navigate = useNavigate()
  const [playlists, setPlaylists] = useState<Playlist[] | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [hovered, setHovered] = useState<string | null>(null)
  const { matches } = useSearch()
  const version = useDataVersion()
  const playing = useNowPlaying().track
  const nowCover = playing?.album.imageLarge ?? playing?.album.image

  useEffect(() => {
    getMe()
      .then((me) => getMyPlaylists(me.id))
      .then((p) => {
        setPlaylists(p)
        setError(null) // e.g. recovered after a rate-limit block
      })
      .catch((e: Error) => {
        console.error(e)
        if (e instanceof AuthError) {
          logout()
          navigate('/login', { replace: true })
        } else {
          setError(describeError(e))
        }
      })
  }, [navigate, version])

  const shown = playlists?.filter((p) => matches(p.name))
  const mixes = shown?.filter((p) => hasMixTag(p.description)) ?? []
  const others = shown?.filter((p) => !hasMixTag(p.description)) ?? []

  return (
    <div className="relative isolate min-h-screen bg-black text-white antialiased">
      <HoverBackdrop url={hovered ?? nowCover ?? null} />
      <BackButton />

      <main className="mx-auto max-w-7xl space-y-14 px-4 pt-20 pb-14 sm:px-8 sm:pt-24">
        {error ? (
          <div className="space-y-4 text-center">
            <p className="text-neutral-400">Couldn't load your playlists: {error}</p>
            <button
              onClick={() => window.location.reload()}
              className="rounded-full border border-neutral-700 px-5 py-2 text-sm transition hover:border-white"
            >
              Retry
            </button>
          </div>
        ) : playlists === null ? (
          <Section title="Your playlists">
            <Grid>
              {Array.from({ length: 10 }, (_, i) => (
                <div key={i} className="space-y-3 animate-pulse">
                  <div className="aspect-square rounded-md bg-neutral-900" />
                  <div className="mx-auto h-4 w-3/4 rounded bg-neutral-900" />
                </div>
              ))}
            </Grid>
          </Section>
        ) : (
          <>
            {mixes.length > 0 && (
              <Section title="Mixes">
                <Grid>
                  {mixes.map((p) => (
                    <PlaylistCard key={p.id} playlist={p} onHover={setHovered} />
                  ))}
                </Grid>
              </Section>
            )}
            <Section title="Your playlists">
              {playlists.length === 0 ? (
                <p className="text-center text-neutral-500">You haven't created any playlists yet.</p>
              ) : others.length === 0 ? (
                <p className="text-center text-neutral-500">{mixes.length ? 'Only mixes match.' : 'No matches.'}</p>
              ) : (
                <Grid>
                  {others.map((p) => (
                    <PlaylistCard key={p.id} playlist={p} onHover={setHovered} />
                  ))}
                </Grid>
              )}
            </Section>
          </>
        )}
      </main>
    </div>
  )
}
