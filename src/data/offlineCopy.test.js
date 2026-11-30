import test from 'node:test'
import assert from 'node:assert/strict'
import { MAX_AGE_MS, withOfflineCopy } from './offlineCopy.js'

const memoryStore = () => {
  const map = new Map()
  return {
    map,
    save: async (key, value) => { map.set(key, { value, savedAt: Date.now() }) },
    load: async (key) => map.get(key) ?? null,
    forget: async (prefix) => { for (const key of [...map.keys()]) if (key.startsWith(prefix)) map.delete(key) },
  }
}
const tick = () => new Promise((resolve) => setTimeout(resolve, 0))

test('a successful read is kept and returned as is', async () => {
  const store = memoryStore()
  const read = withOfflineCopy('github|a/b|tasks', async () => [{ id: 1 }], { store, isOffline: () => false })
  assert.deepEqual(await read(), [{ id: 1 }])
  await tick()
  assert.deepEqual(store.map.get('github|a/b|tasks').value, [{ id: 1 }])
})

test('offline, a failed read gets the kept copy', async () => {
  const store = memoryStore()
  let online = true
  let fail = false
  const read = withOfflineCopy('k', async () => {
    if (fail) throw Object.assign(new Error('offline'), { code: 'GITHUB_OFFLINE' })
    return ['issue']
  }, { store, isOffline: () => !online })
  await read(); await tick()
  online = false; fail = true
  assert.deepEqual(await read(), ['issue'])
})

test('online, a failed read still fails (no stale copy shown as current)', async () => {
  const store = memoryStore()
  await store.save('k', ['old'])
  const read = withOfflineCopy('k', async () => { throw new Error('rate limited') }, { store, isOffline: () => false })
  await assert.rejects(read, /rate limited/)
})

test('offline without a copy, or with one too old, the error comes through', async () => {
  const store = memoryStore()
  const failing = async () => { throw new Error('offline') }
  await assert.rejects(withOfflineCopy('none', failing, { store, isOffline: () => true }), /offline/)
  store.map.set('old', { value: ['x'], savedAt: 0 })
  const later = () => MAX_AGE_MS + 1
  await assert.rejects(withOfflineCopy('old', failing, { store, isOffline: () => true, now: later }), /offline/)
})

test('an answer that stands for a failure is not kept, and offline gets the copy', async () => {
  const store = memoryStore()
  let online = true
  let answer = { status: 'ready', records: ['deleted task'] }
  const read = withOfflineCopy('history', async () => answer, { store, isOffline: () => !online, failed: (r) => r.status === 'error' })
  await read(); await tick()
  answer = { status: 'error', records: [] }
  assert.deepEqual(await read(), { status: 'error', records: [] }, 'online, the failure shows')
  await tick()
  assert.deepEqual(store.map.get('history').value.records, ['deleted task'], 'and the good copy stays')
  online = false
  assert.deepEqual(await read(), { status: 'ready', records: ['deleted task'] })
})

test('a store that breaks never breaks the read', async () => {
  const broken = { save: () => { throw new Error('quota') }, load: async () => { throw new Error('gone') } }
  const ok = withOfflineCopy('k', async () => 'value', { store: { ...broken, save: async () => { throw new Error('quota') } }, isOffline: () => false })
  assert.equal(await ok(), 'value')
  const failing = withOfflineCopy('k', async () => { throw new Error('offline') }, { store: broken, isOffline: () => true })
  await assert.rejects(failing, /offline/)
})
