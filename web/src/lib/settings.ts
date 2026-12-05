import { useSyncExternalStore } from 'react'

// App settings, set in the profile menu and kept in this browser. The
// background ones are applied as CSS variables on <html> (see index.css).

export type Settings = {
  backdropBrightness: number // 0–100: how strongly the blurred cover shows through
  backdropBlur: number // px
  backdropMotion: boolean // the slow drift
  twoColumns: boolean // song lists in two columns on wide windows
  switchToNewTab: boolean // right-click opens a tab and goes to it (else in the background)
  pauseOnClose: boolean // closing the window pauses this computer's player
  cataloguesByArtist: boolean // the catalogues page in artist sections (else one grid)
  songTransition: number // seconds the picture takes to change when a song fades into the next
  beatSync: boolean // the full player's background and lyrics move with the beat
  beatIntensity: number // 0–100
  beatDelay: number // ms the beats are held back to match the speakers
  geniusTextSize: number // rem: the text in Genius windows (Ctrl+= / Ctrl+- there)
}

export const DEFAULTS: Settings = {
  backdropBrightness: 50,
  backdropBlur: 100,
  backdropMotion: true,
  twoColumns: true,
  switchToNewTab: false,
  pauseOnClose: true,
  cataloguesByArtist: true,
  songTransition: 4,
  beatSync: true,
  beatIntensity: 100,
  beatDelay: 150,
  geniusTextSize: 1.05,
}

const KEY = 'settings'
const listeners = new Set<() => void>()

function read(): Settings {
  try {
    return { ...DEFAULTS, ...JSON.parse(localStorage.getItem(KEY) ?? '{}') }
  } catch {
    return DEFAULTS
  }
}

let settings = read()
apply(settings)

function apply(s: Settings) {
  const root = document.documentElement.style
  const b = s.backdropBrightness / 100
  root.setProperty('--backdrop-opacity', String(0.35 + b * 0.65)) // the cover itself
  root.setProperty('--backdrop-shade', String(Math.min(1, 1.25 - b * 0.9))) // the dark gradient over it
  root.setProperty('--backdrop-blur', `${s.backdropBlur}px`)
  root.setProperty('--backdrop-motion', s.backdropMotion ? 'running' : 'paused')
}

export function getSettings() {
  return settings
}

export function updateSettings(change: Partial<Settings>) {
  settings = { ...settings, ...change }
  try {
    localStorage.setItem(KEY, JSON.stringify(settings))
  } catch {
    // storage blocked: settings last for this visit only
  }
  apply(settings)
  listeners.forEach((l) => l())
}

export function useSettings() {
  return useSyncExternalStore(
    (l) => (listeners.add(l), () => listeners.delete(l)),
    () => settings,
  )
}
