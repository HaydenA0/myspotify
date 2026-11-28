import { useEffect } from 'react'
import { useLocation, useNavigate } from 'react-router'
import { isLoggedIn } from '../auth'
import { goBack } from '../lib/tabs'
import { loadCatalogues } from '../lib/catalogues'

// C opens your catalogues (pages/CataloguesPage); C again goes back. The
// list is read from your playlists once per visit (and kept for the next).
export default function CataloguesKey() {
  const location = useLocation()
  const navigate = useNavigate()
  const enabled = isLoggedIn() && !['/login', '/callback'].includes(location.pathname)
  const onPage = location.pathname === '/catalogues'

  useEffect(() => {
    if (enabled) loadCatalogues().catch((e) => console.error(e))
  }, [enabled])

  useEffect(() => {
    if (!enabled) return
    const onKeyDown = (e: KeyboardEvent) => {
      if ((e.target as HTMLElement).closest('input, textarea, select, [contenteditable="true"]')) return
      if (document.querySelector('[data-modal]')) return // a window is open on top
      if (e.key.toLowerCase() !== 'c' || e.ctrlKey || e.metaKey || e.altKey || e.shiftKey) return
      e.preventDefault()
      if (onPage) goBack(navigate)
      else navigate('/catalogues', { viewTransition: true })
    }
    document.addEventListener('keydown', onKeyDown)
    return () => document.removeEventListener('keydown', onKeyDown)
  }, [enabled, onPage, navigate])

  return null
}
