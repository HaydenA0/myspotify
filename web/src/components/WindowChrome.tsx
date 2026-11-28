import { useEffect } from 'react'
import { useSettings } from '../lib/settings'

// Makes the browser window behave like an app:
// - No link preview: Chromium shows a link's address at the bottom left while
//   it's hovered, so links inside the app lose their href when hovered (kept
//   in data-href); React Router still navigates them on click.
// - Closing the window pauses this computer's player: the window holds a
//   connection to the server, which pauses Soloist a few seconds after the
//   last one drops (a refresh reconnects in time). See src/window.rs.
export default function WindowChrome() {
  useEffect(() => {
    const onPointerOver = (e: PointerEvent) => {
      const link = (e.target as Element).closest?.<HTMLAnchorElement>('a[href]')
      if (!link || new URL(link.href).origin !== window.location.origin) return
      link.dataset.href = link.getAttribute('href')!
      link.removeAttribute('href')
    }
    document.addEventListener('pointerover', onPointerOver, true)
    return () => document.removeEventListener('pointerover', onPointerOver, true)
  }, [])

  // Without this connection the server has no window to miss, so it never pauses.
  const { pauseOnClose } = useSettings()
  useEffect(() => {
    if (!pauseOnClose) return
    const presence = new EventSource('/api/window') // reconnects on its own after a server restart
    return () => presence.close()
  }, [pauseOnClose])
  return null
}
