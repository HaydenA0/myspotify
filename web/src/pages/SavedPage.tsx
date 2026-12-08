import { useEffect, useState } from 'react'
import BackButton from '../components/BackButton'
import { AlbumTile, ArtistTile, Grid, HoverBackdrop, Section } from '../components/LibraryTiles'
import { useNowPlaying } from '../lib/player'
import { useSavedArtists } from '../lib/savedArtists'
import { useDataVersion } from '../lib/useDataVersion'
import { useSearch } from '../search'
import { getSavedAlbums, type SavedAlbum } from '../spotify'

// What you've saved (S; S again goes back): artists (the bookmark on an
// artist's page) and albums (the bookmark on an album's page).
export default function SavedPage() {
  const [albums, setAlbums] = useState<SavedAlbum[] | null>(null)
  const [hovered, setHovered] = useState<string | null>(null)
  const artists = useSavedArtists()
  const { matches } = useSearch()
  const version = useDataVersion()
  const playing = useNowPlaying().track
  const nowCover = playing?.album.imageLarge ?? playing?.album.image

  useEffect(() => {
    getSavedAlbums()
      .then(setAlbums)
      .catch((e: Error) => {
        console.error(e)
        setAlbums([])
      })
  }, [version])

  const shownArtists = artists.filter((a) => matches(a.name))
  const shownAlbums = albums?.filter((a) => matches(a.name, ...a.artists.map((ar) => ar.name))) ?? []

  return (
    <div className="relative isolate min-h-screen bg-black text-white antialiased">
      <HoverBackdrop url={hovered ?? nowCover ?? null} />
      <BackButton />

      <main className="mx-auto max-w-7xl space-y-14 px-4 pt-20 pb-14 sm:px-8 sm:pt-24">
        <Section title="Artists">
          {artists.length === 0 ? (
            <p className="text-center text-white/50">None yet. On an artist's page, press the bookmark beside their name.</p>
          ) : shownArtists.length === 0 ? (
            <p className="text-center text-white/50">No matches.</p>
          ) : (
            <Grid>
              {shownArtists.map((a) => (
                <ArtistTile key={a.id} artist={a} onHover={setHovered} />
              ))}
            </Grid>
          )}
        </Section>

        <Section title="Albums">
          {albums === null ? (
            <p className="text-center text-white/50">…</p>
          ) : albums.length === 0 ? (
            <p className="text-center text-white/50">None yet. On an album's page, hover its title and press the bookmark.</p>
          ) : shownAlbums.length === 0 ? (
            <p className="text-center text-white/50">No matches.</p>
          ) : (
            <Grid>
              {shownAlbums.map((a) => (
                <AlbumTile key={a.id} album={a} onHover={setHovered} />
              ))}
            </Grid>
          )}
        </Section>
      </main>
    </div>
  )
}
