import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import {
  CHECK_EVERY_MS, LATEST_SCRIPT_VERSION, SCRIPT_FEATURES, missingScriptFeatures,
  needsCheck, scriptVersionFromInfo, shouldShowUpdate,
} from './scriptVersion.js'

test('the latest version matches apps-script/Code.gs', () => {
  const code = readFileSync(new URL('../../apps-script/Code.gs', import.meta.url), 'utf8')
  const declared = Number(code.match(/const SCRIPT_VERSION = (\d+);/)[1])
  assert.equal(LATEST_SCRIPT_VERSION, declared)
  assert.equal(SCRIPT_FEATURES.at(-1).version, declared, 'describe what the newest version adds')
})

test('the version is read from the answer to action=info', () => {
  const answer = (body, ok = true) => ({ ok, body })
  assert.equal(scriptVersionFromInfo(answer({ status: 'success', action: 'info', version: 5 })), 5)
  // v1 doesn't know the action and says so.
  assert.equal(scriptVersionFromInfo(answer({ status: 'error', message: '不支援或缺少 action：info' })), 1)
  // Not reachable, not JSON, or an unexpected answer: unknown.
  assert.equal(scriptVersionFromInfo(null), null)
  assert.equal(scriptVersionFromInfo(answer(null, false)), null)
  assert.equal(scriptVersionFromInfo(answer('<html>')), null)
  assert.equal(scriptVersionFromInfo(answer({ status: 'error', code: 'SHEET_MISMATCH', version: 7 })), null)
})

test('what an update would add', () => {
  assert.deepEqual(missingScriptFeatures(5).map((f) => f.version), [6, 7])
  assert.deepEqual(missingScriptFeatures(LATEST_SCRIPT_VERSION), [])
  assert.equal(missingScriptFeatures(1).length, SCRIPT_FEATURES.length)
})

test('the script is asked at most once a day', () => {
  const now = 1_800_000_000_000
  assert.equal(needsCheck(null, now), true)
  assert.equal(needsCheck({ version: 5, checkedAt: now - 1000 }, now), false)
  assert.equal(needsCheck({ version: 5, checkedAt: now - CHECK_EVERY_MS }, now), true)
  // A clock that went backwards doesn't stop checks for good.
  assert.equal(needsCheck({ version: 5, checkedAt: now + CHECK_EVERY_MS }, now), true)
})

test('the notice shows for an older script until dismissed for the current latest', () => {
  assert.equal(shouldShowUpdate({ version: 5 }), true)
  assert.equal(shouldShowUpdate({ version: LATEST_SCRIPT_VERSION }), false)
  assert.equal(shouldShowUpdate({ version: 5, dismissedFor: LATEST_SCRIPT_VERSION }), false)
  assert.equal(shouldShowUpdate({ version: 5, dismissedFor: LATEST_SCRIPT_VERSION - 1 }), true)
  assert.equal(shouldShowUpdate(null), false)
  assert.equal(shouldShowUpdate({ version: null }), false)
})
