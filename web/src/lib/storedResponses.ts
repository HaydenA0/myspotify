// Persistent store for Spotify API responses (IndexedDB: survives restarts and
// has room for big playlists, unlike localStorage's ~5 MB).

const DB_NAME = 'myspotify'
const STORE = 'responses'
const MAX_ENTRIES = 500 // least recently used beyond this are dropped

export type StoredResponse = { path: string; data: unknown; fetchedAt: number; usedAt: number }

let dbPromise: Promise<IDBDatabase> | null = null

function db() {
  dbPromise ??= new Promise((resolve, reject) => {
    const request = indexedDB.open(DB_NAME, 1)
    request.onupgradeneeded = () => {
      request.result.createObjectStore(STORE, { keyPath: 'path' }).createIndex('usedAt', 'usedAt')
    }
    request.onsuccess = () => resolve(request.result)
    request.onerror = () => reject(request.error)
  })
  return dbPromise
}

function run<T>(mode: IDBTransactionMode, fn: (store: IDBObjectStore) => IDBRequest<T>): Promise<T> {
  return db().then(
    (d) =>
      new Promise((resolve, reject) => {
        const request = fn(d.transaction(STORE, mode).objectStore(STORE))
        request.onsuccess = () => resolve(request.result)
        request.onerror = () => reject(request.error)
      }),
  )
}

// Storage problems (private mode, quota) must never break the app: reads
// then miss and writes are skipped.
export async function readStored(path: string): Promise<StoredResponse | undefined> {
  try {
    const entry = await run<StoredResponse | undefined>('readonly', (s) => s.get(path))
    if (entry) run('readwrite', (s) => s.put({ ...entry, usedAt: Date.now() })).catch(() => {})
    return entry
  } catch {
    return undefined
  }
}

let writesSincePrune = 0

export async function writeStored(path: string, data: unknown) {
  try {
    const now = Date.now()
    await run('readwrite', (s) => s.put({ path, data, fetchedAt: now, usedAt: now }))
    if (++writesSincePrune >= 25) {
      writesSincePrune = 0
      await prune()
    }
  } catch {
    // ignore
  }
}

async function prune() {
  const count = await run<number>('readonly', (s) => s.count())
  if (count <= MAX_ENTRIES) return
  const d = await db()
  let toDelete = count - MAX_ENTRIES
  const cursorRequest = d.transaction(STORE, 'readwrite').objectStore(STORE).index('usedAt').openCursor()
  cursorRequest.onsuccess = () => {
    const cursor = cursorRequest.result
    if (!cursor || toDelete-- <= 0) return
    cursor.delete()
    cursor.continue()
  }
}

export async function clearStored() {
  try {
    await run('readwrite', (s) => s.clear())
  } catch {
    // ignore
  }
}

// Drop stored responses whose path matches, e.g. after changing the data.
export async function deleteStoredWhere(match: (path: string) => boolean) {
  try {
    const d = await db()
    await new Promise<void>((resolve, reject) => {
      const tx = d.transaction(STORE, 'readwrite')
      const cursorRequest = tx.objectStore(STORE).openCursor()
      cursorRequest.onsuccess = () => {
        const cursor = cursorRequest.result
        if (!cursor) return
        if (match(cursor.key as string)) cursor.delete()
        cursor.continue()
      }
      tx.oncomplete = () => resolve()
      tx.onerror = () => reject(tx.error)
    })
  } catch {
    // ignore
  }
}
