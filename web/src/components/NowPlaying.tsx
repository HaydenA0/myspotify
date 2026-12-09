import { useCallback, useEffect, useRef, useState } from 'react'
import { useLocation, useNavigate } from 'react-router'
import { songState } from '../lib/songLink'
import { playingPath } from '../lib/run'
import { addToBucket } from '../lib/bucket'
import { toast } from '../lib/toast'
import { isLoggedIn } from '../auth'
import CrossfadeImage from './CrossfadeImage'
import FullPlayer from './FullPlayer'
import EpicMode from './EpicMode'
import { HoldForAbout } from './Genius'
import BackToMain from './BackToMain'
import LoopTag from './LoopTag'
import { onCloseFullPlayer, onOpenFullPlayer } from '../lib/events'
import { coverColor } from '../lib/color'
import { useSongFont } from '../lib/genreFont'
import type { Track } from '../spotify'
import { currentPosition, next, previous, seekBy, startPlayer, toggleRepeatOne, togglePlay, useNowPlaying } from '../lib/player'
import { withoutFeatures } from '../lib/title'

// What's playing, at the bottom: cover, song, artist and a thin progress
// line in the cover's color (grey while paused). Controlled by keys only:
// Space, ← / →, Shift+← / →, R. Click it or press F for the full player.
export default function NowPlaying() {
  const { pathname } = useLocation()
  const enabled = isLoggedIn() && !['/login', '/callback'].includes(pathname)
  const navigate = useNavigate()
  const now = useNowPlaying()
  const { track, paused, repeat, device, context } = now
  const font = useSongFont(track) // the song's font, as in the full player
  const [accent, setAccent] = useState('rgb(255 255 255)')
  const fill = useRef<HTMLDivElement>(null)
  const [full, setFull] = useState(false)
  const [closing, setClosing] = useState(false)
  // Let the closing animation finish before it unmounts.
  const closeFull = () => {
    setClosing(true)
    setTimeout(() => {
      setFull(false)
      setClosing(false)
    }, 260)
  }
  useEffect(() => setFull(false), [pathname]) // e.g. after "Playing from" took you somewhere
  useEffect(() => onOpenFullPlayer(() => setFull(true)), []) // e.g. the home page's now-playing card
  useEffect(() => onCloseFullPlayer(() => fullRef.current && closeFull()), []) // e.g. H on the home page
  const fullRef = useRef(full)
  fullRef.current = full
  // Epic mode: F twice, quickly. The first F's full player is put back as it
  // was (unseen, under epic mode).
  const [epic, setEpic] = useState(false)
  const lastF = useRef<{ at: number; wasFull: boolean } | null>(null)
  const closeEpic = useCallback(() => setEpic(false), [])

  useEffect(() => {
    if (enabled) startPlayer()
  }, [enabled])

  useEffect(() => {
    if (track?.album.image) coverColor(track.album.image).then(setAccent)
  }, [track?.album.image])

  // B: the playing song into the bucket.
  const nowRef = useRef(now)
  nowRef.current = now
  const bucketPlaying = () => {
    const t = nowRef.current.track
    if (!t) return
    const added = addToBucket([
      {
        id: t.uri.startsWith('spotify:track:') ? t.uri.split(':')[2] : null,
        uri: t.uri,
        name: t.name,
        type: 'track',
        artists: t.artists,
        album: { id: t.album.id, name: t.album.name, images: t.album.image ? [{ url: t.album.image }] : undefined },
        duration_ms: t.duration || undefined,
      } as Track,
    ])
    toast(added ? `Put “${t.name}” in the bucket` : `“${t.name}” is already in the bucket`)
  }

  // Move the progress line smoothly without re-rendering every frame.
  useEffect(() => {
    let frame = 0
    const tick = () => {
      if (fill.current && now.track) {
        const { duration } = now.track
        fill.current.style.width = duration ? `${(currentPosition(now) / duration) * 100}%` : '0%'
      }
      frame = requestAnimationFrame(tick)
    }
    tick()
    return () => cancelAnimationFrame(frame)
  }, [now])

  useEffect(() => {
    if (!enabled) return
    const onKeyDown = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement
      if (target.closest('input, textarea, select, [contenteditable="true"]')) return
      const plain = !e.shiftKey && !e.ctrlKey && !e.metaKey && !e.altKey
      if (e.key === ' ' && !e.ctrlKey && !e.metaKey && !e.altKey) {
        if (target.closest('button, a, [role="menuitem"]')) return // Space activates those
        e.preventDefault()
        togglePlay()
      } else if (e.shiftKey && !e.ctrlKey && !e.altKey && e.key === 'ArrowRight') {
        e.preventDefault()
        next()
      } else if (e.shiftKey && !e.ctrlKey && !e.altKey && e.key === 'ArrowLeft') {
        e.preventDefault()
        previous()
      } else if (plain && (e.key === 'ArrowRight' || e.key === 'ArrowLeft')) {
        // ← / → skip 5 seconds (↑ ↓ are left to song selection).
        e.preventDefault()
        seekBy(e.key === 'ArrowRight' ? 5000 : -5000)
      } else if (plain && e.key.toLowerCase() === 'r') {
        toggleRepeatOne()
      } else if (plain && e.key.toLowerCase() === 'b') {
        bucketPlaying()
      } else if (plain && e.key.toLowerCase() === 'f') {
        if (e.repeat) return
        const last = lastF.current
        if (last && Date.now() - last.at < 350) {
          lastF.current = null
          if (fullRef.current !== last.wasFull) {
            if (last.wasFull) setFull(true)
            else closeFull()
          }
          setEpic(true)
          return
        }
        lastF.current = { at: Date.now(), wasFull: fullRef.current }
        if (fullRef.current) closeFull()
        else setFull(true)
      }
    }
    document.addEventListener('keydown', onKeyDown)
    return () => document.removeEventListener('keydown', onKeyDown)
  }, [enabled])

  // Room at the bottom of every page so the bar never covers content. Not on
  // the home page, whose big now-playing card does the same job (the keys and
  // the full player still work there).
  const visible = enabled && !!track
  const barShown = visible && pathname !== '/'
  useEffect(() => {
    document.body.style.paddingBottom = barShown ? '6rem' : ''
  }, [barShown])

  if (!visible) return null

  // The song name takes you where it's playing from (a playlist or album),
  // else to its album, with the song pointed out there.
  const [, kind, contextId] = context?.split(':') ?? []
  const origin =
    (contextId && (kind === 'playlist' || kind === 'album') && playingPath(context, track.uri)) || (track.album.id ? `/album/${track.album.id}` : null)
  const goToOrigin = (e: React.MouseEvent) => {
    if (!origin) return
    e.stopPropagation() // not the full player
    navigate(origin, { viewTransition: true, state: songState(track.uri) })
  }

  return (
    <>
      {full && <FullPlayer closing={closing} onClose={closeFull} />}
      {epic && <EpicMode onClose={closeEpic} />}
      {/* Not over the full player or epic mode: only on the pages. */}
      {!full && !epic && <BackToMain besideBar={barShown} accent={accent} />}
      {barShown && (
        <button
          onClick={() => setFull(true)}
          onMouseDown={(e) => e.preventDefault()} // don't take focus, so Space stays play/pause
          aria-label="Open the player"
          // Its own transition group, so it stays put while pages change.
          className="glass song-colors fixed bottom-6 left-1/2 z-40 block [view-transition-name:now-playing] w-[min(26rem,calc(100vw-11rem))] -translate-x-1/2 overflow-hidden rounded-2xl text-left hover:brightness-110"
          style={{ ['--accent' as string]: accent }}
        >
          <div className="flex items-center gap-3 p-2 pr-4">
            <span className={`size-11 shrink-0 overflow-hidden rounded-lg transition duration-300 ${paused ? 'opacity-50 grayscale' : ''}`}>
              <CrossfadeImage
                src={track.album.image}
                className="size-full object-cover"
                fallback={<span className="grid size-full place-items-center bg-white/10 text-white/30">♪</span>}
              />
            </span>
            <div className="min-w-0 flex-1">
              <p className={`truncate text-sm font-bold transition-colors ${paused ? 'text-white/60' : ''}`} style={font}>
                {/* A span, not a link: the bar itself is a button. */}
                <HoldForAbout track={track}>
                  <span onClick={goToOrigin} className={origin ? 'cursor-pointer hover:underline underline-offset-2' : ''}>
                    {withoutFeatures(track.name)}
                  </span>
                </HoldForAbout>
              </p>
              <p className="truncate text-xs text-white/50">
                {track.artists.map((a) => a.name).join(', ')}
                {device && !device.here && <span className="text-white/35"> · on {device.name}</span>}
              </p>
            </div>
            {repeat === 'track' && (
              <span title="Repeating this song" className="shrink-0 text-xs font-bold text-white/70">
                R
              </span>
            )}
            {repeat !== 'track' && <LoopTag accent={accent} className="shrink-0 text-[10px] font-bold tracking-[0.15em] text-white/70" />}
          </div>
          <div className="h-[3px] bg-white/10">
            <div
              ref={fill}
              className="song-colors h-full"
              style={{ backgroundColor: paused ? 'rgb(255 255 255 / 0.3)' : accent }}
            />
          </div>
        </button>
      )}
    </>
  )
}
