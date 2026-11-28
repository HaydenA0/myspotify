import { useCallback } from 'react'
import { useParams } from 'react-router'
import CollectionPage from '../components/CollectionPage'
import { catalogueAlbumId } from '../lib/catalogueTag'
import { playInContext, type PlayingTrack } from '../lib/player'
import type { SyncOp } from '../lib/playlistSync'
import { catalogueEdited, inRun, playRunAt } from '../lib/run'
import { applyPlaylistOps, checkPlaylistVersion, getAlbum, getPlaylist, getPlaylistTracks, reloadPlaylistSongs } from '../spotify'

// A catalogue (lib/catalogues): shown as the album it's made from, with your
// own choice and order of songs. Songs from other albums blend in: no album
// names anywhere on the page.
export default function CataloguePage() {
  const { id } = useParams<{ id: string }>()
  const load = useCallback(async () => {
    const playlist = await getPlaylist(id!)
    const albumId = catalogueAlbumId(playlist.description)
    if (!albumId) throw new Error('This isn’t a catalogue')
    await checkPlaylistVersion(playlist)
    const [album, tracks] = await Promise.all([getAlbum(albumId), getPlaylistTracks(id!)])
    return {
      title: album.name,
      contextUri: `spotify:playlist:${id}`,
      playlistId: id,
      catalogueOf: album.id,
      cover: album.images[0]?.url,
      tracks,
      showAlbum: false,
      album: {
        upc: album.external_ids?.upc,
        title: album.name,
        artist: album.artists[0]?.name,
        label: album.label,
        copyright: (album.copyrights?.find((c) => c.type === 'P') ?? album.copyrights?.[0])?.text,
      },
      applyOps: async (ops: SyncOp[]) => {
        await applyPlaylistOps(id!, ops)
        catalogueEdited(id!) // the run is rewritten before it next plays
      },
      // In the run: play the run from this song, so the next catalogues follow.
      onPlay: (index: number, track: PlayingTrack) =>
        inRun(id!) ? playRunAt(id!, index, track) : playInContext(`spotify:playlist:${id}`, index, track),
      onEditFailed: () => reloadPlaylistSongs(id!),
    }
  }, [id])
  return <CollectionPage load={load} />
}
