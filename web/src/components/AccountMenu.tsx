import { useEffect, useRef, useState } from 'react'
import type { User } from '../spotify'

// Avatar button; clicking it opens a small popover whose "Log out" button is
// the confirmation step.
export default function AccountMenu({ user, onLogout }: { user: User; onLogout: () => void }) {
  const [open, setOpen] = useState(false)
  const ref = useRef<HTMLDivElement>(null)

  useEffect(() => {
    if (!open) return
    const onPointerDown = (e: PointerEvent) => {
      if (!ref.current?.contains(e.target as Node)) setOpen(false)
    }
    const onKeyDown = (e: KeyboardEvent) => e.key === 'Escape' && setOpen(false)
    document.addEventListener('pointerdown', onPointerDown)
    document.addEventListener('keydown', onKeyDown)
    return () => {
      document.removeEventListener('pointerdown', onPointerDown)
      document.removeEventListener('keydown', onKeyDown)
    }
  }, [open])

  const avatar = user.images[0]?.url

  return (
    <div ref={ref} className="relative">
      <button
        onClick={() => setOpen((o) => !o)}
        aria-label="Account"
        aria-expanded={open}
        className="block size-8 overflow-hidden rounded-full ring-1 ring-neutral-800 transition hover:ring-white focus:outline-none focus-visible:ring-white"
      >
        {avatar ? (
          <img src={avatar} alt="" className="size-full object-cover" />
        ) : (
          <span className="grid size-full place-items-center bg-neutral-800 text-sm font-medium">
            {user.display_name.charAt(0).toUpperCase()}
          </span>
        )}
      </button>

      {open && (
        <div className="glass absolute right-0 top-full mt-2 rounded-lg p-1 animate-[fade-in_100ms_ease-out]">
          <button
            onClick={onLogout}
            className="glass-hover relative block whitespace-nowrap rounded px-3 py-1.5 text-sm font-medium transition"
          >
            Log out
          </button>
        </div>
      )}
    </div>
  )
}
