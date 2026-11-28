import { createContext, useCallback, useContext, useEffect, useRef, useState, type ReactNode } from 'react'
import { useLocation } from 'react-router'

// One page-wide search, opened with Ctrl/Cmd+F instead of the browser's find.
// Each page reads the query and filters its own lists.

type Search = { query: string; matches: (...texts: (string | undefined)[]) => boolean }

const SearchContext = createContext<Search>({ query: '', matches: () => true })

// Case- and accent-insensitive: "beyonce" finds "Beyoncé".
function normalize(text: string) {
  return text.normalize('NFD').replace(/\p{Diacritic}/gu, '').toLowerCase()
}

export function useSearch() {
  return useContext(SearchContext)
}

export function SearchProvider({ children }: { children: ReactNode }) {
  const location = useLocation()
  const [open, setOpen] = useState(false)
  const [query, setQuery] = useState('')
  const inputRef = useRef<HTMLInputElement>(null)
  const enabled = !['/login', '/callback'].includes(location.pathname)

  // Every page starts unfiltered.
  useEffect(() => {
    setOpen(false)
    setQuery('')
  }, [location.pathname])

  useEffect(() => {
    if (!enabled) return
    const onKeyDown = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'f') {
        e.preventDefault()
        setOpen(true)
        // Focus after render; select so a second Ctrl+F lets you retype.
        requestAnimationFrame(() => inputRef.current?.select())
      }
    }
    document.addEventListener('keydown', onKeyDown)
    return () => document.removeEventListener('keydown', onKeyDown)
  }, [enabled])

  const close = () => {
    setOpen(false)
    setQuery('')
  }

  const needle = normalize(query.trim())
  const matches = useCallback(
    (...texts: (string | undefined)[]) => !needle || texts.some((t) => t && normalize(t).includes(needle)),
    [needle],
  )

  return (
    <SearchContext.Provider value={{ query: needle, matches }}>
      {children}
      {open && enabled && (
        // Left of the account avatar, which lives in the top-right corner.
        <div data-escapable className="fixed top-4 right-16 z-40 sm:top-6 sm:right-20">
          <div className="flex w-72 max-w-[calc(100vw-6rem)] items-center gap-2 rounded-full bg-white/10 px-4 py-2 ring-1 ring-white/20 backdrop-blur-xl animate-[fade-in_150ms_ease-out]">
            <svg viewBox="0 0 24 24" className="size-4 shrink-0 text-white/50" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round">
              <circle cx="11" cy="11" r="7" />
              <path d="M20 20l-3.5-3.5" />
            </svg>
            <input
              ref={inputRef}
              autoFocus
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              onKeyDown={(e) => e.key === 'Escape' && close()}
              placeholder="Search this page"
              className="min-w-0 flex-1 bg-transparent text-sm text-white placeholder:text-white/40 focus:outline-none"
            />
            <button onClick={close} aria-label="Close search" className="text-white/40 transition hover:text-white">
              ✕
            </button>
          </div>
        </div>
      )}
    </SearchContext.Provider>
  )
}

// Renders text with the part matching the search underlined in white.
export function Highlight({ text }: { text: string }) {
  const { query } = useSearch()
  if (!query) return text
  // normalize() can change length (accents), so map back via the NFD form only
  // when lengths agree; otherwise just show the text.
  const haystack = normalize(text)
  const at = haystack.indexOf(query)
  if (at < 0 || haystack.length !== text.length) return text
  return (
    <>
      {text.slice(0, at)}
      <mark className="bg-transparent text-white underline decoration-2 underline-offset-4">
        {text.slice(at, at + query.length)}
      </mark>
      {text.slice(at + query.length)}
    </>
  )
}
