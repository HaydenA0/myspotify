import { useState } from 'react'
import { useLocation } from 'react-router'
import { invalidate, isLoggedIn } from '../auth'

// What each page shows, as the API paths to drop so the page re-reads it
// fresh from Spotify.
function stalePathsFor(pathname: string): ((path: string) => boolean) | null {
  const [, page, id] = pathname.split('/')
  if (page === 'playlist' && id) return (p) => p.startsWith(`/playlists/${id}`)
  if (page === 'album' && id) return (p) => p.startsWith(`/albums/${id}`)
  if (page === 'artist' && id) return (p) => p.startsWith(`/artists/${id}`)
  if (pathname === '/') return (p) => p.startsWith('/me/playlists')
  return null
}

// Small "Refresh" button tucked in the bottom-right corner; it only shows
// while hovered (always on touch screens, which can't hover).
export default function RefreshButton() {
  const { pathname } = useLocation()
  const [spinning, setSpinning] = useState(false)
  const stale = isLoggedIn() ? stalePathsFor(pathname) : null
  if (!stale) return null

  async function refresh() {
    if (spinning) return
    setSpinning(true)
    await invalidate(stale!) // drops cached copies and tells the page to reload
    setTimeout(() => setSpinning(false), 800)
  }

  return (
    <div className="fixed right-0 bottom-0 z-30 flex size-28 items-end justify-end p-4 sm:p-6">
      <button
        onClick={refresh}
        className={`flex items-center gap-1.5 rounded-full bg-white/10 px-3 py-1.5 text-xs font-medium text-white/80 ring-1 ring-white/15 backdrop-blur-xl transition-opacity duration-200 hover:bg-white/20 hover:text-white focus-visible:opacity-100 [@media(hover:none)]:opacity-100 [:hover>&]:opacity-100 ${
          spinning ? 'opacity-100' : 'opacity-0'
        }`}
      >
        <svg
          viewBox="0 0 24 24"
          className={`size-3.5 ${spinning ? 'animate-spin' : ''}`}
          fill="none"
          stroke="currentColor"
          strokeWidth="2.5"
          strokeLinecap="round"
          strokeLinejoin="round"
        >
          <path d="M21 12a9 9 0 1 1-2.64-6.36" />
          <path d="M21 4v5h-5" />
        </svg>
        Refresh
      </button>
    </div>
  )
}
