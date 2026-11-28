import { Link } from 'react-router'
import { Highlight } from '../search'
import { getArtistImages, type Artist } from '../spotify'

// Artist name linking to their page; plain text for local-file artists (no id).
export default function ArtistLink({ artist, className = '' }: { artist: Artist; className?: string }) {
  if (!artist.id) return <span className={className}><Highlight text={artist.name} /></span>
  return (
    <Link
      to={`/artist/${artist.id}`}
      viewTransition
      // Start the (sometimes slow) banner lookup before the click lands.
      onMouseEnter={() => getArtistImages({ id: artist.id!, name: artist.name })}
      className={`transition hover:text-white hover:underline underline-offset-4 ${className}`}
    >
      <Highlight text={artist.name} />
    </Link>
  )
}
