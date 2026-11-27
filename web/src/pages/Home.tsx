import { useEffect, useState } from 'react'
import { Link, useNavigate } from 'react-router'
import { AuthError, describeError, logout } from '../auth'
import AccountMenu from '../components/AccountMenu'
import { useDataVersion } from '../lib/useDataVersion'
import { Highlight, useSearch } from '../search'
import { getMe, getMyPlaylists, type Playlist, type User } from '../spotify'

export default function Home() {
  const navigate = useNavigate()
  const [user, setUser] = useState<User | null>(null)
  const [playlists, setPlaylists] = useState<Playlist[] | null>(null)
  const [error, setError] = useState<string | null>(null)
  const { matches } = useSearch()
  const version = useDataVersion()
  const shown = playlists?.filter((p) => matches(p.name))

  useEffect(() => {
    getMe()
      .then((me) => {
        setUser(me)
        return getMyPlaylists(me.id)
      })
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

  function signOut() {
    logout()
    navigate('/login', { replace: true })
  }

  return (
    <div className="min-h-screen bg-black text-white antialiased">
      {/* Invisible hover zone in the top-right corner. The avatar only shows
          while hovered, focused via keyboard, or with its menu open; touch
          screens can't hover, so it always shows there. */}
      {user && (
        <div className="fixed top-0 right-0 z-10 flex size-28 items-start justify-end p-4 sm:p-6">
          <div className="opacity-0 transition-opacity duration-200 [@media(hover:none)]:opacity-100 [:hover>&]:opacity-100 focus-within:opacity-100 has-[[aria-expanded=true]]:opacity-100">
            <AccountMenu user={user} onLogout={signOut} />
          </div>
        </div>
      )}

      <main className="mx-auto max-w-7xl px-4 sm:px-8 pt-20 pb-14 sm:pt-24">
        <h1 className="mb-10 text-center text-3xl sm:text-4xl font-bold tracking-tight">
          Your playlists
        </h1>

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
          <Grid>
            {Array.from({ length: 10 }, (_, i) => (
              <div key={i} className="space-y-3 animate-pulse">
                <div className="aspect-square rounded-md bg-neutral-900" />
                <div className="mx-auto h-4 w-3/4 rounded bg-neutral-900" />
              </div>
            ))}
          </Grid>
        ) : playlists.length === 0 ? (
          <p className="text-center text-neutral-500">You haven't created any playlists yet.</p>
        ) : shown!.length === 0 ? (
          <p className="text-center text-neutral-500">No matches.</p>
        ) : (
          <Grid>
            {shown!.map((p) => (
              <PlaylistCard key={p.id} playlist={p} />
            ))}
          </Grid>
        )}
      </main>
    </div>
  )
}

function Grid({ children }: { children: React.ReactNode }) {
  return (
    // Flex-wrap rather than CSS grid so a partly filled last row stays centered.
    // Each card is sized as if in an N-column grid (N-1 gaps of 1.25rem).
    <div className="flex flex-wrap justify-center gap-x-5 gap-y-8 *:w-[calc((100%-1.25rem)/2)] sm:*:w-[calc((100%-2.5rem)/3)] md:*:w-[calc((100%-3.75rem)/4)] lg:*:w-[calc((100%-5rem)/5)]">
      {children}
    </div>
  )
}

function PlaylistCard({ playlist }: { playlist: Playlist }) {
  const cover = playlist.images?.[0]?.url

  return (
    <Link to={`/playlist/${playlist.id}`} className="group block text-center space-y-3 focus:outline-none">
      <div className="aspect-square overflow-hidden rounded-md bg-neutral-900 ring-1 ring-neutral-800 transition group-hover:ring-white group-focus-visible:ring-white">
        {cover ? (
          <img
            src={cover}
            alt=""
            loading="lazy"
            className="size-full object-cover transition duration-500 group-hover:scale-105"
          />
        ) : (
          <div className="size-full grid place-items-center text-4xl text-neutral-700">♪</div>
        )}
      </div>
      <p className="truncate font-bold"><Highlight text={playlist.name} /></p>
    </Link>
  )
}
