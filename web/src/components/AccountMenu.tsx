import { useEffect, useRef, useState } from 'react'
import { getDefaultDevice, getDevices, isDefault, isServerDevice, playOn, setDefaultDevice, setVolume, useNowPlaying, useVolume, type Device } from '../lib/player'
import { DEFAULTS, updateSettings, useSettings } from '../lib/settings'
import { toast } from '../lib/toast'
import type { User } from '../spotify'

// Avatar button; clicking it opens a small menu: where music plays (with a
// default device) and "Log out", whose click is the confirmation step.
export default function AccountMenu({ user, onLogout }: { user: User; onLogout: () => void }) {
  const [open, setOpen] = useState(false)
  const ref = useRef<HTMLDivElement>(null)

  useEffect(() => {
    if (!open) return
    const onPointerDown = (e: PointerEvent) => {
      if (!ref.current?.contains(e.target as Node)) setOpen(false)
    }
    const onKeyDown = (e: KeyboardEvent) => e.key === 'Escape' && setOpen(false)
    document.addEventListener('pointerdown', onPointerDown)
    document.addEventListener('keydown', onKeyDown)
    return () => {
      document.removeEventListener('pointerdown', onPointerDown)
      document.removeEventListener('keydown', onKeyDown)
    }
  }, [open])

  const avatar = user.images[0]?.url

  return (
    <div ref={ref} className="relative">
      <button
        onClick={() => setOpen((o) => !o)}
        aria-label="Account"
        aria-expanded={open}
        className="block size-8 overflow-hidden rounded-full ring-1 ring-neutral-800 transition hover:ring-white focus:outline-none focus-visible:ring-white"
      >
        {avatar ? (
          <img src={avatar} alt="" className="size-full object-cover" />
        ) : (
          <span className="grid size-full place-items-center bg-neutral-800 text-sm font-medium">
            {user.display_name.charAt(0).toUpperCase()}
          </span>
        )}
      </button>

      {open && (
        <div data-escapable className="glass absolute right-0 top-full mt-2 w-72 rounded-lg p-1 animate-[fade-in_100ms_ease-out]">
          <PlayerSetup />
          <DevicePicker />
          <div className="my-1 h-px bg-white/10" />
          <SettingsSection />
          <div className="my-1 h-px bg-white/10" />
          <button
            onClick={onLogout}
            className="glass-hover relative block w-full whitespace-nowrap rounded px-3 py-1.5 text-left text-sm font-medium transition"
          >
            Log out
          </button>
        </div>
      )}
    </div>
  )
}

// "Settings ›": opens in place, under the device list.
function SettingsSection() {
  const [open, setOpen] = useState(false)
  const s = useSettings()
  const volume = useVolume()
  return (
    <div>
      <button
        onClick={() => setOpen((o) => !o)}
        aria-expanded={open}
        className="glass-hover flex w-full items-center justify-between rounded px-3 py-1.5 text-left text-sm font-medium transition"
      >
        Settings <span aria-hidden className={`transition ${open ? 'rotate-90' : ''}`}>›</span>
      </button>
      {open && (
        <div className="space-y-3 px-3 pt-2 pb-3 text-sm">
          <p className="text-[10px] font-bold uppercase tracking-[0.2em] text-white/40">Sound</p>
          {/* This computer's player's own volume, not a setting kept here. */}
          {volume === null ? (
            <p className="text-white/40">Volume: this computer’s player isn’t running.</p>
          ) : (
            <Slider label="Volume" value={volume} min={0} max={100} unit="%" onChange={setVolume} />
          )}

          <p className="pt-1 text-[10px] font-bold uppercase tracking-[0.2em] text-white/40">Background</p>
          <Slider label="Brightness" value={s.backdropBrightness} min={0} max={100} unit="%" onChange={(v) => updateSettings({ backdropBrightness: v })} />
          <Slider label="Blur" value={s.backdropBlur} min={30} max={180} step={5} unit="px" onChange={(v) => updateSettings({ backdropBlur: v })} />
          <Toggle label="Motion" checked={s.backdropMotion} onChange={(v) => updateSettings({ backdropMotion: v })} />
          <Slider label="Song change" value={s.songTransition} min={0.5} max={12} step={0.5} unit="s" onChange={(v) => updateSettings({ songTransition: v })} />

          <p className="pt-1 text-[10px] font-bold uppercase tracking-[0.2em] text-white/40">Full player</p>
          <Toggle label="Move with the beat" checked={s.beatSync} onChange={(v) => updateSettings({ beatSync: v })} />
          {s.beatSync && (
            <>
              <Slider label="Intensity" value={s.beatIntensity} min={10} max={200} step={5} unit="%" onChange={(v) => updateSettings({ beatIntensity: v })} />
              <Slider label="Beat delay (speakers)" value={s.beatDelay} min={0} max={500} step={10} unit="ms" onChange={(v) => updateSettings({ beatDelay: v })} />
            </>
          )}

          <p className="pt-1 text-[10px] font-bold uppercase tracking-[0.2em] text-white/40">App</p>
          <Toggle label="Two song columns on wide windows" checked={s.twoColumns} onChange={(v) => updateSettings({ twoColumns: v })} />
          <Toggle label="Go to new tabs right away" checked={s.switchToNewTab} onChange={(v) => updateSettings({ switchToNewTab: v })} />
          <Toggle label="Pause when the window closes" checked={s.pauseOnClose} onChange={(v) => updateSettings({ pauseOnClose: v })} />
          <Toggle label="Catalogues grouped by artist" checked={s.cataloguesByArtist} onChange={(v) => updateSettings({ cataloguesByArtist: v })} />

          <button onClick={() => updateSettings(DEFAULTS)} className="text-xs text-white/40 transition hover:text-white">
            Reset to defaults
          </button>
        </div>
      )}
    </div>
  )
}

function Slider(props: { label: string; value: number; min: number; max: number; step?: number; unit: string; onChange: (v: number) => void }) {
  return (
    <label className="block space-y-1">
      <span className="flex justify-between text-white/70">
        {props.label}
        <span className="tabular-nums text-white/40">
          {props.value}
          {props.unit}
        </span>
      </span>
      <input
        type="range"
        min={props.min}
        max={props.max}
        step={props.step ?? 1}
        value={props.value}
        onChange={(e) => props.onChange(Number(e.target.value))}
        className="w-full accent-white"
      />
    </label>
  )
}

function Toggle({ label, checked, onChange }: { label: string; checked: boolean; onChange: (v: boolean) => void }) {
  return (
    <button role="switch" aria-checked={checked} onClick={() => onChange(!checked)} className="flex w-full items-center justify-between gap-3 text-left text-white/70 transition hover:text-white">
      {label}
      <span className={`relative h-4 w-7 shrink-0 rounded-full transition ${checked ? 'bg-white' : 'bg-white/20'}`}>
        <span className={`absolute top-0.5 size-3 rounded-full transition-all ${checked ? 'left-3.5 bg-black' : 'left-0.5 bg-white/70'}`} />
      </span>
    </button>
  )
}

// The server's Spotify session (librespot): signs in once, for Spotify's
// own lyrics.
function PlayerSetup() {
  type Status = { status: 'needs_login' | 'logging_in' | 'connecting' | 'ready' | 'failed'; error?: string }
  const [status, setStatus] = useState<Status | null>(null)

  useEffect(() => {
    let timer = 0
    const check = () =>
      fetch('/api/playback/status')
        .then((r) => r.json() as Promise<Status>)
        .then((s) => {
          setStatus(s)
          // Keep watching while it's on its way.
          if (s.status === 'logging_in' || s.status === 'connecting') timer = window.setTimeout(check, 1500)
        })
        .catch(() => {})
    check()
    return () => clearTimeout(timer)
  }, [])

  async function connect() {
    const res = await fetch('/api/playback/login', { method: 'POST' })
    if (!res.ok) return toast(await res.text())
    const { url } = await res.json()
    window.open(url, '_blank')
    setStatus({ status: 'logging_in' })
    const poll = () =>
      fetch('/api/playback/status')
        .then((r) => r.json() as Promise<Status>)
        .then((s) => {
          setStatus(s)
          if (s.status === 'logging_in' || s.status === 'connecting') setTimeout(poll, 1500)
        })
    setTimeout(poll, 1500)
  }

  if (!status || status.status === 'ready') return null
  return (
    <div className="mb-1 rounded bg-white/10 px-3 py-2 text-sm">
      {status.status === 'needs_login' || status.status === 'failed' ? (
        <>
          <p className="mb-1.5 text-white/70">
            {status.status === 'failed' ? `Spotify session: ${status.error}` : 'Sign in once more to get Spotify’s own lyrics.'}
          </p>
          <button onClick={connect} className="glass-hover w-full rounded bg-white/15 px-3 py-1.5 font-medium transition">
            Connect (one-time sign-in)
          </button>
        </>
      ) : (
        <p className="text-white/60">{status.status === 'logging_in' ? 'Finish signing in in the new tab…' : 'Connecting…'}</p>
      )}
    </div>
  )
}

// The local player (Spotify Soloist, run by our server): says what's needed
// until it shows up in the device list.
function LocalPlayerHint({ devices }: { devices: Device[] | null }) {
  type Status = { status: 'no_key' | 'downloading' | 'starting' | 'running' | 'failed'; version?: string; error?: string }
  const [status, setStatus] = useState<Status | null>(null)
  useEffect(() => {
    fetch('/api/soloist/status')
      .then((r) => r.json() as Promise<Status>)
      .then(setStatus)
      .catch(() => {})
  }, [])

  const listed = devices?.some((d) => isServerDevice(d.name))
  if (!status || listed) return null
  const text =
    status.status === 'no_key'
      ? 'For the local player (cached, smooth playback): add SOLOIST_API_KEY to .env (developer.spotify.com → Dashboard → Spotify Soloist API Key) and restart.'
      : status.status === 'downloading'
        ? 'Downloading Spotify’s player…'
        : status.status === 'starting'
          ? 'Starting the local player…'
          : status.status === 'running'
            ? 'Pair the local player once: in a Spotify app on this network, choose “myspotify” from the devices.'
            : `Local player: ${status.error}`
  return <p className="mb-1 rounded bg-white/10 px-3 py-2 text-sm text-white/70">{text}</p>
}

// "Play on": every Spotify device on the account. Click one to play there;
// the star makes it the default, used whenever it's on.
function DevicePicker() {
  const now = useNowPlaying()
  const [devices, setDevices] = useState<Device[] | null>(null)
  const [error, setError] = useState(false)
  const [defaultDevice, setDefault] = useState(getDefaultDevice)

  useEffect(() => {
    getDevices(0)
      .then(setDevices)
      .catch(() => setError(true))
  }, [now.device?.name])

  function toggleDefault(d: Device) {
    const next = isDefault(d, defaultDevice) ? null : d
    setDefaultDevice(next)
    setDefault(getDefaultDevice())
  }

  const playingHere = (d: Device) => (d.browser ? !!now.device?.here : !now.device?.here && now.device?.name === d.name)

  return (
    <div>
      <LocalPlayerHint devices={devices} />
      <p className="px-3 pt-1.5 pb-1 text-[11px] uppercase tracking-[0.2em] text-white/45">Play on</p>
      {error ? (
        <p className="px-3 py-1.5 text-sm text-white/50">Couldn't load devices</p>
      ) : !devices ? (
        <p className="px-3 py-1.5 text-sm text-white/40">Looking for devices…</p>
      ) : (
        devices.map((d) => {
          const isDef = isDefault(d, defaultDevice)
          const active = playingHere(d)
          return (
            <div key={d.id} className="glass-hover group flex items-center gap-1 rounded transition">
              <button onClick={() => playOn(d)} className="flex min-w-0 flex-1 items-center gap-2.5 px-3 py-1.5 text-left text-sm">
                <DeviceIcon type={d.type} />
                <span className="min-w-0 flex-1 truncate font-medium">
                  {d.browser ? 'This browser' : isServerDevice(d.name) ? 'This computer' : d.name}
                </span>
                {active && <span title="Playing here" className="size-1.5 shrink-0 rounded-full bg-[color-mix(in_srgb,var(--accent,white)_50%,white)] shadow-[0_0_6px_white]" />}
              </button>
              <button
                onClick={() => toggleDefault(d)}
                title={isDef ? 'Default device (click to unset)' : 'Make default: used whenever it’s on'}
                aria-label={isDef ? `Unset ${d.name} as default` : `Make ${d.name} the default`}
                className={`mr-1 grid size-7 shrink-0 place-items-center rounded-full text-sm transition hover:bg-white/10 ${
                  isDef ? 'text-white' : 'text-white/30 opacity-0 group-hover:opacity-100 focus-visible:opacity-100'
                }`}
              >
                {isDef ? '★' : '☆'}
              </button>
            </div>
          )
        })
      )}
    </div>
  )
}

function DeviceIcon({ type }: { type: string }) {
  const path =
    type === 'Smartphone'
      ? 'M8 3h8a1 1 0 0 1 1 1v16a1 1 0 0 1-1 1H8a1 1 0 0 1-1-1V4a1 1 0 0 1 1-1Zm3 15h2'
      : type === 'Speaker' || type === 'CastAudio'
        ? 'M7 3h10a1 1 0 0 1 1 1v16a1 1 0 0 1-1 1H7a1 1 0 0 1-1-1V4a1 1 0 0 1 1-1Zm5 6a1 1 0 1 0 0-.01M12 17a3 3 0 1 0 0-6 3 3 0 0 0 0 6Z'
        : type === 'TV' || type === 'CastVideo'
          ? 'M3 5h18v11H3zM8 20h8'
          : 'M4 5h16v10H4zM2 19h20' // computer / anything else
  return (
    <svg viewBox="0 0 24 24" className="size-4 shrink-0 text-white/60" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
      <path d={path} />
    </svg>
  )
}
