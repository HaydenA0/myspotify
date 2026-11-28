// The tag that marks a playlist as a catalogue (see lib/catalogues), in its
// Spotify description: "#catalogue:<album id>".
const TAG = /#catalogue:([A-Za-z0-9]{22})/
export const catalogueAlbumId = (description: string | null | undefined) => description?.match(TAG)?.[1] ?? null
export const isCatalogueDescription = (description: string | null | undefined) => !!catalogueAlbumId(description)

// The run's hidden playlist (see lib/run).
export const RUN_TAG = '#myspotify-run'
export const isRunDescription = (description: string | null | undefined) => !!description?.includes(RUN_TAG)
