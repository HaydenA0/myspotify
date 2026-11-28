import { useSyncExternalStore } from 'react'
import type { NavigateFunction } from 'react-router'
import { getSettings } from './settings'
import { toast } from './toast'

// In-app tabs: each one is its own trail of pages (its back history), and
// switching shows the page it was last on. Kept across refreshes.

export type Tab = { id: number; stack: string[] } // stack.at(-1) is where the tab is

// pulse: a tab's dot pointed out (e.g. it already has the page you tried to
// open), with a time so pointing it out again restarts the pulse.
type State = { tabs: Tab[]; active: number; pulse?: { id: number; at: number } }

const KEY = 'tabs'
const listeners = new Set<() => void>()

function read(): State | null {
  try {
    const s = JSON.parse(localStorage.getItem(KEY) ?? 'null') as State | null
    return s?.tabs?.length && s.tabs[s.active] ? { tabs: s.tabs, active: s.active } : null // no old pulse
  } catch {
    return null
  }
}

let state: State = read() ?? { tabs: [{ id: 1, stack: [location.pathname] }], active: 0 }
let nextId = Math.max(...state.tabs.map((t) => t.id)) + 1

// Tabs that are all on the home page are one tab: the active one stays (or
// the first of them), the others close.
function mergeHomeTabs(next: State): State {
  const home = next.tabs.flatMap((t, i) => (t.stack.at(-1) === '/' ? [i] : []))
  if (home.length < 2) return next
  const keep = home.includes(next.active) ? next.active : home[0]
  const tabs = next.tabs.filter((_, i) => i === keep || !home.includes(i))
  return { ...next, tabs, active: tabs.indexOf(next.tabs[next.active]) } // the active tab is never the one closed
}

function write(next: State) {
  next = mergeHomeTabs(next)
  state = next
  try {
    localStorage.setItem(KEY, JSON.stringify(next))
  } catch {
    // storage blocked: tabs last for this visit only
  }
  listeners.forEach((l) => l())
}

export function useTabs() {
  return useSyncExternalStore(
    (l) => (listeners.add(l), () => listeners.delete(l)),
    () => state,
  )
}

// Set by the Tabs component, so tabs can be switched from anywhere.
let navigate: NavigateFunction | null = null
// The next page change comes from switching or going back, not from
// following a link, so it shouldn't be added to the tab's trail.
let quiet = false
export function connect(nav: NavigateFunction) {
  navigate = nav
}

// A page change inside the active tab: adds it to the tab's trail.
export function visited(path: string) {
  if (quiet) {
    quiet = false
    return
  }
  const tab = state.tabs[state.active]
  if (tab.stack.at(-1) === path) return
  const tabs = state.tabs.map((t, i) => (i === state.active ? { ...t, stack: [...t.stack, path].slice(-50) } : t))
  write({ ...state, tabs })
}

function show(index: number) {
  const tab = state.tabs[index]
  write({ ...state, active: index })
  quiet = true
  navigate?.(tab.stack.at(-1)!, { viewTransition: true })
}

// Opens a page in a new tab next to this one, in the background. If a tab is
// already on that page, no duplicate: its dot pulses instead.
export function openTab(path: string) {
  const existing = state.tabs.findIndex((t) => t.stack.at(-1) === path)
  if (existing !== -1) {
    write({ ...state, pulse: { id: state.tabs[existing].id, at: Date.now() } })
    toast(existing === state.active ? 'You’re already on it' : `Already open in tab ${existing + 1}`)
    return
  }
  const tabs = [...state.tabs]
  tabs.splice(state.active + 1, 0, { id: nextId++, stack: [path] })
  write({ ...state, tabs })
  if (getSettings().switchToNewTab) return show(state.active + 1)
  toast('Opened in a new tab · Alt+Tab to switch')
}

export function switchTab(index: number) {
  if (index === state.active || !state.tabs[index]) return
  show(index)
}

export function cycleTab(step: 1 | -1) {
  if (state.tabs.length < 2) return
  show((state.active + step + state.tabs.length) % state.tabs.length)
}

// Closes the active tab and shows the one before it (or after, if first).
export function closeTab() {
  if (state.tabs.length < 2) return toast('This is the only tab')
  const tabs = state.tabs.filter((_, i) => i !== state.active)
  const active = Math.max(0, state.active - 1)
  write({ tabs, active })
  quiet = true
  navigate?.(tabs[active].stack.at(-1)!, { viewTransition: true })
}

// Back within the active tab. False when the tab has nowhere to go back to.
export function tabBack() {
  const tab = state.tabs[state.active]
  if (tab.stack.length < 2) return false
  const stack = tab.stack.slice(0, -1)
  write({ ...state, tabs: state.tabs.map((t, i) => (i === state.active ? { ...t, stack } : t)) })
  quiet = true
  navigate?.(stack.at(-1)!, { viewTransition: true })
  return true
}

export const hasOtherTabs = () => state.tabs.length > 1

// Back one page in this tab (the back arrow, Escape). On a tab's first page:
// home, since the browser's history may belong to another tab.
export function goBack(nav: NavigateFunction) {
  if (tabBack()) return
  if (hasOtherTabs()) return nav('/', { viewTransition: true })
  // Going back replays the transition used to get here (the router remembers).
  if ((window.history.state?.idx ?? 0) > 0) nav(-1)
  else nav('/', { viewTransition: true })
}
