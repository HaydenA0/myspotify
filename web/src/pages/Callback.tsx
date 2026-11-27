import { useEffect, useState } from 'react'
import { useNavigate } from 'react-router'
import { handleCallback } from '../auth'

export default function Callback() {
  const navigate = useNavigate()
  const [error, setError] = useState<string | null>(null)

  useEffect(() => {
    const params = new URLSearchParams(window.location.search)
    const code = params.get('code')
    if (!code) {
      setError(params.get('error') ?? 'No authorization code returned')
      return
    }
    handleCallback(code)
      .then(() => navigate('/', { replace: true }))
      .catch((e: Error) => setError(e.message))
  }, [navigate])

  return (
    <main className="min-h-screen grid place-items-center bg-black text-white px-4">
      {error ? (
        <div className="text-center space-y-4">
          <p className="text-neutral-400">Login failed: {error}</p>
          <a href="/login" className="underline underline-offset-4">Try again</a>
        </div>
      ) : (
        <p className="text-neutral-500">Signing you in…</p>
      )}
    </main>
  )
}
