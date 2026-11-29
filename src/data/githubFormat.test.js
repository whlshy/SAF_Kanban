import test from 'node:test'
import assert from 'node:assert/strict'
import {
  DEFAULT_CLOSED_LIMIT,
  DEFAULT_GITHUB_COLUMNS,
  DEFAULT_SORT_BY,
  MAX_CLOSED_LIMIT,
  MIN_CLOSED_LIMIT,
  VALID_SORT_BY,
  clampClosedLimit,
  classifyIssueColumn,
  closedIssuesToHistory,
  composeIssueLabels,
  extractIssueLabelNames,
  findColumnByKind,
  findColumnByName,
  getStatusLabels,
  githubLabelsToDefs,
  isDoneClosedIssue,
  isPullRequest,
  isStatusLabel,
  issueToTask,
  labelColorToGithubHex,
  normalizeGithubBoard,
  normalizeGithubColumns,
  normalizeGithubLabelInput,
  normalizeGithubRepoInput,
  normalizeSortBy,
  parseGithubRepo,
  resolveColumnStatusLabel,
  sortGithubTasks,
  stripStatusLabels,
} from './githubFormat.js'
import { LABEL_PALETTE, hashLabelColor } from '../lib/labels.js'

test('parseGithubRepo accepts owner/repo, HTTPS/HTTP, SSH, and sub-paths; rejects invalid inputs', () => {
  assert.deepEqual(parseGithubRepo('whlshy/SAF_Kanban'), { owner: 'whlshy', repo: 'SAF_Kanban' })
  assert.deepEqual(parseGithubRepo('  whlshy/SAF_Kanban/  '), { owner: 'whlshy', repo: 'SAF_Kanban' })
  assert.deepEqual(parseGithubRepo('whlshy/SAF_Kanban.git'), { owner: 'whlshy', repo: 'SAF_Kanban' })
  assert.deepEqual(parseGithubRepo('https://github.com/whlshy/SAF_Kanban'), { owner: 'whlshy', repo: 'SAF_Kanban' })
  assert.deepEqual(parseGithubRepo('https://www.github.com/whlshy/SAF_Kanban.git'), { owner: 'whlshy', repo: 'SAF_Kanban' })
  assert.deepEqual(parseGithubRepo('http://github.com/whlshy/SAF_Kanban/issues/123?foo=bar#top'), { owner: 'whlshy', repo: 'SAF_Kanban' })
  assert.deepEqual(parseGithubRepo('github.com/org.name/repo-1.2/pulls'), { owner: 'org.name', repo: 'repo-1.2' })
  assert.deepEqual(parseGithubRepo('git@github.com:whlshy/SAF_Kanban.git'), { owner: 'whlshy', repo: 'SAF_Kanban' })
  assert.deepEqual(parseGithubRepo('ssh://git@github.com/whlshy/SAF_Kanban.git'), { owner: 'whlshy', repo: 'SAF_Kanban' })
  assert.deepEqual(parseGithubRepo('whlshy/.github'), { owner: 'whlshy', repo: '.github' })

  assert.equal(parseGithubRepo(''), null)
  assert.equal(parseGithubRepo('   '), null)
  assert.equal(parseGithubRepo('whlshy'), null)
  assert.equal(parseGithubRepo('https://gitlab.com/whlshy/SAF_Kanban'), null)
  assert.equal(parseGithubRepo('git@gitlab.com:whlshy/SAF_Kanban.git'), null)
  assert.equal(parseGithubRepo('ftp://github.com/whlshy/SAF_Kanban'), null)
  assert.equal(parseGithubRepo('../SAF_Kanban'), null)
  assert.equal(parseGithubRepo('whlshy/..'), null)
  assert.equal(parseGithubRepo('whlshy/.'), null)
  assert.equal(parseGithubRepo('whlshy/repo?x=1'), null)
  assert.equal(parseGithubRepo('whlshy/repo#frag'), null)
  assert.equal(parseGithubRepo('whlshy/repo/extra'), null)
})

test('normalizeGithubRepoInput rewrites pasted URLs while keeping partial typing intact', () => {
  assert.equal(normalizeGithubRepoInput('https://github.com/whlshy/SAF_Kanban/issues/42'), 'whlshy/SAF_Kanban')
  assert.equal(normalizeGithubRepoInput('git@github.com:whlshy/SAF_Kanban.git'), 'whlshy/SAF_Kanban')
  assert.equal(normalizeGithubRepoInput('ssh://git@github.com/whlshy/SAF_Kanban.git'), 'whlshy/SAF_Kanban')
  assert.equal(normalizeGithubRepoInput('github.com/whlshy/SAF_Kanban'), 'whlshy/SAF_Kanban')
  // Live typing must NOT strip `.git` mid-word or break partial owner/repo
  assert.equal(normalizeGithubRepoInput('  whlshy/  '), 'whlshy/')
  assert.equal(normalizeGithubRepoInput('foo/bar.git'), 'foo/bar.git')
  assert.equal(normalizeGithubRepoInput('SAF_Kanban'), 'SAF_Kanban')
})

test('clampClosedLimit, normalizeSortBy, and normalizeGithubColumns enforce canonical bounds and defaults', () => {
  assert.equal(DEFAULT_CLOSED_LIMIT, 50)
  assert.equal(MIN_CLOSED_LIMIT, 1)
  assert.equal(MAX_CLOSED_LIMIT, 200)
  assert.equal(clampClosedLimit(undefined), 50)
  assert.equal(clampClosedLimit(''), 50)
  assert.equal(clampClosedLimit(NaN), 50)
  assert.equal(clampClosedLimit(0), 1)
  assert.equal(clampClosedLimit(-10), 1)
  assert.equal(clampClosedLimit(201), 200)
  assert.equal(clampClosedLimit('75.9'), 75)

  assert.equal(DEFAULT_SORT_BY, 'updated')
  assert.deepEqual([...VALID_SORT_BY], ['updated', 'created', 'number'])
  assert.equal(normalizeSortBy('CREATED'), 'created')
  assert.equal(normalizeSortBy('number'), 'number')
  assert.equal(normalizeSortBy('priority'), 'updated')
  assert.equal(normalizeSortBy(null), 'updated')

  assert.deepEqual(normalizeGithubColumns([]), DEFAULT_GITHUB_COLUMNS)
  assert.deepEqual(normalizeGithubColumns(null), DEFAULT_GITHUB_COLUMNS)

  const custom = normalizeGithubColumns([
    { name: ' Backlog ', kind: 'open', label: 'ignored' },
    { name: 'Second Open', kind: 'open', label: '' },
    { name: 'Working', kind: 'label', label: ' status:wip ' },
    { name: 'Dup Label', kind: 'label', label: 'STATUS:WIP' },
    { name: 'Empty Label', kind: 'label', label: '  ' },
    { name: 'working', kind: 'label', label: 'status:other' },
    { name: 'Invalid', kind: 'bogus', label: 'x' },
    { name: 'Shipped', kind: 'closed', label: 'ignored' },
    { name: 'Second Closed', kind: 'closed', label: '' },
  ])
  assert.deepEqual(custom, [
    { name: 'Backlog', kind: 'open', label: '' },
    { name: 'Working', kind: 'label', label: 'status:wip' },
    { name: 'Shipped', kind: 'closed', label: '' },
  ])
})

test('normalizeGithubBoard strips untrusted keys (apiBase/fetch) and lets combined repo override stale owner', () => {
  const board = normalizeGithubBoard({
    id: 'gh-a1b2c3d4',
    title: '  SAF Kanban  ',
    owner: 'old-owner',
    repo: 'https://github.com/whlshy/SAF_Kanban.git',
    token: '  github_pat_abc  ',
    closedLimit: 500,
    sortBy: 'number',
    apiBase: 'https://evil.example.com',
    fetch: () => {},
    extraField: 'should-drop',
  })

  assert.deepEqual(Object.keys(board).sort(), [
    'closedLimit',
    'columns',
    'id',
    'owner',
    'repo',
    'sortBy',
    'title',
    'token',
    'type',
  ])
  assert.equal(board.type, 'github')
  assert.equal(board.owner, 'whlshy')
  assert.equal(board.repo, 'SAF_Kanban')
  assert.equal(board.title, 'SAF Kanban')
  assert.equal(board.token, 'github_pat_abc')
  assert.equal(board.closedLimit, 200)
  assert.equal(board.sortBy, 'number')
  assert.equal('apiBase' in board, false)
  assert.equal('fetch' in board, false)

  // Updating repo with `newOwner/newRepo` overrides stale `owner`
  const merged = normalizeGithubBoard({ ...board, repo: 'alice/next-app', token: '' })
  assert.equal(merged.owner, 'alice')
  assert.equal(merged.repo, 'next-app')
  assert.equal(merged.token, '')
})

test('PR filtering, column classification, and Done vs not_planned semantics', () => {
  assert.equal(isPullRequest({ number: 1, pull_request: { url: 'https://...' } }), true)
  assert.equal(isPullRequest({ number: 2 }), false)

  assert.equal(isDoneClosedIssue({ state: 'closed', state_reason: 'completed' }), true)
  assert.equal(isDoneClosedIssue({ state: 'closed', state_reason: null }), true)
  assert.equal(isDoneClosedIssue({ state: 'closed', state_reason: 'not_planned' }), false)
  assert.equal(isDoneClosedIssue({ state: 'open' }), false)

  const cols = DEFAULT_GITHUB_COLUMNS
  assert.equal(classifyIssueColumn({ state: 'open', labels: [] }, cols), 'Todo')
  assert.equal(
    classifyIssueColumn({ state: 'open', labels: [{ name: 'STATUS:IN-PROGRESS' }] }, cols),
    'In Progress'
  )
  // Multiple status labels pick first matching column in board.columns order
  assert.equal(
    classifyIssueColumn(
      { state: 'open', labels: [{ name: 'status:review' }, { name: 'status:in-progress' }] },
      cols
    ),
    'In Progress'
  )
  assert.equal(classifyIssueColumn({ state: 'closed', state_reason: 'completed' }, cols), 'Done')
  assert.equal(classifyIssueColumn({ state: 'closed', state_reason: null }, cols), 'Done')
  assert.equal(classifyIssueColumn({ state: 'closed', state_reason: 'not_planned' }, cols), '')

  assert.equal(findColumnByKind(cols, 'open')?.name, 'Todo')
  assert.equal(findColumnByKind(cols, 'closed')?.name, 'Done')
  assert.equal(findColumnByName(cols, 'in review')?.name, 'In Review')
})

test('status label hiding, casing preservation, and comma-containing GitHub labels', () => {
  const cols = DEFAULT_GITHUB_COLUMNS
  assert.deepEqual(getStatusLabels(cols), ['status:in-progress', 'status:review'])
  assert.equal(isStatusLabel('STATUS:REVIEW', cols), true)
  assert.equal(isStatusLabel('bug', cols), false)

  const issue = {
    labels: [
      { name: 'priority: high, urgent' },
      { name: 'STATUS:IN-PROGRESS' },
      { name: 'bug' },
      { name: 'BUG' },
    ],
  }
  assert.deepEqual(extractIssueLabelNames(issue), ['priority: high, urgent', 'STATUS:IN-PROGRESS', 'bug'])
  assert.deepEqual(normalizeGithubLabelInput(['a, b', 'c']), ['a, b', 'c'])
  assert.deepEqual(normalizeGithubLabelInput('a, b'), ['a', 'b'])
  assert.deepEqual(stripStatusLabels(['priority: high, urgent', 'STATUS:IN-PROGRESS', 'bug'], cols), [
    'priority: high, urgent',
    'bug',
  ])

  const repoLabels = [{ name: 'Status:Review', color: '0e8a16' }]
  assert.equal(resolveColumnStatusLabel('In Review', cols, repoLabels), 'Status:Review')
  assert.equal(resolveColumnStatusLabel('Todo', cols, repoLabels), '')

  assert.deepEqual(
    composeIssueLabels(['priority: high, urgent', 'status:in-progress', 'bug'], 'In Review', cols, repoLabels),
    ['priority: high, urgent', 'bug', 'Status:Review']
  )
  assert.deepEqual(
    composeIssueLabels(['priority: high, urgent', 'status:review'], 'Todo', cols, repoLabels),
    ['priority: high, urgent']
  )
})

test('issueToTask, closedIssuesToHistory, sortGithubTasks, and label conversions', () => {
  const cols = DEFAULT_GITHUB_COLUMNS
  const task = issueToTask(
    {
      number: 42,
      title: 'Implement GitHub board',
      body: null,
      state: 'open',
      html_url: 'https://github.com/whlshy/SAF_Kanban/issues/42',
      assignees: [{ login: 'alice' }, { login: 'bob' }],
      labels: [{ name: 'status:in-progress' }, { name: 'priority: high, urgent' }, { name: 'feature' }],
      created_at: '2026-11-20T08:00:00Z',
      updated_at: '2026-11-28T10:30:00Z',
    },
    cols,
    { owner: 'whlshy', repo: 'SAF_Kanban' }
  )

  assert.deepEqual(task, {
    id: '42',
    title: 'Implement GitHub board',
    issueId: '#42',
    issueUrl: 'https://github.com/whlshy/SAF_Kanban/issues/42',
    des: '',
    column: 'In Progress',
    priority: '',
    assignees: ['alice', 'bob'],
    assignee: 'alice, bob',
    labels: ['priority: high, urgent', 'feature'],
    createdAt: '2026-11-20T08:00:00Z',
    movedAt: '2026-11-28T10:30:00Z',
  })

  const history = closedIssuesToHistory(
    [
      {
        number: 10,
        title: 'Closed completed',
        body: 'Done',
        state: 'closed',
        state_reason: 'completed',
        closed_at: '2026-11-25T12:00:00Z',
        updated_at: '2026-11-25T12:00:00Z',
        created_at: '2026-11-01T00:00:00Z',
        assignees: [{ login: 'alice' }],
        labels: [{ name: 'status:review' }, { name: 'bug' }],
      },
      {
        number: 11,
        title: 'Ignored PR',
        state: 'closed',
        pull_request: { url: 'https://api.github.com/repos/whlshy/SAF_Kanban/pulls/11' },
        closed_at: '2026-11-28T12:00:00Z',
      },
      {
        number: 12,
        title: 'Deleted as not_planned',
        body: null,
        state: 'closed',
        state_reason: 'not_planned',
        closed_at: '2026-11-27T12:00:00Z',
        updated_at: '2026-11-27T12:00:00Z',
        created_at: '2026-11-05T00:00:00Z',
        assignees: [{ login: 'alice' }, { login: 'bob' }],
        labels: [{ name: 'wontfix, duplicate' }],
      },
    ],
    cols,
    { owner: 'whlshy', repo: 'SAF_Kanban' }
  )

  assert.deepEqual(history.map((r) => [r.row, r.id, r.stateReason]), [
    [2, '12', 'not_planned'],
    [1, '10', 'completed'],
  ])
  assert.deepEqual(history[0].assignees, ['alice', 'bob'])
  assert.equal(history[0].issueId, '#12')
  assert.equal(history[0].issueUrl, 'https://github.com/whlshy/SAF_Kanban/issues/12')
  assert.deepEqual(history[0].labels, ['wontfix, duplicate'])
  assert.deepEqual(history[1].labels, ['bug'])
  assert.ok(history[0].deletedAt.length > 0)

  const unsorted = [
    { id: '5', createdAt: '2026-11-01T00:00:00Z', movedAt: '2026-11-28T00:00:00Z' },
    { id: '20', createdAt: '2026-11-10T00:00:00Z', movedAt: '2026-11-20T00:00:00Z' },
    { id: '10', createdAt: '2026-11-10T00:00:00Z', movedAt: '2026-11-28T00:00:00Z' },
  ]
  assert.deepEqual(sortGithubTasks(unsorted, 'updated').map((t) => t.id), ['10', '5', '20'])
  assert.deepEqual(sortGithubTasks(unsorted, 'created').map((t) => t.id), ['20', '10', '5'])
  assert.deepEqual(sortGithubTasks(unsorted, 'number').map((t) => t.id), ['20', '10', '5'])
  // Non-mutating
  assert.deepEqual(unsorted.map((t) => t.id), ['5', '20', '10'])

  assert.deepEqual(
    githubLabelsToDefs(
      [
        { name: 'status:in-progress', color: 'fbca04' },
        { name: 'bug', color: 'D73A4A' },
        { name: 'priority: high, urgent', color: '#3B82F6' },
        { name: 'plain', color: 'invalid' },
      ],
      cols
    ),
    [
      { name: 'bug', color: '#d73a4a' },
      { name: 'priority: high, urgent', color: '#3b82f6' },
      { name: 'plain' },
    ]
  )

  assert.equal(labelColorToGithubHex('#3B82F6'), '3b82f6')
  assert.equal(labelColorToGithubHex('red'), LABEL_PALETTE.red.dot.slice(1))
  assert.equal(labelColorToGithubHex('', 'bug'), LABEL_PALETTE[hashLabelColor('bug')].dot.slice(1))
})
