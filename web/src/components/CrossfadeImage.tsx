import { useEffect, useState } from 'react'

// An image that changes by crossfading: the old one blurs out while the new
// one comes into focus over it, over --song-transition (see lib/player).
// `className` is for each image (size, object-fit, rounding); the wrapper
// fills the same box.
export default function CrossfadeImage({ src, className = '', fallback }: { src?: string; className?: string; fallback?: React.ReactNode }) {
  const [layers, setLayers] = useState<{ src: string; id: number }[]>(() => (src ? [{ src, id: 0 }] : []))
  // The new picture joins only once it's loaded and decoded, so it never
  // fades in blank and pops; the old one stays until then.
  useEffect(() => {
    if (!src) return setLayers([])
    let cancelled = false
    const add = () => !cancelled && setLayers((prev) => (prev.at(-1)?.src === src ? prev : [...prev.slice(-1), { src, id: (prev.at(-1)?.id ?? 0) + 1 }]))
    const image = new Image()
    image.src = src
    image.decode().then(add, add) // a broken picture still replaces the old one
    return () => {
      cancelled = true
    }
  }, [src])

  if (!layers.length) return <>{fallback}</>
  const current = layers.at(-1)!
  return (
    <span className="relative block size-full">
      {layers.map((layer) => {
        const leaving = layer !== current
        return (
          <img
            key={layer.id}
            src={layer.src}
            alt=""
            onAnimationEnd={() => leaving && setLayers((prev) => prev.filter((l) => l !== layer))}
            className={`absolute inset-0 ${className}`}
            style={{
              // The first picture just appears; later ones crossfade.
              animation:
                layers.length > 1
                  ? `${leaving ? 'cover-out' : 'cover-in'} var(--song-transition, 500ms) ease-in-out forwards`
                  : undefined,
            }}
          />
        )
      })}
    </span>
  )
}
