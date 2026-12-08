import { useEffect, useRef } from 'react'
import { useLocation, useNavigate } from 'react-router'
import { isLoggedIn } from '../auth'
import { closeFullPlayer, openFullPlayer } from '../lib/events'
import { goBack } from '../lib/tabs'
import { loadCatalogues } from '../lib/catalogues'

// H goes home, and H again back where you were. C opens your catalogues
// (pages/CataloguesPage), P your playlists, S what you've saved; the same key
// again goes back. The catalogues are read from your playlists once per
// visit (and kept for the next).
const PAGES: Record<string, string> = { c: '/catalogues', p: '/playlists', s: '/saved' }

export default function CataloguesKey() {
  const location = useLocation()
  const navigate = useNavigate()
  const enabled = isLoggedIn() && !['/login', '/callback'].includes(location.pathname)
  const returnTo = useRef<{ path: string; full: boolean } | null>(null) // where H on the home page goes back to

  useEffect(() => {
    if (enabled) loadCatalogues().catch((e) => console.error(e))
  }, [enabled])

  useEffect(() => {
    if (!enabled) return
    const onKeyDown = (e: KeyboardEvent) => {
      if ((e.target as HTMLElement).closest('input, textarea, select, [contenteditable="true"]')) return
      if (e.ctrlKey || e.metaKey || e.altKey || e.shiftKey) return
      const key = e.key.toLowerCase()
      const fullPlayer = document.querySelector('[role="dialog"][aria-label="Now playing"]')
      // Another window on top (the full player only for H).
      if (document.querySelector(fullPlayer ? '[data-modal]:not([aria-label="Now playing"])' : '[data-modal]')) return
      if (key === 'h') {
        // H: home, remembering where you were (and whether the full player
        // was open); H again on the home page takes you back there.
        e.preventDefault()
        if (window.location.pathname !== '/') {
          returnTo.current = { path: window.location.pathname, full: !!fullPlayer }
          navigate('/', { viewTransition: true })
        } else if (fullPlayer) {
          returnTo.current = { path: '/', full: true }
          closeFullPlayer() // stay home
        } else if (returnTo.current) {
          const { path, full } = returnTo.current
          returnTo.current = null
          if (path !== '/') navigate(path, { viewTransition: true })
          if (full) setTimeout(openFullPlayer, path !== '/' ? 400 : 0) // once the page is there
        }
      } else if (fullPlayer) {
        return
      } else if (key in PAGES) {
        // C: catalogues, P: playlists, S: saved; the same key again goes back.
        e.preventDefault()
        if (window.location.pathname === PAGES[key]) goBack(navigate)
        else navigate(PAGES[key], { viewTransition: true })
      }
    }
    document.addEventListener('keydown', onKeyDown)
    return () => document.removeEventListener('keydown', onKeyDown)
  }, [enabled, navigate])

  return null
}
