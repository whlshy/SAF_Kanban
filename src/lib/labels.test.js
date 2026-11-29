import test from 'node:test'
import assert from 'node:assert/strict'
import {
  LABEL_PALETTE,
  formatLabels,
  hashLabelColor,
  labelColorToHex,
  labelOptions,
  normalizeLabelDefs,
  parseLabels,
  resolveLabelStyle,
  taskLabels,
} from './labels.js'

test('parseLabels trims, splits commas, and deduplicates case-insensitively', () => {
  assert.deepEqual(parseLabels(' bug, Frontend , BUG, , ui '), ['bug', 'Frontend', 'ui'])
  assert.deepEqual(parseLabels(['bug, docs', 'DOCS', '']), ['bug', 'docs'])
  assert.equal(formatLabels(['bug', 'frontend']), 'bug, frontend')
})

test('normalizeLabelDefs preserves valid palette keys and hex colors', () => {
  assert.deepEqual(
    normalizeLabelDefs([
      { name: ' bug ', color: 'RED' },
      { name: 'custom', color: '#3b82f6' },
      { name: 'bad-color', color: 'neon' },
      { name: 'BUG', color: 'blue' },
      { name: '  ', color: 'green' },
    ]),
    [
      { name: 'bug', color: 'red' },
      { name: 'custom', color: '#3b82f6' },
      { name: 'bad-color' },
    ]
  )
})

test('resolveLabelStyle prefers board definition, supports hex, and falls back to stable hash', () => {
  const defs = [
    { name: 'bug', color: 'red' },
    { name: 'brand', color: '#3b82f6' },
  ]
  const bugDark = resolveLabelStyle('BUG', defs, true)
  assert.equal(bugDark.dot, '#ef4444')

  const brandLight = resolveLabelStyle('brand', defs, false)
  assert.equal(brandLight.dot, '#3b82f6')
  assert.ok(brandLight.backgroundColor.startsWith('rgba(59, 130, 246,'))

  const hash1 = hashLabelColor('freeform-tag')
  const hash2 = hashLabelColor('FREEFORM-TAG')
  assert.equal(hash1, hash2)
  assert.notEqual(hash1, 'gray')
})

test('labelOptions lists board labels first then freeform labels from tasks', () => {
  const defs = [{ name: 'bug', color: 'red' }, { name: 'docs', color: 'gray' }]
  const tasks = [
    { labels: ['frontend', 'BUG'] },
    { labels: ['cli', 'Frontend'] },
  ]
  assert.deepEqual(labelOptions(defs, tasks), ['bug', 'docs', 'frontend', 'cli'])
})

test('taskLabels and splitCommas/allowCommas preserve commas in GitHub arrays while splitting Sheet strings', () => {
  assert.deepEqual(parseLabels(['priority: high, urgent', 'bug', 'BUG'], { splitCommas: false }), [
    'priority: high, urgent',
    'bug',
  ])
  assert.deepEqual(taskLabels('bug, docs'), ['bug', 'docs'])
  assert.deepEqual(taskLabels(['priority: high, urgent', ' BUG ']), ['priority: high, urgent', 'BUG'])
  assert.deepEqual(taskLabels({ labels: ['priority: high, urgent', 'bug'] }, { allowCommas: true }), ['priority: high, urgent', 'bug'])
  assert.deepEqual(taskLabels({ labels: 'bug, docs' }, { allowCommas: false }), ['bug', 'docs'])
  assert.deepEqual(taskLabels({}), [])

  assert.deepEqual(normalizeLabelDefs([{ name: 'a, b', color: 'red' }]), [{ name: 'a  b', color: 'red' }])
  assert.deepEqual(normalizeLabelDefs([{ name: 'a, b', color: 'red' }], { allowCommas: true }), [
    { name: 'a, b', color: 'red' },
  ])

  assert.deepEqual(
    labelOptions([{ name: 'priority: high, urgent', color: '#ef4444' }], [{ labels: ['scope: a, b'] }]),
    ['priority: high, urgent', 'scope: a, b']
  )
})

test('labelColorToHex converts palette keys, #RRGGBB, bare hex, and deterministic fallbacks to 6-hex without #', () => {
  assert.equal(labelColorToHex('red'), 'ef4444')
  assert.equal(labelColorToHex('RED'), 'ef4444')
  assert.equal(labelColorToHex('#3B82F6'), '3b82f6')
  assert.equal(labelColorToHex('D73A4A'), 'd73a4a')
  assert.equal(labelColorToHex('', 'my-label'), LABEL_PALETTE[hashLabelColor('my-label')].dot.slice(1))
  assert.equal(labelColorToHex('invalid', ''), '3b82f6')
})
