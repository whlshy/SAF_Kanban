import test from 'node:test'
import assert from 'node:assert/strict'
import { resolveIssueUrl } from './issueUrl.js'

const githubBoard = { type: 'github', owner: 'whlshy', repo: 'SAF_Kanban', jiraLink: 'https://jira.example.com/' }
const sheetBoard = { type: 'sheet', jiraLink: 'https://jira.example.com/browse/' }

test('resolveIssueUrl prefers explicit safe task.issueUrl and blocks unsafe schemes', () => {
  assert.equal(
    resolveIssueUrl({ issueUrl: 'https://github.com/a/b/issues/9', issueId: '#1' }, githubBoard),
    'https://github.com/a/b/issues/9'
  )
  assert.equal(
    resolveIssueUrl({ issueUrl: 'http://tracker.local/item/5' }, sheetBoard),
    'http://tracker.local/item/5'
  )

  for (const unsafe of [
    'javascript:alert(1)',
    'data:text/html,<script>alert(1)</script>',
    'vbscript:msgbox(1)',
    'file:///etc/passwd',
    'mailto:user@example.com',
    'https://example.com/\nfoo',
    '/relative/path',
  ]) {
    assert.equal(resolveIssueUrl({ issueUrl: unsafe }, sheetBoard), '')
  }

  // Unsafe issueUrl falls back to safe GitHub issue URL when issueId is valid
  assert.equal(
    resolveIssueUrl({ issueUrl: 'javascript:alert(1)', issueId: '#7' }, githubBoard),
    'https://github.com/whlshy/SAF_Kanban/issues/7'
  )
})

test('resolveIssueUrl builds canonical GitHub issue URLs and validates segments and positive integers', () => {
  assert.equal(
    resolveIssueUrl({ issueId: '#123' }, githubBoard),
    'https://github.com/whlshy/SAF_Kanban/issues/123'
  )
  assert.equal(
    resolveIssueUrl({ issueId: '123' }, githubBoard),
    'https://github.com/whlshy/SAF_Kanban/issues/123'
  )
  assert.equal(
    resolveIssueUrl({ issueId: ' #42 ' }, githubBoard),
    'https://github.com/whlshy/SAF_Kanban/issues/42'
  )

  // Rejects non-positive / non-numeric issue IDs and NEVER falls back to jiraLink on GitHub boards
  for (const badId of ['', '#0', '#-1', '#abc', '12/foo', 'SAF-12']) {
    assert.equal(resolveIssueUrl({ issueId: badId }, githubBoard), '')
  }

  // Rejects unsafe or missing owner/repo segments
  for (const badBoard of [
    { type: 'github', owner: '..', repo: 'SAF_Kanban' },
    { type: 'github', owner: 'whlshy', repo: '..' },
    { type: 'github', owner: 'a/b', repo: 'SAF_Kanban' },
    { type: 'github', owner: 'whlshy', repo: 'repo?x=1' },
    { type: 'github', owner: '', repo: 'SAF_Kanban' },
  ]) {
    assert.equal(resolveIssueUrl({ issueId: '#10' }, badBoard), '')
  }
})

test('resolveIssueUrl preserves legacy jiraLink behavior for Sheet and Local boards', () => {
  assert.equal(
    resolveIssueUrl({ issueId: 'SAF-12' }, sheetBoard),
    'https://jira.example.com/browse/SAF-12'
  )
  assert.equal(
    resolveIssueUrl({ issueId: 'SAF-12' }, { jiraLink: 'https://jira.example.com/browse/' }),
    'https://jira.example.com/browse/SAF-12'
  )
  assert.equal(
    resolveIssueUrl({ issueId: 'LOC-3' }, { type: 'local', jiraLink: 'https://linear.app/team/issue/' }),
    'https://linear.app/team/issue/LOC-3'
  )
  assert.equal(resolveIssueUrl({ issueId: 'SAF-12' }, { jiraLink: '' }), '')
  assert.equal(resolveIssueUrl({ issueId: 'SAF-12' }, { jiraLink: 'javascript:alert(1)//' }), '')
  assert.equal(resolveIssueUrl(null, sheetBoard), '')
  assert.equal(resolveIssueUrl({ issueId: 'SAF-12' }, null), '')
})
