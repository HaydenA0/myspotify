import { createPortal } from 'react-dom'
import { useToasts } from '../lib/toast'

// Shows toast() messages near the bottom center, above the now-playing bar.
export default function Toaster() {
  const toasts = useToasts()
  return createPortal(
    <div aria-live="polite" className="pointer-events-none fixed bottom-28 left-1/2 z-[60] flex -translate-x-1/2 flex-col items-center gap-2">
      {toasts.map((t) => (
        <div
          key={t.id}
          className="glass rounded-full px-4 py-2 text-sm font-medium animate-[fade-in_150ms_ease-out]"
        >
          {t.text}
        </div>
      ))}
    </div>,
    document.body,
  )
}
