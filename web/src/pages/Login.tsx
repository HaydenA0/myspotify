import { isConfigured, login, REDIRECT_URI } from '../auth'

export default function Login() {
  return (
    <main className="min-h-screen grid place-items-center bg-black text-white antialiased px-4">
      <div className="w-full max-w-sm text-center space-y-10">
        <div className="space-y-3">
          <p className="text-xs uppercase tracking-[0.4em] text-neutral-500">myspotify</p>
          <h1 className="text-5xl font-semibold tracking-tight">Listen.</h1>
          <p className="text-neutral-400">Sign in with your Spotify Premium account to start streaming.</p>
        </div>

        <button
          onClick={login}
          disabled={!isConfigured}
          className="w-full rounded-full bg-white text-black font-medium py-3.5 transition hover:bg-neutral-200 active:scale-[0.98] disabled:opacity-30 disabled:cursor-not-allowed"
        >
          Continue with Spotify
        </button>

        <p className="text-xs text-neutral-600">
          Redirect URI: <code className="text-neutral-400 select-all">{REDIRECT_URI}</code>
        </p>

        {!isConfigured && (
          <p className="text-sm text-neutral-500">
            Missing <code className="text-neutral-300">VITE_SPOTIFY_CLIENT_ID</code> in <code className="text-neutral-300">.env</code>
          </p>
        )}
      </div>
    </main>
  )
}
