import { useEffect, useRef } from 'react'
import { currentPosition, type NowPlaying } from './player'
import { getSettings, useSettings } from './settings'

// Beats and energy of what's playing (src/beats.rs), as CSS variables on an
// element, updated every frame without re-rendering:
//   --beat   0..1, jumps on a beat and dies away in ~0.3 s
//   --energy 0..1, how loud/busy the music is now, smoothed
//   --surge  0..1, rises through a song change (the last 4 s of a song and
//            the first 4 s of the next): brighter colors, a harder kick
// Events are held back by the "Beat delay" setting, since the speakers
// (Bluetooth especially) play the sound a little after the app hears it.

// One reading from the server (src/beats.rs), ~20 a second.
type Reading = {
  energy: number
  beat: number | null // kick
  snare: number | null
  hat: number
  bass: number
  bright: number
  build: number
  drop: boolean
  quiet: number
}
type Listener = (e: Reading) => void
const listeners = new Set<Listener>()
let source: EventSource | null = null

function subscribe(listener: Listener) {
  listeners.add(listener)
  if (!source) {
    source = new EventSource('/api/beats')
    source.onmessage = (m) => {
      const event = JSON.parse(m.data) as Reading
      const delay = getSettings().beatDelay
      setTimeout(() => listeners.forEach((l) => l(event)), delay)
    }
  }
  return () => {
    listeners.delete(listener)
    if (!listeners.size) {
      source?.close() // the server stops listening when nobody does
      source = null
    }
  }
}

// A steady kick at the song's tempo, learned from the last real beats. It
// takes over through a song change (two songs overlap there and the real
// beats get messy), and fills in when beats go missing for a moment.
class Flywheel {
  private beats: number[] = [] // times (ms) of recent real beats
  private next = 0 // when the next made-up beat is due

  // How sure we are there's a real, steady beat: how many recent gaps fit
  // the beat (or a skipped beat: the detector misses some kicks), within
  // 20%. Random bumps in a whisper or a synth swell fit far fewer.
  confidence(now: number) {
    const recent = this.beats.filter((t) => now - t < 6000)
    const period = this.period()
    if (recent.length < 5 || !period) return 0
    const gaps = recent.slice(1).map((t, i) => t - recent[i])
    const fits = gaps.filter((g) => [1, 2].some((n) => Math.abs(g - n * period) < 0.2 * n * period)).length
    return Math.max(0, Math.min(1, (fits / gaps.length - 0.35) / 0.4))
  }

  period() {
    const gaps = this.beats.slice(1).map((t, i) => t - this.beats[i]).filter((g) => g > 250 && g < 1200)
    if (gaps.length < 3) return null
    return gaps.sort((a, b) => a - b)[Math.floor(gaps.length / 2)] // median: steady against stray beats
  }

  lastHeard() {
    return this.beats.at(-1) ?? -1e9
  }

  heard(now: number) {
    this.beats = [...this.beats.slice(-11), now]
    const period = this.period()
    if (period) this.next = now + period
  }

  // A made-up beat if one is due now (always while `steady`, else only after a real one was missed).
  due(now: number, steady: boolean) {
    const period = this.period()
    if (!period || !this.next) return false
    const late = now - (this.beats.at(-1) ?? 0) > period * 1.4
    if (now < this.next || (!steady && !late)) return false
    this.next += period
    if (now - this.next > period) this.next = now + period // fell far behind (e.g. a pause)
    // Through a song change the steady kicks count as beats, so the tempo and
    // the sense of a steady beat carry straight into the next song.
    if (steady) this.beats = [...this.beats.slice(-11), now]
    // Missing beats are filled in only for a few seconds, not through a quiet outro.
    return steady || now - (this.beats.at(-1) ?? 0) < 6000
  }
}

// The music right now, smoothed, for the full player's background
// (components/CinemaBackdrop reads it every frame). All 0..1 and already
// scaled by the Intensity setting; the *At fields are performance.now() times.
export const signal = {
  kick: 0,
  snare: 0,
  snareAt: -1e9,
  hat: 0,
  bass: 0,
  energy: 0,
  bright: 0.5,
  build: 0,
  dropAt: -1e9,
  quiet: 0,
  surge: 0,
  beats: 0, // kicks so far (real and steady ones): the lasers change color every few
  bpm: 0, // the song's tempo from its recent kicks; 0 while there's no steady beat (pads, ambient)
  sure: 0, // 0..1: how sure we are there's a steady beat; the beat effects only show this much
}

// The song change window: the last WINDOW ms of a song and the first WINDOW of the next.
const WINDOW = 4000
const SURGE_KICK = 3 // the kick in that window, times a normal one

// With crossfade, the next song takes over a few seconds before the old one
// ends. How early is learned from your own song changes, so the window opens
// WINDOW before that moment.
const LEAD_KEY = 'crossfade_lead_ms'
let lead = (() => {
  try {
    return Number(localStorage.getItem(LEAD_KEY)) || 0
  } catch {
    return 0
  }
})()
function learnLead(leftWhenChanged: number) {
  if (leftWhenChanged <= 0 || leftWhenChanged > 15_000) return // a skip, not a crossfade
  lead = lead ? lead * 0.7 + leftWhenChanged * 0.3 : leftWhenChanged
  try {
    localStorage.setItem(LEAD_KEY, String(Math.round(lead)))
  } catch {
    // storage blocked: learned again next visit
  }
}

export function useBeatVars(ref: React.RefObject<HTMLElement | null>, now: NowPlaying) {
  const { beatSync, beatIntensity } = useSettings()
  const paused = now.paused
  const trackUri = now.track?.uri
  const flywheel = useRef(new Flywheel())
  const nowRef = useRef(now)
  nowRef.current = now
  // The first WINDOW ms of a new song are part of the change.
  const changedAt = useRef(0)
  const lastUri = useRef(trackUri)
  const leftBefore = useRef(0) // how much of the old song was left, last we looked
  useEffect(() => {
    if (lastUri.current && trackUri && lastUri.current !== trackUri) {
      changedAt.current = performance.now()
      learnLead(leftBefore.current)
    }
    lastUri.current = trackUri
  }, [trackUri])
  const inWindow = (t: number) => {
    const n = nowRef.current
    const left = n.track?.duration ? n.track.duration - currentPosition(n) : Infinity
    leftBefore.current = n.paused ? 0 : left
    return (left > 0 && left < lead + WINDOW) || t - changedAt.current < WINDOW
  }

  useEffect(() => {
    const el = ref.current
    if (!el) return
    const reset = () => {
      el.style.setProperty('--beat', '0')
      el.style.setProperty('--energy', '0')
      el.style.setProperty('--surge', '0')
      el.style.setProperty('--quiet', '0')
      Object.assign(signal, { kick: 0, snare: 0, hat: 0, bass: 0, energy: 0, build: 0, quiet: 0, surge: 0 })
    }
    if (!beatSync || paused) return reset()
    const strength = beatIntensity / 100
    let beat = 0
    let energy = 0
    let surge = 0
    let targetEnergy = 0
    let last = performance.now()
    let frame = 0
    const target = { hat: 0, bass: 0, bright: 0.5, build: 0, quiet: 0 }
    const unsubscribe = subscribe((e) => {
      targetEnergy = e.energy
      Object.assign(target, { hat: e.hat ?? 0, bass: e.bass ?? 0, bright: e.bright ?? 0.5, build: e.build ?? 0, quiet: e.quiet ?? 0 })
      const at = performance.now()
      if (e.snare) {
        signal.snare = Math.max(signal.snare, e.snare * strength * signal.sure * (1 - signal.quiet)) // only with a real beat
        signal.snareAt = at
      }
      if (e.drop) signal.dropAt = at
      if (!e.beat) return
      const now = performance.now()
      if (inWindow(now)) return // the steady kick has it
      flywheel.current.heard(now)
      beat = Math.max(beat, e.beat)
      signal.beats++
    })
    const tick = (now: number) => {
      const dt = (now - last) / 1000
      last = now
      const changing = inWindow(now)
      // In the window: an even kick, three times as hard; brightness eases in and out.
      // Through a song change the real beats are ignored (two songs overlap),
      // so the confidence is held rather than left to fade, or the steady
      // kick and the Flash would switch off just when they should run.
      // Rises fast, falls slowly: a moment without detected kicks shouldn't
      // make it go calm and dark.
      if (!changing) {
        const sureNow = flywheel.current.confidence(now)
        signal.sure += (sureNow - signal.sure) * Math.min(1, dt * (sureNow > signal.sure ? 2 : 0.35))
      }
      if (signal.sure > 0.5 && flywheel.current.due(now, changing)) {
        beat = Math.max(beat, changing ? 0.75 * SURGE_KICK : 0.75)
        signal.beats++
      }
      beat *= Math.exp(-dt / 0.11) // dies away quickly, so the light reaches its dark point between kicks
      energy += (targetEnergy - energy) * Math.min(1, dt * 4) // follows smoothly
      surge += ((changing ? 1 : 0) - surge) * Math.min(1, dt * 2.5)
      el.style.setProperty('--energy', (energy * strength).toFixed(3))
      el.style.setProperty('--surge', surge.toFixed(3))
      // For the background: fast for hits, slower for levels, slowest for the song's shape.
      const ease = (from: number, to: number, perSecond: number) => from + (to - from) * Math.min(1, dt * perSecond)
      // Soft rise (not an instant jump) and scaled by how sure we are of the
      // beat: no flashing on whispers and synth swells.
      const kickTarget = Math.min(beat * strength, 2.5) * (0.4 + 0.6 * signal.sure) * (1 - signal.quiet)
      signal.kick += (kickTarget - signal.kick) * Math.min(1, dt * (kickTarget > signal.kick ? 18 : 12))
      el.style.setProperty('--beat', signal.kick.toFixed(3))
      signal.snare *= Math.exp(-dt / 0.25)
      signal.hat = ease(signal.hat, target.hat * strength, 8)
      signal.bass = ease(signal.bass, target.bass * strength, 5)
      signal.energy = energy * strength
      signal.bright = ease(signal.bright, target.bright, 0.8)
      signal.build = ease(signal.build, target.build * strength, 1.2)
      // The crossfade's dip in volume isn't a quiet part: no dimming through a song change.
      signal.quiet = ease(signal.quiet, changing ? 0 : target.quiet, changing ? 3 : 0.7)
      signal.surge = surge
      // Tempo: from the steady kick's period; it fades to 0 when kicks stop.
      const period = flywheel.current.period()
      const lastKick = flywheel.current.lastHeard()
      signal.bpm = period && now - lastKick < 4000 && signal.sure > 0.5 ? 60000 / period : ease(signal.bpm, 0, 0.5)
      el.style.setProperty('--quiet', signal.quiet.toFixed(3))
      frame = requestAnimationFrame(tick)
    }
    frame = requestAnimationFrame(tick)
    return () => {
      cancelAnimationFrame(frame)
      unsubscribe()
      reset()
    }
  }, [ref, paused, beatSync, beatIntensity])
}
