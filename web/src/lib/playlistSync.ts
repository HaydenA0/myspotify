// Turns "the playlist was in order A, should now be in order B" into the
// operations Spotify's API can do. Its constraints:
//  - a move relocates one song (we never need contiguous ranges),
//  - a remove deletes *every* copy of a song, so kept duplicates are re-added,
//  - an add inserts songs at a position.
// Pure functions, so they can be tested without Spotify.

export type SyncItem = { key: string; uri: string }

export type SyncOp =
  | { kind: 'remove'; uris: string[] }
  | { kind: 'move'; from: number; to: number } // `to` is the final position
  | { kind: 'add'; uris: string[]; position: number }

// Indices (into `seq`) of a longest strictly increasing subsequence.
function longestIncreasing(seq: number[]): Set<number> {
  const tails: number[] = [] // index into seq of the smallest tail per length
  const prev = new Array<number>(seq.length).fill(-1)
  for (let i = 0; i < seq.length; i++) {
    let lo = 0
    let hi = tails.length
    while (lo < hi) {
      const mid = (lo + hi) >> 1
      if (seq[tails[mid]] < seq[i]) lo = mid + 1
      else hi = mid
    }
    if (lo > 0) prev[i] = tails[lo - 1]
    tails[lo] = i
  }
  const keep = new Set<number>()
  for (let i = tails.length ? tails[tails.length - 1] : -1; i >= 0; i = prev[i]) keep.add(i)
  return keep
}

export function planSync(from: SyncItem[], to: SyncItem[]): SyncOp[] {
  const ops: SyncOp[] = []
  const targetKeys = new Set(to.map((i) => i.key))

  // 1. Removals. Removing a URI takes all its copies, kept ones included.
  const removedUris = new Set(from.filter((i) => !targetKeys.has(i.key)).map((i) => i.uri))
  if (removedUris.size) ops.push({ kind: 'remove', uris: [...removedUris] })
  const list = from.filter((i) => !removedUris.has(i.uri))

  // 2. Moves among the survivors: keep a longest run already in target order,
  //    move the rest, each right after its target predecessor.
  const surviving = new Set(list.map((i) => i.key))
  const target = to.filter((i) => surviving.has(i.key))
  const targetIndex = new Map(target.map((i, n) => [i.key, n]))
  const inPlace = longestIncreasing(list.map((i) => targetIndex.get(i.key)!))
  const toMove = list
    .filter((_, n) => !inPlace.has(n))
    .sort((a, b) => targetIndex.get(a.key)! - targetIndex.get(b.key)!)
  for (const item of toMove) {
    const fromPos = list.findIndex((i) => i.key === item.key)
    list.splice(fromPos, 1)
    const t = targetIndex.get(item.key)!
    const toPos = t === 0 ? 0 : list.findIndex((i) => i.key === target[t - 1].key) + 1
    list.splice(toPos, 0, item)
    if (fromPos !== toPos) ops.push({ kind: 'move', from: fromPos, to: toPos })
  }

  // 3. Additions (new songs and casualties of step 1) at their final
  //    positions, ascending, grouping consecutive ones into one request.
  for (let n = 0; n < to.length; n++) {
    if (surviving.has(to[n].key)) continue
    const last = ops[ops.length - 1]
    if (last?.kind === 'add' && last.position + last.uris.length === n) last.uris.push(to[n].uri)
    else ops.push({ kind: 'add', uris: [to[n].uri], position: n })
  }
  return ops
}

// Applies ops the way Spotify does; used to test planSync.
export function simulate(list: SyncItem[], ops: SyncOp[], keyFor: (uri: string) => string): SyncItem[] {
  let out = [...list]
  for (const op of ops) {
    if (op.kind === 'remove') out = out.filter((i) => !op.uris.includes(i.uri))
    else if (op.kind === 'move') out.splice(op.to, 0, out.splice(op.from, 1)[0])
    else out.splice(op.position, 0, ...op.uris.map((uri) => ({ key: keyFor(uri), uri })))
  }
  return out
}
