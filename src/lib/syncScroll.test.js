import test from 'node:test'
import assert from 'node:assert/strict'
import { buildAnchors, mapScroll } from './syncScroll.js'

test('anchors start at the top and end at the bottom of both sides', () => {
  const anchors = buildAnchors([{ e: 100, p: 300 }, { e: 200, p: 400 }], 500, 900)
  assert.deepEqual(anchors, [{ e: 0, p: 0 }, { e: 100, p: 300 }, { e: 200, p: 400 }, { e: 500, p: 900 }])
})

test('pairs that run backwards or past the end are left out', () => {
  const anchors = buildAnchors([
    { e: 200, p: 150 }, // fine
    { e: 100, p: 300 }, // sorted first, so 200/150 then runs backwards in p
    { e: 300, p: 2000 }, // past the preview's end
  ], 400, 800)
  assert.deepEqual(anchors, [{ e: 0, p: 0 }, { e: 100, p: 300 }, { e: 400, p: 800 }])
})

test('nothing to scroll on one side maps everything to the top', () => {
  const anchors = buildAnchors([{ e: 50, p: 60 }], 0, 800)
  assert.deepEqual(anchors, [{ e: 0, p: 0 }])
  assert.equal(mapScroll(anchors, 120), 0)
})

test('offsets between anchors are interpolated, both ways', () => {
  const anchors = [{ e: 0, p: 0 }, { e: 100, p: 300 }, { e: 500, p: 900 }]
  assert.equal(mapScroll(anchors, 50), 150)
  assert.equal(mapScroll(anchors, 300), 600)
  assert.equal(mapScroll(anchors, 600, 'p', 'e'), 300)
  assert.equal(mapScroll(anchors, 150, 'p', 'e'), 50)
})

test('offsets outside the anchors stick to the ends', () => {
  const anchors = [{ e: 0, p: 0 }, { e: 500, p: 900 }]
  assert.equal(mapScroll(anchors, -20), 0)
  assert.equal(mapScroll(anchors, 700), 900)
})
