// The parts of Spotify's Web Playback SDK (https://sdk.scdn.co/spotify-player.js) we use.

declare namespace Spotify {
  interface Image {
    url: string
  }
  interface SdkTrack {
    uri: string
    id: string | null
    name: string
    duration_ms: number
    artists: { name: string; uri: string }[]
    album: { name: string; uri: string; images: Image[] }
  }
  interface PlaybackState {
    paused: boolean
    position: number
    duration: number
    repeat_mode: 0 | 1 | 2 // off, context, track
    context: { uri: string | null }
    track_window: { current_track: SdkTrack | null; next_tracks: SdkTrack[]; previous_tracks: SdkTrack[] }
  }
  interface Player {
    connect(): Promise<boolean>
    disconnect(): void
    activateElement(): Promise<void>
    togglePlay(): Promise<void>
    nextTrack(): Promise<void>
    previousTrack(): Promise<void>
    seek(positionMs: number): Promise<void>
    addListener(event: 'ready' | 'not_ready', cb: (e: { device_id: string }) => void): void
    addListener(event: 'player_state_changed', cb: (state: PlaybackState | null) => void): void
    addListener(
      event: 'initialization_error' | 'authentication_error' | 'account_error' | 'playback_error' | 'autoplay_failed',
      cb: (e: { message: string }) => void,
    ): void
  }
  const Player: {
    new (options: { name: string; getOAuthToken: (cb: (token: string) => void) => void; volume?: number }): Player
  }
}

interface Window {
  Spotify?: typeof Spotify
  onSpotifyWebPlaybackSDKReady?: () => void
}
