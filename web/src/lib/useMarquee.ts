import { useEffect, useRef, useState } from 'react'

export type Box = { left: number; top: number; width: number; height: number } // page coordinates

// Rubber-band selection: press anywhere on the page and drag with the mouse;
// the box runs from that point to the cursor and every row inside it is
// reported. A press that doesn't move is reported via onEmptyClick (when not
// on a row). Scrolls near the window's top/bottom edge. Touch is left alone
// (dragging there means scrolling).
export function useMarquee({
  enabled,
  rows,
  isBlocked,
  onStart,
  onChange,
  onEmptyClick,
  ignore,
}: {
  enabled: boolean
  ignore?: (e: PointerEvent) => boolean // presses meant for something else
  rows: () => Iterable<[string, HTMLElement]>
  isBlocked: () => boolean // e.g. a song is being dragged instead
  onStart: (additive: boolean) => void
  onChange: (keys: Set<string>) => void
  onEmptyClick: () => void
}) {
  const [box, setBox] = useState<Box | null>(null)
  const justEnded = useRef(false) // lets the caller swallow the click that ends a box
  const cleanup = useRef<() => void>(() => {})
  const latest = useRef({ rows, isBlocked, onStart, onChange, onEmptyClick, ignore })
  latest.current = { rows, isBlocked, onStart, onChange, onEmptyClick, ignore }

  useEffect(() => {
    if (!enabled) return
    document.addEventListener('pointerdown', onPointerDown)
    return () => {
      document.removeEventListener('pointerdown', onPointerDown)
      cleanup.current()
    }
  }, [enabled])

  function onPointerDown(e: PointerEvent) {
    if (e.pointerType !== 'mouse' || e.button !== 0) return
    if (latest.current.ignore?.(e)) return
    const target = e.target as HTMLElement
    // Controls keep their own behavior; links inside song rows still start a box.
    const onRow = !!target.closest('[data-row]')
    if (target.closest('button, input, textarea, [role="dialog"], [data-modal], [data-no-marquee]')) return
    if (!onRow && target.closest('a')) return
    const { rows, isBlocked, onStart, onChange, onEmptyClick } = latest.current
    const start = { x: e.clientX + window.scrollX, y: e.clientY + window.scrollY }
    const additive = e.ctrlKey || e.metaKey || e.shiftKey
    let pointer = { x: e.clientX, y: e.clientY }
    let active = false
    let frame = 0

    const update = () => {
      frame = 0
      const x = pointer.x + window.scrollX
      const y = pointer.y + window.scrollY
      const rect = { left: Math.min(start.x, x), top: Math.min(start.y, y), right: Math.max(start.x, x), bottom: Math.max(start.y, y) }
      setBox({ left: rect.left, top: rect.top, width: rect.right - rect.left, height: rect.bottom - rect.top })
      const hits = new Set<string>()
      for (const [key, el] of rows()) {
        const r = el.getBoundingClientRect()
        const top = r.top + window.scrollY
        const left = r.left + window.scrollX
        if (top < rect.bottom && top + r.height > rect.top && left < rect.right && left + r.width > rect.left) hits.add(key)
      }
      onChange(hits)
    }
    const schedule = () => (frame ||= requestAnimationFrame(update))

    // Scroll while the pointer is near the window's top or bottom edge.
    const EDGE = 60
    const autoScroll = window.setInterval(() => {
      if (!active) return
      const dy = pointer.y < EDGE ? pointer.y - EDGE : pointer.y > window.innerHeight - EDGE ? pointer.y - (window.innerHeight - EDGE) : 0
      if (dy) {
        window.scrollBy(0, dy / 2)
        schedule()
      }
    }, 16)

    const onMove = (ev: PointerEvent) => {
      pointer = { x: ev.clientX, y: ev.clientY }
      if (!active) {
        if (isBlocked()) return stop()
        if (Math.hypot(ev.clientX - e.clientX, ev.clientY - e.clientY) < 6) return
        active = true
        document.body.style.userSelect = 'none'
        onStart(additive)
      }
      schedule()
    }
    const onUp = () => {
      if (active) {
        justEnded.current = true
        setTimeout(() => (justEnded.current = false))
      } else if (!onRow && !isBlocked()) {
        onEmptyClick()
      }
      stop()
    }
    function stop() {
      cancelAnimationFrame(frame)
      clearInterval(autoScroll)
      window.removeEventListener('pointermove', onMove)
      window.removeEventListener('pointerup', onUp)
      document.body.style.userSelect = ''
      setBox(null)
      cleanup.current = () => {}
    }
    window.addEventListener('pointermove', onMove)
    window.addEventListener('pointerup', onUp)
    cleanup.current = stop
  }

  return { box, justEnded }
}
