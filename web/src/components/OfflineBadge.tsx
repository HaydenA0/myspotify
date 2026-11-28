import { isLocalLinkUp, useNowPlaying } from '../lib/player'
import { useOnline } from '../lib/online'

// A small sign at the top while Spotify can't be reached, so stale-looking
// info is explained. Music on this computer carries on from its cache.
export default function OfflineBadge() {
  const online = useOnline()
  useNowPlaying() // re-check the local player as its reports come in
  if (online) return null
  return (
    <div className="pointer-events-none fixed top-4 left-1/2 z-40 -translate-x-1/2 animate-[fade-in_200ms_ease-out] sm:top-6">
      <p className="glass rounded-full px-3 py-1 text-xs font-medium text-white/80">
        Offline{isLocalLinkUp() ? ' · this computer keeps playing' : ''}
      </p>
    </div>
  )
}
