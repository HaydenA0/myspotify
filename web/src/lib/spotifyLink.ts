import type { NavigateFunction } from 'react-router'
import { spotifyApi } from '../auth'
import { songState } from './songLink'
import { toast } from './toast'

// Spotify links someone shares: open.spotify.com/… (with or without
// "intl-xx/" and ?si=…) or spotify:… URIs, for songs, albums, artists and
// playlists. A song opens its album, with the song pointed out.

export type SpotifyLink = { kind: 'track' | 'album' | 'artist' | 'playlist'; id: string }

const WEB = /open\.spotify\.com\/(?:intl-[a-z-]+\/)?(?:embed\/)?(track|album|artist|playlist)\/([A-Za-z0-9]{22})/
const URI = /^spotify:(?:user:[^:]+:)?(track|album|artist|playlist):([A-Za-z0-9]{22})$/
const SHORT = /^https?:\/\/(spotify\.link|spoti\.fi)\//

export function parseSpotifyLink(text: string): SpotifyLink | null {
  const t = text.trim()
  const m = t.match(WEB) ?? t.match(URI)
  return m ? { kind: m[1] as SpotifyLink['kind'], id: m[2] } : null
}

export const isShortSpotifyLink = (text: string) => SHORT.test(text.trim())

export async function openSpotifyLink(link: SpotifyLink, navigate: NavigateFunction) {
  if (link.kind !== 'track') return navigate(`/${link.kind}/${link.id}`, { viewTransition: true })
  try {
    const track = await spotifyApi<{ uri: string; album: { id: string } }>(`/tracks/${link.id}`)
    navigate(`/album/${track.album.id}`, { viewTransition: true, state: songState(track.uri) })
  } catch (e) {
    console.error(e)
    toast("Couldn't open that song")
  }
}
