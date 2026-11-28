import { useCallback } from 'react'
import { useParams } from 'react-router'
import CollectionPage from '../components/CollectionPage'
import { getAlbum, getAlbumTracks } from '../spotify'

export default function AlbumPage() {
  const { id } = useParams<{ id: string }>()
  const load = useCallback(async () => {
    const album = await getAlbum(id!)
    const tracks = await getAlbumTracks(album)
    return {
      title: album.name,
      contextUri: `spotify:album:${album.id}`,
      cover: album.images[0]?.url,
      tracks,
      showAlbum: false,
      albumId: album.id,
      album: {
        upc: album.external_ids?.upc,
        title: album.name,
        artist: album.artists[0]?.name,
        label: album.label,
        // The ℗ (recording) line, else the © one.
        copyright: (album.copyrights?.find((c) => c.type === 'P') ?? album.copyrights?.[0])?.text,
      },
    }
  }, [id])
  return <CollectionPage load={load} />
}
