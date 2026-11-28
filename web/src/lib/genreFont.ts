import { useEffect, useState } from 'react'
// A display font per genre, to give each album/playlist its own character.
// The first genre (most voted on MusicBrainz) that matches a rule wins; rules
// with several fonts pick one per album/playlist, so similar records still
// differ. Fonts load on demand.

// weights: a variable font's range, so each album can get its own weight.
// caps: looks good in capitals. fixed: a script/ornamental face whose
// letter-spacing and case are left alone.
type Font = { family: string; load: () => Promise<unknown>; weights?: [number, number]; caps?: boolean; fixed?: boolean }

const F = {
  anton: { family: 'Anton', load: () => import('@fontsource/anton'), caps: true },
  bungee: { family: 'Bungee', load: () => import('@fontsource/bungee'), fixed: true },
  rubikMono: { family: 'Rubik Mono One', load: () => import('@fontsource/rubik-mono-one'), fixed: true },
  dmSerif: { family: 'DM Serif Display', load: () => import('@fontsource/dm-serif-display') },
  playfair: { family: 'Playfair Display Variable', load: () => import('@fontsource-variable/playfair-display'), weights: [600, 900] },
  fraunces: { family: 'Fraunces Variable', load: () => import('@fontsource-variable/fraunces'), weights: [600, 900] },
  bebas: { family: 'Bebas Neue', load: () => import('@fontsource/bebas-neue'), caps: true },
  marker: { family: 'Permanent Marker', load: () => import('@fontsource/permanent-marker'), fixed: true },
  abril: { family: 'Abril Fatface', load: () => import('@fontsource/abril-fatface') },
  blackletter: { family: 'UnifrakturMaguntia', load: () => import('@fontsource/unifrakturmaguntia'), fixed: true },
  metalMania: { family: 'Metal Mania', load: () => import('@fontsource/metal-mania'), fixed: true },
  orbitron: { family: 'Orbitron Variable', load: () => import('@fontsource-variable/orbitron'), weights: [600, 900], caps: true },
  majorMono: { family: 'Major Mono Display', load: () => import('@fontsource/major-mono-display'), fixed: true },
  audiowide: { family: 'Audiowide', load: () => import('@fontsource/audiowide'), caps: true },
  monoton: { family: 'Monoton', load: () => import('@fontsource/monoton'), fixed: true },
  shrikhand: { family: 'Shrikhand', load: () => import('@fontsource/shrikhand'), fixed: true },
  lobster: { family: 'Lobster', load: () => import('@fontsource/lobster'), fixed: true },
  cormorant: { family: 'Cormorant Garamond', load: () => import('@fontsource/cormorant-garamond/700.css') },
  cinzel: { family: 'Cinzel Variable', load: () => import('@fontsource-variable/cinzel'), weights: [600, 900] },
  zilla: { family: 'Zilla Slab', load: () => import('@fontsource/zilla-slab/700.css'), caps: true },
  rye: { family: 'Rye', load: () => import('@fontsource/rye'), fixed: true },
  typewriter: { family: 'Special Elite', load: () => import('@fontsource/special-elite') },
  caveat: { family: 'Caveat Variable', load: () => import('@fontsource-variable/caveat'), fixed: true },
  righteous: { family: 'Righteous', load: () => import('@fontsource/righteous') },
  pacifico: { family: 'Pacifico', load: () => import('@fontsource/pacifico'), fixed: true },
  unbounded: { family: 'Unbounded Variable', load: () => import('@fontsource-variable/unbounded'), weights: [600, 900], caps: true },
  pixel: { family: 'Press Start 2P', load: () => import('@fontsource/press-start-2p'), fixed: true },
  spaceGrotesk: { family: 'Space Grotesk Variable', load: () => import('@fontsource-variable/space-grotesk'), weights: [600, 700], caps: true },
  syne: { family: 'Syne Variable', load: () => import('@fontsource-variable/syne'), weights: [600, 800], caps: true },
  outfit: { family: 'Outfit Variable', load: () => import('@fontsource-variable/outfit'), weights: [600, 900], caps: true },
  // Added: genres that had no face of their own, and more choice for the common ones.
  pirata: { family: 'Pirata One', load: () => import('@fontsource/pirata-one'), fixed: true },
  grenze: { family: 'Grenze Gotisch', load: () => import('@fontsource/grenze-gotisch'), fixed: true },
  blackOps: { family: 'Black Ops One', load: () => import('@fontsource/black-ops-one'), caps: true },
  rubikGlitch: { family: 'Rubik Glitch', load: () => import('@fontsource/rubik-glitch'), fixed: true },
  bungeeShade: { family: 'Bungee Shade', load: () => import('@fontsource/bungee-shade'), fixed: true },
  fascinate: { family: 'Fascinate', load: () => import('@fontsource/fascinate'), fixed: true },
  bungeeOutline: { family: 'Bungee Outline', load: () => import('@fontsource/bungee-outline'), fixed: true },
  zenDots: { family: 'Zen Dots', load: () => import('@fontsource/zen-dots'), caps: true },
  bungeeInline: { family: 'Bungee Inline', load: () => import('@fontsource/bungee-inline'), fixed: true },
  lilita: { family: 'Lilita One', load: () => import('@fontsource/lilita-one') },
  archivoBlack: { family: 'Archivo Black', load: () => import('@fontsource/archivo-black'), caps: true },
  instrumentSerif: { family: 'Instrument Serif', load: () => import('@fontsource/instrument-serif') },
  italiana: { family: 'Italiana', load: () => import('@fontsource/italiana'), caps: true },
  limelight: { family: 'Limelight', load: () => import('@fontsource/limelight'), fixed: true },
  cinzelDecorative: { family: 'Cinzel Decorative', load: () => import('@fontsource/cinzel-decorative'), fixed: true },
  gloock: { family: 'Gloock', load: () => import('@fontsource/gloock') },
  bigShoulders: { family: 'Big Shoulders Display Variable', load: () => import('@fontsource-variable/big-shoulders-display'), weights: [700, 900], caps: true },
  familjen: { family: 'Familjen Grotesk Variable', load: () => import('@fontsource-variable/familjen-grotesk'), weights: [600, 700], caps: true },
  bodoni: { family: 'Bodoni Moda Variable', load: () => import('@fontsource-variable/bodoni-moda'), weights: [600, 900] },
} satisfies Record<string, Font>

// Most specific first.
const RULES: [RegExp, Font[]][] = [
  [/chiptune|video game|8-bit|bitpop/, [F.pixel]],
  [/black metal|death metal|doom/, [F.blackletter, F.grenze]],
  [/metal|metalcore|deathcore|grindcore/, [F.metalMania, F.blackletter, F.grenze]],
  [/post-punk|goth|darkwave|coldwave|deathrock/, [F.pirata, F.grenze]],
  [/industrial|ebm|aggrotech/, [F.blackOps, F.rubikGlitch]],
  [/phonk|drift/, [F.rubikGlitch, F.blackOps]],
  [/vaporwave|city pop|future funk/, [F.bungeeOutline, F.zenDots]],
  [/synthwave|new wave|synth-pop|80s|italo/, [F.monoton, F.audiowide, F.zenDots]],
  [/psychedelic|stoner|acid rock|space rock/, [F.bungeeShade, F.fascinate]],
  [/disco|funk|boogie/, [F.shrikhand, F.monoton]],
  [/afrobeat|amapiano|afroswing|afro trap|afro/, [F.bungeeInline, F.lilita]],
  [/french hip hop|rap français|french rap/, [F.anton, F.archivoBlack, F.bigShoulders]],
  [/hip ?hop|rap|trap|drill|grime|boom bap/, [F.anton, F.bungee, F.rubikMono, F.archivoBlack, F.bigShoulders, F.familjen]],
  [/r&b|rnb|rhythm and blues|neo soul/, [F.dmSerif, F.playfair, F.fraunces, F.bodoni, F.gloock, F.instrumentSerif]],
  [/gospel|worship|christian/, [F.cinzelDecorative, F.cinzel]],
  [/soul|motown|doo-wop/, [F.lobster, F.playfair, F.bodoni]],
  [/jazz|blues|swing|bebop/, [F.playfair, F.abril, F.bodoni]],
  [/musical|show tunes|broadway|cabaret/, [F.limelight]],
  [/punk|hardcore|grunge|emo/, [F.marker, F.bebas, F.blackOps]],
  [/rock/, [F.bebas, F.abril, F.archivoBlack, F.bigShoulders]],
  [/ambient|neoclassical|modern classical|new age|piano/, [F.instrumentSerif, F.italiana]],
  [/techno|house|electro|edm|trance|dubstep|drum and bass|idm|electronic/, [F.orbitron, F.majorMono, F.audiowide, F.zenDots]],
  [/classical|opera|baroque|orchestral|soundtrack|score|romantic/, [F.cormorant, F.cinzel, F.italiana]],
  [/country|americana|bluegrass/, [F.rye, F.zilla]],
  [/folk|singer-songwriter|acoustic/, [F.typewriter, F.fraunces, F.caveat, F.instrumentSerif]],
  [/lo-fi|bedroom/, [F.caveat, F.spaceGrotesk]],
  [/reggaeton|latin|salsa|bossa|samba|cumbia/, [F.pacifico, F.righteous, F.lilita]],
  [/reggae|dancehall/, [F.righteous, F.lilita]],
  [/k-pop|j-pop|hyperpop/, [F.unbounded, F.zenDots]],
  [/experimental|art pop|avant/, [F.syne, F.gloock]],
  [/indie|alternative|shoegaze|dream pop/, [F.spaceGrotesk, F.syne, F.typewriter, F.familjen, F.instrumentSerif]],
  [/pop|dance/, [F.outfit, F.unbounded, F.abril, F.familjen, F.bigShoulders, F.gloock]],
]

export const DEFAULT_FONT = 'Figtree Variable'

// How a title is drawn: the font plus this album's own variation of it.
export type SongFont = { fontFamily: string; fontWeight?: number; letterSpacing?: string; textTransform?: 'uppercase' }
export const DEFAULT_SONG_FONT: SongFont = { fontFamily: `"${DEFAULT_FONT}"` }

// Same seed, same pick: an album always gets the same font (and variation).
function hash(seed: string) {
  let h = 0
  for (const ch of seed) h = (h * 31 + ch.charCodeAt(0)) | 0
  return Math.abs(h)
}
function pick<T>(options: T[], seed: string): T {
  return options[hash(seed) % options.length]
}

// Variation per album: a weight in the font's range, tighter or wider
// spacing, and sometimes capitals, so albums sharing a font still differ.
function vary(font: Font, seed: string): SongFont {
  const style: SongFont = { fontFamily: `"${font.family}"` }
  if (font.weights) {
    const [min, max] = font.weights
    const steps = Math.floor((max - min) / 100) + 1
    style.fontWeight = min + (hash(`${seed}#weight`) % steps) * 100
  }
  if (!font.fixed) {
    style.letterSpacing = pick(['-0.03em', '-0.015em', '0em', '0.02em', '0.05em'], `${seed}#spacing`)
    if (font.caps && hash(`${seed}#caps`) % 5 < 2) {
      style.textTransform = 'uppercase'
      style.letterSpacing = pick(['0.02em', '0.05em', '0.08em'], `${seed}#caps-spacing`) // capitals want more air
    }
  }
  return style
}

// The title style for these genres, its font loaded and ready to use.
export async function fontForGenres(genres: string[], seed: string): Promise<SongFont> {
  for (const genre of genres) {
    const rule = RULES.find(([match]) => match.test(genre.toLowerCase()))
    if (rule) {
      const font = pick(rule[1], seed)
      await font.load()
      await document.fonts.load(`700 1em "${font.family}"`).catch(() => {})
      return vary(font, seed)
    }
  }
  return DEFAULT_SONG_FONT
}

export async function getArtistGenres(spotifyArtistId: string): Promise<string[]> {
  try {
    const res = await fetch(`/api/artist/${spotifyArtistId}/genres`)
    return res.ok ? await res.json() : []
  } catch {
    return []
  }
}

// The song's title style (from its lead artist's genres, as in the full
// player), for showing its title anywhere. The app's font until it's known.
export function useSongFont(track: { artists: { id: string | null }[]; album: { name: string } } | null | undefined): SongFont {
  const [font, setFont] = useState<SongFont>(DEFAULT_SONG_FONT)
  const leadId = track?.artists[0]?.id
  const album = track?.album.name ?? ''
  useEffect(() => {
    if (!leadId) return setFont(DEFAULT_SONG_FONT)
    let cancelled = false
    getArtistGenres(leadId)
      .then((g) => fontForGenres(g, album))
      .then((f) => !cancelled && setFont(f))
      .catch(() => {})
    return () => {
      cancelled = true
    }
  }, [leadId, album])
  return font
}
