// A display font per genre, to give each album/playlist its own character.
// The first genre (most voted on MusicBrainz) that matches a rule wins; rules
// with several fonts pick one per album/playlist, so similar records still
// differ. Fonts load on demand.

type Font = { family: string; load: () => Promise<unknown> }

const F = {
  anton: { family: 'Anton', load: () => import('@fontsource/anton') },
  bungee: { family: 'Bungee', load: () => import('@fontsource/bungee') },
  rubikMono: { family: 'Rubik Mono One', load: () => import('@fontsource/rubik-mono-one') },
  dmSerif: { family: 'DM Serif Display', load: () => import('@fontsource/dm-serif-display') },
  playfair: { family: 'Playfair Display Variable', load: () => import('@fontsource-variable/playfair-display') },
  fraunces: { family: 'Fraunces Variable', load: () => import('@fontsource-variable/fraunces') },
  bebas: { family: 'Bebas Neue', load: () => import('@fontsource/bebas-neue') },
  marker: { family: 'Permanent Marker', load: () => import('@fontsource/permanent-marker') },
  abril: { family: 'Abril Fatface', load: () => import('@fontsource/abril-fatface') },
  blackletter: { family: 'UnifrakturMaguntia', load: () => import('@fontsource/unifrakturmaguntia') },
  metalMania: { family: 'Metal Mania', load: () => import('@fontsource/metal-mania') },
  orbitron: { family: 'Orbitron Variable', load: () => import('@fontsource-variable/orbitron') },
  majorMono: { family: 'Major Mono Display', load: () => import('@fontsource/major-mono-display') },
  audiowide: { family: 'Audiowide', load: () => import('@fontsource/audiowide') },
  monoton: { family: 'Monoton', load: () => import('@fontsource/monoton') },
  shrikhand: { family: 'Shrikhand', load: () => import('@fontsource/shrikhand') },
  lobster: { family: 'Lobster', load: () => import('@fontsource/lobster') },
  cormorant: { family: 'Cormorant Garamond', load: () => import('@fontsource/cormorant-garamond/700.css') },
  cinzel: { family: 'Cinzel Variable', load: () => import('@fontsource-variable/cinzel') },
  zilla: { family: 'Zilla Slab', load: () => import('@fontsource/zilla-slab/700.css') },
  rye: { family: 'Rye', load: () => import('@fontsource/rye') },
  typewriter: { family: 'Special Elite', load: () => import('@fontsource/special-elite') },
  caveat: { family: 'Caveat Variable', load: () => import('@fontsource-variable/caveat') },
  righteous: { family: 'Righteous', load: () => import('@fontsource/righteous') },
  pacifico: { family: 'Pacifico', load: () => import('@fontsource/pacifico') },
  unbounded: { family: 'Unbounded Variable', load: () => import('@fontsource-variable/unbounded') },
  pixel: { family: 'Press Start 2P', load: () => import('@fontsource/press-start-2p') },
  spaceGrotesk: { family: 'Space Grotesk Variable', load: () => import('@fontsource-variable/space-grotesk') },
  syne: { family: 'Syne Variable', load: () => import('@fontsource-variable/syne') },
  outfit: { family: 'Outfit Variable', load: () => import('@fontsource-variable/outfit') },
} satisfies Record<string, Font>

// Most specific first.
const RULES: [RegExp, Font[]][] = [
  [/chiptune|video game|8-bit|bitpop/, [F.pixel]],
  [/black metal|death metal|doom/, [F.blackletter]],
  [/metal|metalcore|deathcore|grindcore/, [F.metalMania, F.blackletter]],
  [/synthwave|new wave|synth-pop|80s|italo/, [F.monoton, F.audiowide]],
  [/disco|funk|boogie/, [F.shrikhand, F.monoton]],
  [/hip ?hop|rap|trap|drill|grime|boom bap/, [F.anton, F.bungee, F.rubikMono]],
  [/r&b|rnb|rhythm and blues|neo soul/, [F.dmSerif, F.playfair, F.fraunces]],
  [/soul|motown|doo-wop|gospel/, [F.lobster, F.playfair]],
  [/jazz|blues|swing|bebop/, [F.playfair, F.abril]],
  [/punk|hardcore|grunge|emo/, [F.marker, F.bebas]],
  [/rock/, [F.bebas, F.abril]],
  [/techno|house|electro|edm|trance|dubstep|drum and bass|idm|ambient|electronic/, [F.orbitron, F.majorMono, F.audiowide]],
  [/classical|opera|baroque|orchestral|soundtrack|score|romantic/, [F.cormorant, F.cinzel]],
  [/country|americana|bluegrass/, [F.rye, F.zilla]],
  [/folk|singer-songwriter|acoustic/, [F.typewriter, F.fraunces, F.caveat]],
  [/lo-fi|bedroom/, [F.caveat, F.spaceGrotesk]],
  [/reggaeton|latin|salsa|bossa|samba|cumbia/, [F.pacifico, F.righteous]],
  [/reggae|dancehall|afro/, [F.righteous]],
  [/k-pop|j-pop|hyperpop/, [F.unbounded]],
  [/experimental|art pop|avant/, [F.syne]],
  [/indie|alternative|shoegaze|dream pop/, [F.spaceGrotesk, F.syne, F.typewriter]],
  [/pop|dance/, [F.outfit, F.unbounded, F.abril]],
]

export const DEFAULT_FONT = 'Figtree Variable'

// Same seed, same pick: an album always gets the same font.
function pick<T>(options: T[], seed: string): T {
  let hash = 0
  for (const ch of seed) hash = (hash * 31 + ch.charCodeAt(0)) | 0
  return options[Math.abs(hash) % options.length]
}

// The font family for these genres, loaded and ready to use.
export async function fontForGenres(genres: string[], seed: string): Promise<string> {
  for (const genre of genres) {
    const rule = RULES.find(([match]) => match.test(genre.toLowerCase()))
    if (rule) {
      const font = pick(rule[1], seed)
      await font.load()
      await document.fonts.load(`700 1em "${font.family}"`).catch(() => {})
      return font.family
    }
  }
  return DEFAULT_FONT
}

export async function getArtistGenres(spotifyArtistId: string): Promise<string[]> {
  try {
    const res = await fetch(`/api/artist/${spotifyArtistId}/genres`)
    return res.ok ? await res.json() : []
  } catch {
    return []
  }
}
