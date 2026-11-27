import { useEffect, useState } from 'react'
import { useLocation } from 'react-router'
import { isLoggedIn } from '../auth'
import { useBucket } from '../lib/bucket'
import BucketWindow from './BucketWindow'

// Small bucket badge in the bottom-left corner, shown once it holds songs;
// click it to open the bucket window.
export default function Bucket() {
  const songs = useBucket()
  const { pathname } = useLocation()
  const [open, setOpen] = useState(false)

  useEffect(() => setOpen(false), [pathname])

  if (!isLoggedIn() || ['/login', '/callback'].includes(pathname)) return null

  return (
    <>
      {songs.length > 0 && (
        <button
          onClick={() => setOpen(true)}
          aria-label={`Bucket, ${songs.length} songs`}
          className="glass fixed bottom-4 left-4 z-40 flex items-center gap-2 rounded-full py-1.5 pr-3 pl-2.5 text-sm font-medium transition hover:brightness-125 sm:bottom-6 sm:left-6"
        >
          <svg viewBox="0 0 24 24" className="size-4" fill="none" stroke="currentColor" strokeWidth="2" strokeLinejoin="round">
            <path d="M4 7h16l-1.6 12.2a2 2 0 0 1-2 1.8H7.6a2 2 0 0 1-2-1.8L4 7Z" />
            <path d="M8 7a4 4 0 0 1 8 0" strokeLinecap="round" />
          </svg>
          <span className="tabular-nums">{songs.length}</span>
        </button>
      )}
      {/* Stays open even if the bucket is emptied, so you can see that. */}
      {open && <BucketWindow onClose={() => setOpen(false)} />}
    </>
  )
}
