import { useCallback } from 'react'
import { useNavigate, useParams } from 'react-router'
import { isCatalogueDescription } from '../lib/catalogueTag'
import CollectionPage from '../components/CollectionPage'
import { hasMixTag } from '../lib/locks'
import type { SyncOp } from '../lib/playlistSync'
import {
  applyPlaylistOps,
  checkPlaylistVersion,
  getMe,
  getPlaylist,
  getPlaylistTracks,
  reloadPlaylistSongs,
  renamePlaylist,
} from '../spotify'

export default function PlaylistPage() {
  const { id } = useParams<{ id: string }>()
  const navigate = useNavigate()
  const load = useCallback(async () => {
    // Both almost always come from cache; the playlist's details are then
    // re-checked in the background, and a new version reloads the page.
    const [playlist, me] = await Promise.all([getPlaylist(id!), getMe()])
    if (isCatalogueDescription(playlist.description)) {
      navigate(`/catalogue/${id}`, { replace: true }) // shown as an album, never as a playlist
      throw new Error('Opening the catalogue…')
    }
    await checkPlaylistVersion(playlist)
    const tracks = await getPlaylistTracks(id!)
    return {
      title: playlist.name,
      contextUri: `spotify:playlist:${id}`,
      playlistId: id,
      own: playlist.owner.id === me.id,
      mix: hasMixTag(playlist.description),
      cover: playlist.images?.[0]?.url,
      tracks,
      showAlbum: true,
      // Only your own playlists (one opened from a link may not be).
      ...(playlist.owner.id === me.id && {
        rename: (name: string) => renamePlaylist(id!, name),
        applyOps: (ops: SyncOp[]) => applyPlaylistOps(id!, ops),
        onEditFailed: () => reloadPlaylistSongs(id!),
      }),
    }
  }, [id, navigate])
  return <CollectionPage load={load} />
}
