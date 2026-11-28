// Links from a song to its album or playlist carry the song along, so that
// page can point it out (TrackList flashes its row for 2 seconds).

export type SongLinkState = { highlight?: string } // the song's URI

export const songState = (uri: string | undefined): SongLinkState | undefined => (uri ? { highlight: uri } : undefined)

// A song dragged out of the "/" search (a native drag); its data is the Track as JSON.
export const SEARCH_TRACK = 'application/x-myspotify-track'
