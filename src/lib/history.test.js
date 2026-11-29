import test from 'node:test'
import assert from 'node:assert/strict'
import { filterHistory, parseHistory } from './history.js'

test('deleted tasks are listed newest first, with the time as the Sheet shows it', () => {
  const records = parseHistory([
    ['a', 'Older', '', '', 'Todo', 'low', 'Amy', 45000.5],
    ['b', 'Newer', 'SAF-2', 'notes', 'Done', 'high', '', '2026-11-05 09:30:00'],
    ['c', 'No time', '', '', 'Todo', '', '', ''],
    [],
  ])
  assert.deepEqual(records.map((r) => r.id), ['b', 'a', 'c'])
  assert.equal(records[0].deletedAt, '2026-11-05 09:30')
  assert.equal(records[1].deletedAt, '2023-03-15 12:00')
  assert.equal(records[0].issueId, 'SAF-2')
})

test('the history search matches every word in any field', () => {
  const records = parseHistory([
    ['a', 'Fix login', '', '', 'Todo', 'low', 'Amy', 45000],
    ['b', 'Fix logout', '', '', 'Done', 'low', 'Ben', 45001],
  ])
  assert.deepEqual(filterHistory(records, 'fix').map((r) => r.id), ['b', 'a'])
  assert.deepEqual(filterHistory(records, 'fix amy').map((r) => r.id), ['a'])
  assert.deepEqual(filterHistory(records, 'done').map((r) => r.id), ['b'])
  assert.equal(filterHistory(records, '  ').length, 2)
})

test('the creation time in column I is kept, whether text or a date the Sheet recognised', () => {
  const records = parseHistory([
    ['a', 'Text', '', '', 'Todo', '', '', '2026-11-21 11:00:00', '2026-11-20 09:15:00'],
    ['b', 'Date', '', '', 'Todo', '', '', '2026-11-21 10:00:00', 45000.5],
    ['c', 'None', '', '', 'Todo', '', '', '2026-11-21 09:00:00'],
  ])
  assert.deepEqual(records.map((r) => [r.id, r.createdAt]), [
    ['a', '2026-11-20 09:15:00'],
    ['b', '2023-03-15 12:00'],
    ['c', ''],
  ])
})

test('labels in column K are parsed and searchable in history', () => {
  const records = parseHistory([
    ['a', 'Old bug', '', '', 'Todo', 'high', 'Amy', '2026-11-26 10:00:00', '2026-11-25 09:00:00', '2026-11-25 10:00:00', 'bug, frontend'],
    ['b', 'Plain', '', '', 'Todo', 'low', '', '2026-11-26 09:00:00'],
  ])
  assert.deepEqual(records[0].labels, ['bug', 'frontend'])
  assert.equal('labels' in records[1], false)
  assert.deepEqual(filterHistory(records, 'frontend').map((r) => r.id), ['a'])
})

test('filterHistory searches multi-assignee GitHub closed issues and comma-containing labels', () => {
  const records = [
    {
      id: '42',
      title: 'Fix OAuth flow',
      des: 'Token refresh',
      issueId: '#42',
      column: '',
      assignees: ['alice', 'bob'],
      assignee: 'alice, bob',
      labels: ['priority: high, urgent'],
      stateReason: 'not_planned',
    },
    {
      id: '43',
      title: 'Unassigned closed',
      des: '',
      issueId: '#43',
      column: '',
      assignees: [],
      assignee: 'ghost-stale',
      labels: ['docs'],
      stateReason: 'completed',
    },
  ]

  assert.deepEqual(filterHistory(records, 'alice').map((r) => r.id), ['42'])
  assert.deepEqual(filterHistory(records, 'bob').map((r) => r.id), ['42'])
  assert.deepEqual(filterHistory(records, '#42').map((r) => r.id), ['42'])
  assert.deepEqual(filterHistory(records, 'urgent').map((r) => r.id), ['42'])
  assert.deepEqual(filterHistory(records, 'ghost-stale').map((r) => r.id), [])
})
