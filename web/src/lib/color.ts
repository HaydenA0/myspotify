export type Palette = {
  accent: string // css rgb()
  rgb: [number, number, number]
  brightness: number // the whole cover's average luminance, 0..1
  vividness: number // the accent's saturation, 0..1
}

const FALLBACK: Palette = { accent: 'rgb(115 115 115)', rgb: [115, 115, 115], brightness: 0.45, vividness: 0 }
const cache = new Map<string, Promise<Palette>>()

const luminance = (r: number, g: number, b: number) => (0.2126 * r + 0.7152 * g + 0.0722 * b) / 255

// Colors of a cover image. The accent is its dominant color: pixels are
// grouped by hue (weighted by saturation, so grey areas count little) and the
// strongest group is averaged. Averaging everything would turn e.g. a blue
// and yellow cover into a muddy grey-green.
export function coverPalette(url: string): Promise<Palette> {
  let palette = cache.get(url)
  if (!palette) {
    palette = new Promise((resolve) => {
      const img = new Image()
      img.crossOrigin = 'anonymous' // i.scdn.co sends Access-Control-Allow-Origin: *
      img.onload = () => {
        const size = 24
        const canvas = document.createElement('canvas')
        canvas.width = canvas.height = size
        const ctx = canvas.getContext('2d', { willReadFrequently: true })!
        ctx.drawImage(img, 0, 0, size, size)
        const data = ctx.getImageData(0, 0, size, size).data

        const BUCKETS = 12 // hue slices, plus one for greys
        const sums = Array.from({ length: BUCKETS + 1 }, () => ({ r: 0, g: 0, b: 0, weight: 0 }))
        let lum = 0
        for (let i = 0; i < data.length; i += 4) {
          const [pr, pg, pb] = [data[i], data[i + 1], data[i + 2]]
          lum += luminance(pr, pg, pb)
          const max = Math.max(pr, pg, pb)
          const min = Math.min(pr, pg, pb)
          const chroma = (max - min) / 255
          let bucket = BUCKETS
          if (chroma > 0.15) {
            const h =
              max === pr ? ((pg - pb) / (max - min) + 6) % 6 : max === pg ? (pb - pr) / (max - min) + 2 : (pr - pg) / (max - min) + 4
            bucket = Math.floor((h / 6) * BUCKETS) % BUCKETS
          }
          const weight = bucket === BUCKETS ? 0.3 : 1 + chroma * 8
          const sum = sums[bucket]
          sum.r += pr * weight
          sum.g += pg * weight
          sum.b += pb * weight
          sum.weight += weight
        }
        const top = sums.reduce((best, s) => (s.weight > best.weight ? s : best))
        const rgb: [number, number, number] = [
          Math.round(top.r / top.weight),
          Math.round(top.g / top.weight),
          Math.round(top.b / top.weight),
        ]
        const max = Math.max(...rgb)
        const min = Math.min(...rgb)
        resolve({
          accent: `rgb(${rgb.join(' ')})`,
          rgb,
          brightness: lum / (data.length / 4),
          vividness: max === 0 ? 0 : (max - min) / max,
        })
      }
      img.onerror = () => resolve(FALLBACK)
      img.src = url
    })
    cache.set(url, palette)
  }
  return palette
}

export const coverColor = (url: string) => coverPalette(url).then((p) => p.accent)

export const isLight = ([r, g, b]: [number, number, number]) => luminance(r, g, b) > 0.55
