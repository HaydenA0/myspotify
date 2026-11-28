// A song title for the big displays (full player, home card): clutter in
// brackets or after " - " is dropped (featured artists, remaster notes, radio
// edits), and version words become small tags next to the title (LIVE,
// REMIX, …) so a live version or a remix still reads as one. Anything else in
// brackets stays in the title, e.g. "(Interlude)" or "(Part II)".

const CLUTTER = [
  /^(feat\.?|ft\.?|featuring|with)\s/, // the artist line already lists them
  /remaster/,
  /^(radio|single|album|clean|explicit)( edit| version| mix)?$/,
  /^original( mix| version)?$/,
  /^(mono|stereo)( version| mix)?$/,
]

const TAGS: [RegExp, string][] = [
  [/taylor[’']s version/, 'TAYLOR’S VERSION'],
  [/\bremix\b/, 'REMIX'],
  [/\blive\b/, 'LIVE'],
  [/\bunplugged\b/, 'UNPLUGGED'],
  [/\bacoustic\b/, 'ACOUSTIC'],
  [/\bdemo\b/, 'DEMO'],
  [/\binstrumental\b/, 'INSTRUMENTAL'],
  [/\bsped up\b/, 'SPED UP'],
  [/\bslowed\b/, 'SLOWED'],
  [/\bextended\b/, 'EXTENDED'],
]

type Part = { kind: 'drop' } | { kind: 'tag'; tag: string } | { kind: 'keep' }

function classify(text: string): Part {
  const t = text.trim().toLowerCase()
  if (CLUTTER.some((re) => re.test(t))) return { kind: 'drop' }
  const tag = TAGS.find(([re]) => re.test(t))
  if (tag) return { kind: 'tag', tag: tag[1] }
  // "(Piano Version)" → PIANO
  const version = t.match(/^(.+?)\s+version$/)
  if (version) return { kind: 'tag', tag: version[1].toUpperCase() }
  return { kind: 'keep' }
}

// Just the featured artists out ("(feat. X)", "[with X]", "- feat. X",
// "ft. X"): the artist line under every title already lists them. For song
// lists, the bar, the bucket and search; displayTitle goes further.
export function withoutFeatures(name: string) {
  const cleaned = name
    .replace(/\s*[([](feat\.?|ft\.?|featuring|with)\s[^()[\]]*[)\]]/gi, '')
    .replace(/\s+[-–—]\s+(feat\.?|ft\.?|featuring|with)\s.*$/i, '')
    .replace(/\s+(feat\.?|ft\.|featuring)\s.*$/i, '')
    .trim()
  return cleaned || name
}

export function displayTitle(name: string): { title: string; tags: string[] } {
  const tags: string[] = []
  let title = name

  // "Song - 2011 Remaster", "Song - Live at Wembley"
  const dash = title.match(/^(.+?)\s+[-–—]\s+(.+)$/)
  if (dash) {
    const part = classify(dash[2])
    if (part.kind !== 'keep') title = dash[1]
    if (part.kind === 'tag') tags.push(part.tag)
  }

  // "(feat. X)", "[Live]"; a group opening the title, like "(I Can't Get No) Satisfaction", stays.
  title = title.replace(/\s*[([]([^()[\]]*)[)\]]/g, (whole, inner: string, at: number) => {
    if (at === 0) return whole
    const part = classify(inner)
    if (part.kind === 'tag') tags.push(part.tag)
    return part.kind === 'keep' ? whole : ''
  })

  // "Song feat. X" without brackets
  title = title.replace(/\s+(feat\.?|ft\.|featuring)\s.*$/i, '').trim()

  return title ? { title, tags: [...new Set(tags)] } : { title: name, tags: [] }
}
