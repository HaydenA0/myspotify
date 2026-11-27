import { useSyncExternalStore } from 'react'

// Brief confirmation messages ("Added 3 songs to Workout").

type Toast = { id: number; text: string }
let toasts: Toast[] = []
const listeners = new Set<() => void>()
const emit = () => listeners.forEach((l) => l())
let nextId = 0

export function toast(text: string) {
  const id = ++nextId
  toasts = [...toasts, { id, text }]
  emit()
  setTimeout(() => {
    toasts = toasts.filter((t) => t.id !== id)
    emit()
  }, 2800)
}

export function useToasts() {
  return useSyncExternalStore(
    (l) => (listeners.add(l), () => listeners.delete(l)),
    () => toasts,
  )
}
