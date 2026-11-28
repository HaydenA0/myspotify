import { useEffect, useState } from 'react'
import { useLocation } from 'react-router'
import { isLoggedIn } from '../auth'
import { useBucket } from '../lib/bucket'
import BucketWindow from './BucketWindow'
import { onOpenBucket } from '../lib/events'

// Small bucket badge in the bottom-left corner, once it holds songs: hidden
// until the mouse comes near. Click it to open the bucket window.
export default function Bucket() {
  const songs = useBucket()
  const { pathname } = useLocation()
  const [open, setOpen] = useState(false)

  useEffect(() => setOpen(false), [pathname])
  useEffect(() => onOpenBucket(() => setOpen(true)), []) // e.g. the home page's bucket row

  if (!isLoggedIn() || ['/login', '/callback'].includes(pathname)) return null

  return (
    <>
      {songs.length > 0 && (
        // Invisible hover zone in the corner; the badge fades in when the
        // mouse comes near (always shown on touch screens, which can't hover).
        <div className="fixed bottom-0 left-0 z-40 flex size-28 items-end p-4 sm:p-6">
          <button
            onClick={() => setOpen(true)}
            aria-label={`Bucket, ${songs.length} songs`}
            className="glass flex items-center gap-2 rounded-full py-1.5 pr-3 pl-2.5 text-sm font-medium opacity-0 transition hover:brightness-125 focus-visible:opacity-100 [@media(hover:none)]:opacity-100 [:hover>&]:opacity-100"
          >
            <svg viewBox="0 0 24 24" className="size-4" fill="none" stroke="currentColor" strokeWidth="2" strokeLinejoin="round">
              <path d="M4 7h16l-1.6 12.2a2 2 0 0 1-2 1.8H7.6a2 2 0 0 1-2-1.8L4 7Z" />
              <path d="M8 7a4 4 0 0 1 8 0" strokeLinecap="round" />
            </svg>
            <span className="tabular-nums">{songs.length}</span>
          </button>
        </div>
      )}
      {/* Stays open even if the bucket is emptied, so you can see that. */}
      {open && <BucketWindow onClose={() => setOpen(false)} />}
    </>
  )
}
