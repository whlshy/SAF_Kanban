// Copies of what a network board last loaded, kept in this browser's
// IndexedDB, so the board can still be read without a connection: after a
// reload on the website, and in the desktop app, which has no service worker
// to answer for the network. Only used when the browser says it is offline;
// a copy is a month old at most.

const DB_NAME = "saf-kanban-offline"
const STORE = "copies"
export const MAX_AGE_MS = 30 * 24 * 60 * 60 * 1000

let opening = null
function openDb() {
  if (!globalThis.indexedDB) return Promise.resolve(null)
  opening ||= new Promise((resolve) => {
    try {
      const request = globalThis.indexedDB.open(DB_NAME, 1)
      request.onupgradeneeded = () => request.result.createObjectStore(STORE)
      request.onsuccess = () => resolve(request.result)
      request.onerror = () => resolve(null)
      request.onblocked = () => resolve(null)
    } catch {
      resolve(null)
    }
  })
  return opening
}

const run = async (mode, work) => {
  const db = await openDb()
  if (!db) return null
  return new Promise((resolve) => {
    try {
      const transaction = db.transaction(STORE, mode)
      const request = work(transaction.objectStore(STORE))
      transaction.oncomplete = () => resolve(request?.result ?? null)
      transaction.onerror = () => resolve(null)
      transaction.onabort = () => resolve(null)
    } catch {
      resolve(null)
    }
  })
}

// The store used outside tests: IndexedDB, or nothing where there is none.
export const indexedDbStore = {
  save: (key, value) => run("readwrite", (store) => store.put({ value, savedAt: Date.now() }, key)),
  load: (key) => run("readonly", (store) => store.get(key)),
  // Removes every copy whose key starts with `prefix`.
  forget: (prefix) => run("readwrite", (store) => {
    const range = IDBKeyRange.bound(prefix, `${prefix}￿`)
    return store.delete(range)
  }),
}

const browserOffline = () => globalThis.navigator?.onLine === false

// Wraps a read so a successful answer is kept, and a read that fails while
// offline gets the kept answer instead (or its own error or answer without
// one). `failed` tells answers that stand for a failure, for reads that
// answer instead of throwing: those are never kept.
export function withOfflineCopy(key, load, { store = indexedDbStore, isOffline = browserOffline, now = Date.now, failed = () => false } = {}) {
  return async (...args) => {
    let value
    let error
    try {
      value = await load(...args)
    } catch (thrown) {
      error = thrown
    }
    if (!error && !failed(value)) {
      // Keeping a copy never holds up or breaks the read.
      Promise.resolve(store.save(key, value)).catch(() => {})
      return value
    }
    if (isOffline()) {
      const copy = await Promise.resolve(store.load(key)).catch(() => null)
      if (copy && now() - copy.savedAt < MAX_AGE_MS) return copy.value
    }
    if (error) throw error
    return value
  }
}

export const forgetOfflineCopies = (prefix, store = indexedDbStore) =>
  Promise.resolve(store.forget(prefix)).catch(() => null)
