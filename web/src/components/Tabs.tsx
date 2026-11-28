import { useEffect, useRef } from 'react'
import { useLocation, useNavigate } from 'react-router'
import { closeTab, connect, cycleTab, goBack, openTab, switchTab, useTabs, visited } from '../lib/tabs'

const TAB_PAGE = /^\/(album|playlist|artist|catalogue)\/[^/]+$/

// The tabs as dots in the top-left corner (the open one glowing), plus their
// keys: Alt+Tab / Alt+Shift+Tab to switch, Alt+\ to close. Right-clicking a
// link to an album, playlist or artist opens it in a new tab.
export default function Tabs() {
  const location = useLocation()
  const navigate = useNavigate()
  const { tabs, active, pulse } = useTabs()

  const navigateRef = useRef(navigate)
  navigateRef.current = navigate
  useEffect(() => connect(navigate), [navigate])
  useEffect(() => {
    if (!['/login', '/callback'].includes(location.pathname)) visited(location.pathname)
  }, [location.key, location.pathname])

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (!e.altKey || e.ctrlKey || e.metaKey) return
      if (e.key === 'Tab') {
        e.preventDefault()
        cycleTab(e.shiftKey ? -1 : 1)
      } else if (e.code === 'Backslash' || e.key === '\\') {
        e.preventDefault()
        closeTab()
      }
    }
    // Capture, before the page's own right-click menus (song rows, the page).
    const onContextMenu = (e: MouseEvent) => {
      // data-href: a hovered link, its href set aside (see WindowChrome).
      const link = (e.target as Element).closest<HTMLAnchorElement>('a[href], a[data-href]')
      if (!link) return
      const { pathname, origin } = new URL(link.getAttribute('href') ?? link.dataset.href!, window.location.href)
      if (origin !== window.location.origin || !TAB_PAGE.test(pathname)) return
      e.preventDefault()
      e.stopPropagation()
      openTab(pathname)
    }
    // Escape goes back a page, unless it has something else to do: closing a
    // window, menu or search, or clearing a selection. On window, so it runs
    // after those (on document); what they close is still on screen here.
    const onEscape = (e: KeyboardEvent) => {
      if (e.key !== 'Escape' || e.shiftKey || e.ctrlKey || e.metaKey || e.altKey || e.defaultPrevented) return
      if ((e.target as HTMLElement).closest('input, textarea, select, [contenteditable="true"]')) return
      if (document.querySelector('[data-modal], [role="dialog"], [role="menu"], [data-escapable], [data-row][data-selected="true"]')) return
      if (window.location.pathname === '/') return
      goBack(navigateRef.current)
    }
    document.addEventListener('keydown', onKeyDown)
    document.addEventListener('contextmenu', onContextMenu, true)
    window.addEventListener('keydown', onEscape)
    return () => {
      window.removeEventListener('keydown', onEscape)
      document.removeEventListener('keydown', onKeyDown)
      document.removeEventListener('contextmenu', onContextMenu, true)
    }
  }, [])

  if (tabs.length < 2) return null
  // Beside the back button on pages that have one.
  const besideBack = location.pathname !== '/'
  return (
    <nav
      aria-label="Tabs"
      className={`fixed top-4 z-30 flex h-9 items-center gap-2.5 [view-transition-name:tabs] sm:top-6 ${besideBack ? 'left-16 sm:left-[4.5rem]' : 'left-5 sm:left-7'}`}
    >
      {tabs.map((t, i) => (
        <button
          key={t.id}
          onClick={() => switchTab(i)}
          aria-label={`Tab ${i + 1}`}
          aria-current={i === active ? 'page' : undefined}
          className="grid size-4 place-items-center"
        >
          <span
            // A new key restarts the pulse when the same tab is pointed out again.
            key={pulse?.id === t.id ? pulse.at : 0}
            className={`size-2 rounded-full transition duration-300 ${
              i === active ? 'bg-white shadow-[0_0_6px_2px_rgb(255_255_255/0.75)]' : 'bg-white/25 hover:bg-white/50'
            } ${pulse?.id === t.id ? 'animate-[tab-pulse_0.5s_ease-out_3]' : ''}`}
          />
        </button>
      ))}
    </nav>
  )
}
