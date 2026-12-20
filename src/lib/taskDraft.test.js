import test from 'node:test'
import assert from 'node:assert/strict'
import { applyDraft, changedFields, draftKey, loadDraft, pickFields, pruneDrafts, removeDraft, saveDraft } from './taskDraft.js'

const memory = () => {
  const map = new Map()
  return {
    getItem: (k) => (map.has(k) ? map.get(k) : null),
    setItem: (k, v) => map.set(k, String(v)),
    removeItem: (k) => map.delete(k),
    key: (i) => [...map.keys()][i] ?? null,
    get length() { return map.size },
  }
}

const task = { id: 'a1', title: 'First load 500s', des: 'old', column: 'Todo', priority: 'high', assignee: '', assignees: [], labels: ['bug'] }

test('only edited fields count as changes', () => {
  assert.deepEqual(changedFields(pickFields(task), { ...pickFields(task), des: 'new' }), ['des'])
  assert.deepEqual(changedFields(pickFields(task), pickFields({ ...task, extra: 1 })), [])
})

test('a draft brings back what was typed', () => {
  const draft = { base: pickFields(task), data: { ...pickFields(task), des: 'half written' } }
  const { data, edited, conflicts } = applyDraft(task, draft)
  assert.equal(data.des, 'half written')
  assert.deepEqual(edited, ['des'])
  assert.deepEqual(conflicts, [])
})

test('a field changed elsewhere and not edited in the draft is kept', () => {
  const draft = { base: pickFields(task), data: { ...pickFields(task), des: 'half written' } }
  const moved = { ...task, column: 'Doing' } // an agent moved the card meanwhile
  const { data, conflicts } = applyDraft(moved, draft)
  assert.equal(data.column, 'Doing')
  assert.equal(data.des, 'half written')
  assert.deepEqual(conflicts, [])
})

test('a field edited in the draft and changed elsewhere is a conflict', () => {
  const draft = { base: pickFields(task), data: { ...pickFields(task), des: 'mine' } }
  const { data, conflicts } = applyDraft({ ...task, des: 'theirs' }, draft)
  assert.equal(data.des, 'mine')
  assert.deepEqual(conflicts, ['des'])
})

test('a draft that matches the task changes nothing', () => {
  const draft = { base: pickFields(task), data: { ...pickFields(task), des: 'same' } }
  assert.deepEqual(applyDraft({ ...task, des: 'same' }, draft).edited, [])
})

test('drafts are kept per board and task, and expire after 30 days', () => {
  const storage = memory()
  assert.equal(draftKey('b1', 'a1'), 'taskDraft:b1:a1')
  assert.equal(draftKey('b1', null), 'taskDraft:b1:new')
  assert.equal(draftKey(undefined, 'a1'), null)
  const key = draftKey('b1', 'a1')
  saveDraft(key, { base: pickFields(task), data: pickFields(task) }, { storage, now: 1000 })
  assert.equal(loadDraft(key, { storage, now: 2000 }).savedAt, 1000)
  assert.equal(loadDraft(key, { storage, now: 1000 + 31 * 864e5 }), null)
  assert.equal(storage.length, 0)
  saveDraft(key, { base: {}, data: {} }, { storage, now: 0 })
  saveDraft(draftKey('b1', 'a2'), { base: {}, data: {} }, { storage, now: 40 * 864e5 })
  pruneDrafts({ storage, now: 41 * 864e5 })
  assert.equal(storage.length, 1)
  removeDraft(draftKey('b1', 'a2'), { storage })
  assert.equal(storage.length, 0)
})
