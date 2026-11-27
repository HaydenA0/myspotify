import { useEffect, useState } from 'react'
import { DATA_UPDATED_EVENT } from '../auth'

// A number that goes up whenever a background refresh brought new data from
// Spotify. Add it to a loading effect's dependencies to re-read (instantly,
// from cache) and show the update. Bursts are batched into one bump.
export function useDataVersion() {
  const [version, setVersion] = useState(0)
  useEffect(() => {
    let timer = 0
    const onUpdate = () => {
      clearTimeout(timer)
      timer = window.setTimeout(() => setVersion((v) => v + 1), 300)
    }
    window.addEventListener(DATA_UPDATED_EVENT, onUpdate)
    return () => {
      clearTimeout(timer)
      window.removeEventListener(DATA_UPDATED_EVENT, onUpdate)
    }
  }, [])
  return version
}
