import test from 'node:test'
import assert from 'node:assert/strict'
import { createGitHubSource } from './githubSource.js'
import { DataError } from './errors.js'

const mockResponse = (status, body, headers = {}) => ({
  status,
  ok: status >= 200 && status < 300,
  statusText: status === 200 ? 'OK' : `Status ${status}`,
  headers: new Headers(headers),
  json: async () => body,
})

const baseBoard = {
  id: 'gh-12345678',
  type: 'github',
  title: 'SAF Kanban',
  owner: 'whlshy',
  repo: 'SAF_Kanban',
  token: 'github_pat_secret_value_xyz',
}

test('githubSource exposes Contract #2 properties and never leaks raw token in key', () => {
  const rw = createGitHubSource(baseBoard, { apiBase: 'https://gh.test' })
  assert.equal(rw.type, 'github')
  assert.equal(rw.ready, true)
  assert.equal(rw.needsNetwork, true)
  assert.equal(rw.readOnly, false)
  assert.equal(rw.supportsReorder, false)
  assert.equal(rw.supportsPriority, false)
  assert.equal(rw.multiAssignee, true)
  assert.equal(rw.supportsIssueIdEdit, false)
  assert.equal(rw.serverAssignedId, true)
  assert.deepEqual(rw.hiddenLabels, ['status:in-progress', 'status:review'])
  assert.equal(rw.key.includes('github_pat_secret_value_xyz'), false)
  assert.equal(rw.key.includes('github_pat'), false)

  const ro = createGitHubSource({ ...baseBoard, token: '' }, { apiBase: 'https://gh.test' })
  assert.equal(ro.readOnly, true)
  assert.notEqual(ro.key, rw.key)

  const unready = createGitHubSource({ type: 'github', owner: '', repo: '' }, { apiBase: 'https://gh.test' })
  assert.equal(unready.ready, false)
})

test('read-only mode blocks all write methods with GITHUB_READ_ONLY (403) before calling fetch', async () => {
  let fetchCalled = 0
  const ro = createGitHubSource(
    { ...baseBoard, token: '' },
    {
      apiBase: 'https://gh.test',
      fetch: async () => {
        fetchCalled += 1
        return mockResponse(200, {})
      },
    }
  )

  const checks = [
    () => ro.saveTask({ title: 'New' }, { isNew: true }),
    () => ro.moveTask({ id: '1', column: 'Done' }),
    () => ro.deleteTask('1'),
    () => ro.restoreTask('1'),
    () => ro.saveLabels([{ name: 'bug', color: 'red' }]),
  ]

  for (const run of checks) {
    await assert.rejects(
      run,
      (err) => err instanceof DataError && err.code === 'GITHUB_READ_ONLY' && err.status === 403
    )
  }
  assert.equal(fetchCalled, 0)
})

test('loadColumns, loadTasks, loadUsers, loadLabels, loadHistory, and testConnection', async () => {
  const fakeFetch = async (url) => {
    if (url.endsWith('/repos/whlshy/SAF_Kanban')) {
      return mockResponse(200, {
        full_name: 'whlshy/SAF_Kanban',
        private: true,
        has_issues: true,
        permissions: { push: true },
      })
    }
    if (url.includes('/assignees')) {
      return mockResponse(200, [{ login: 'alice' }, { login: 'bob' }, { login: 'alice' }])
    }
    if (url.includes('/labels')) {
      return mockResponse(200, [
        { name: 'status:in-progress', color: 'fbca04' },
        { name: 'status:review', color: '0e8a16' },
        { name: 'bug', color: 'd73a4a' },
        { name: 'priority: high, urgent', color: '3b82f6' },
      ])
    }
    if (url.includes('state=open')) {
      return mockResponse(200, [
        {
          number: 1,
          title: 'Open todo',
          body: 'desc',
          state: 'open',
          assignees: [{ login: 'alice' }],
          labels: [{ name: 'bug' }],
          created_at: '2026-11-20T00:00:00Z',
          updated_at: '2026-11-26T00:00:00Z',
        },
        {
          number: 2,
          title: 'Open PR',
          state: 'open',
          pull_request: { url: 'https://gh.test/pulls/2' },
        },
        {
          number: 3,
          title: 'In progress item',
          body: null,
          state: 'open',
          assignees: [{ login: 'alice' }, { login: 'bob' }],
          labels: [{ name: 'status:in-progress' }, { name: 'priority: high, urgent' }],
          created_at: '2026-11-21T00:00:00Z',
          updated_at: '2026-11-28T00:00:00Z',
        },
      ])
    }
    if (url.includes('state=closed')) {
      return mockResponse(200, [
        {
          number: 4,
          title: 'Completed item',
          state: 'closed',
          state_reason: 'completed',
          closed_at: '2026-11-27T00:00:00Z',
          updated_at: '2026-11-27T00:00:00Z',
          created_at: '2026-11-10T00:00:00Z',
          labels: [],
          assignees: [],
        },
        {
          number: 5,
          title: 'Deleted not_planned item',
          state: 'closed',
          state_reason: 'not_planned',
          closed_at: '2026-11-28T05:00:00Z',
          updated_at: '2026-11-28T05:00:00Z',
          created_at: '2026-11-11T00:00:00Z',
          labels: [{ name: 'bug' }],
          assignees: [{ login: 'bob' }],
        },
        {
          number: 6,
          title: 'Merged PR',
          state: 'closed',
          pull_request: { url: 'https://gh.test/pulls/6' },
        },
      ])
    }
    return mockResponse(404, { message: 'Not Found' })
  }

  const source = createGitHubSource(baseBoard, { apiBase: 'https://gh.test', fetch: fakeFetch })

  assert.deepEqual(await source.loadColumns(), ['Todo', 'In Progress', 'In Review', 'Done'])
  assert.deepEqual(await source.loadUsers(), ['alice', 'bob'])
  assert.deepEqual(await source.loadLabels(), [
    { name: 'bug', color: '#d73a4a' },
    { name: 'priority: high, urgent', color: '#3b82f6' },
  ])

  const tasks = await source.loadTasks()
  // Issue #2 (PR), #5 (not_planned), #6 (PR) excluded; sorted by updated desc: #3, #4, #1
  assert.deepEqual(tasks.map((t) => [t.id, t.column]), [
    ['3', 'In Progress'],
    ['4', 'Done'],
    ['1', 'Todo'],
  ])
  assert.deepEqual(tasks[0].labels, ['priority: high, urgent'])
  assert.deepEqual(tasks[0].assignees, ['alice', 'bob'])
  assert.equal(tasks[0].priority, '')
  assert.equal(tasks[0].des, '')

  const history = await source.loadHistory()
  assert.equal(history.status, 'ready')
  // History includes BOTH not_planned (#5) and completed (#4), excludes PR (#6)
  assert.deepEqual(history.records.map((r) => [r.id, r.stateReason]), [
    ['5', 'not_planned'],
    ['4', 'completed'],
  ])

  const conn = await source.testConnection()
  assert.deepEqual(conn, {
    fullName: 'whlshy/SAF_Kanban',
    isPrivate: true,
    hasIssues: true,
    canPush: true,
  })
})

test('saveTask creates new issue (including in Done) and updates existing issue preserving status label', async () => {
  const requests = []
  const fakeFetch = async (url, init) => {
    const body = init.body ? JSON.parse(init.body) : undefined
    requests.push({ method: init.method, url, body })

    if (init.method === 'POST' && url.endsWith('/issues')) {
      return mockResponse(201, {
        number: 55,
        title: body.title,
        body: body.body,
        state: 'open',
        labels: body.labels.map((name) => ({ name })),
        assignees: body.assignees.map((login) => ({ login })),
        created_at: '2026-11-28T01:00:00Z',
        updated_at: '2026-11-28T01:00:00Z',
      })
    }
    if (init.method === 'PATCH' && url.endsWith('/issues/55')) {
      return mockResponse(200, {
        number: 55,
        title: 'Created in Done',
        body: '',
        state: 'closed',
        state_reason: 'completed',
        labels: [],
        assignees: [],
      })
    }
    if (init.method === 'GET' && url.endsWith('/issues/12')) {
      return mockResponse(200, {
        number: 12,
        title: 'Old title',
        state: 'open',
        labels: [{ name: 'status:review' }, { name: 'bug' }],
      })
    }
    if (init.method === 'PATCH' && url.endsWith('/issues/12')) {
      return mockResponse(200, {
        number: 12,
        title: body.title,
        body: body.body,
        state: 'open',
        labels: body.labels.map((name) => ({ name })),
        assignees: body.assignees.map((login) => ({ login })),
      })
    }
    return mockResponse(404, { message: 'Not Found' })
  }

  const source = createGitHubSource(baseBoard, { apiBase: 'https://gh.test', fetch: fakeFetch })

  // Create with client UUID -> treated as new -> POST with server-assigned #55
  const created = await source.saveTask({
    id: 'a1b2c3d4',
    title: 'New feature',
    des: 'Details',
    column: 'In Progress',
    labels: ['feature'],
    assignees: ['alice', 'bob'],
  })
  assert.equal(created.task.id, '55')
  assert.equal(created.task.issueId, '#55')
  assert.equal(created.task.column, 'In Progress')
  assert.deepEqual(requests[0].body.labels, ['feature', 'status:in-progress'])
  assert.deepEqual(requests[0].body.assignees, ['alice', 'bob'])

  // Create directly in Done column -> POST then PATCH closed/completed
  const createdDone = await source.saveTask({ title: 'Created in Done', column: 'Done' }, { isNew: true })
  assert.equal(createdDone.task.column, 'Done')
  assert.equal(requests[1].method, 'POST')
  assert.equal(requests[2].method, 'PATCH')
  assert.deepEqual(requests[2].body, { state: 'closed', state_reason: 'completed' })

  // Update without passing `column` -> fetches current issue to preserve `status:review`
  const updated = await source.saveTask({
    id: '12',
    title: 'Updated title',
    des: 'New body',
    labels: ['docs'],
    assignees: ['bob'],
  })
  assert.equal(updated.task.column, 'In Review')
  assert.deepEqual(updated.task.labels, ['docs'])
  assert.deepEqual(requests[4].body.labels, ['docs', 'status:review'])
  assert.deepEqual(requests[4].body.assignees, ['bob'])
})

test('moveTask, deleteTask, and restoreTask enforce state_reason, status labels, and PR/column guards', async () => {
  const patches = []
  const issues = {
    7: { number: 7, title: 'T7', state: 'open', labels: [{ name: 'bug' }] },
    8: { number: 8, title: 'T8', state: 'open', labels: [{ name: 'status:in-progress' }, { name: 'bug' }] },
    9: { number: 9, title: 'T9', state: 'closed', state_reason: 'completed', labels: [{ name: 'bug' }] },
    10: { number: 10, title: 'PR10', state: 'open', pull_request: {} },
  }

  const fakeFetch = async (url, init) => {
    const match = url.match(/\/issues\/(\d+)$/)
    const num = match ? Number(match[1]) : 0
    if (init.method === 'GET') {
      return mockResponse(200, issues[num])
    }
    if (init.method === 'PATCH') {
      const body = JSON.parse(init.body)
      patches.push({ num, body })
      issues[num] = {
        ...issues[num],
        ...(body.state ? { state: body.state } : {}),
        ...(body.state_reason ? { state_reason: body.state_reason } : {}),
        ...(body.labels ? { labels: body.labels.map((name) => ({ name })) } : {}),
      }
      return mockResponse(200, issues[num])
    }
    return mockResponse(404, {})
  }

  const source = createGitHubSource(baseBoard, { apiBase: 'https://gh.test', fetch: fakeFetch })

  // Open -> Label column
  const movedToWip = await source.moveTask({ id: '7', column: 'In Progress' })
  assert.equal(movedToWip.task.column, 'In Progress')
  assert.deepEqual(patches[0], { num: 7, body: { labels: ['bug', 'status:in-progress'] } })

  // Label -> Done
  const movedToDone = await source.moveTask({ id: '8', column: 'Done' })
  assert.equal(movedToDone.task.column, 'Done')
  assert.deepEqual(patches[1], {
    num: 8,
    body: { state: 'closed', state_reason: 'completed', labels: ['bug'] },
  })

  // Done -> Label column (reopens + adds status label)
  const reopenedViaMove = await source.moveTask({ id: '9', column: 'In Review' })
  assert.equal(reopenedViaMove.task.column, 'In Review')
  assert.deepEqual(patches[2], {
    num: 9,
    body: { labels: ['bug', 'status:review'], state: 'open', state_reason: 'reopened' },
  })

  // Delete -> closed + not_planned, strips status labels, keeps regular labels
  await source.deleteTask('7')
  assert.deepEqual(patches[3], {
    num: 7,
    body: { state: 'closed', state_reason: 'not_planned', labels: ['bug'] },
  })

  // Restore -> reopened into explicit label column
  const restored = await source.restoreTask('7', { column: 'In Review' })
  assert.equal(restored.column, 'In Review')
  assert.deepEqual(patches[4], {
    num: 7,
    body: { state: 'open', state_reason: 'reopened', labels: ['bug', 'status:review'] },
  })

  // Guards: unknown column & PR rejected
  await assert.rejects(
    () => source.moveTask({ id: '7', column: 'NoSuchCol' }),
    (err) => err instanceof DataError && err.code === 'GITHUB_UNKNOWN_COLUMN' && err.status === 400
  )
  await assert.rejects(
    () => source.moveTask({ id: '10', column: 'Done' }),
    (err) => err instanceof DataError && err.code === 'GITHUB_PR_NOT_ISSUE' && err.status === 400
  )
})

test('saveLabels enforces status-label collision guard, DELETE->PATCH->POST order, encodeURIComponent, 6-hex, and 204', async () => {
  const ops = []
  let repoLabels = [
    { name: 'status:in-progress', color: 'fbca04' },
    { name: 'old/tag #1', color: 'ef4444' },
    { name: 'remove me%', color: '6b7280' },
  ]

  const fakeFetch = async (url, init) => {
    const body = init.body ? JSON.parse(init.body) : undefined
    ops.push({ method: init.method, url, body })

    if (init.method === 'GET' && url.includes('/labels')) {
      return mockResponse(200, repoLabels)
    }
    if (init.method === 'DELETE') {
      const encodedName = url.split('/labels/')[1]
      const decoded = decodeURIComponent(encodedName)
      repoLabels = repoLabels.filter((l) => l.name !== decoded)
      return {
        status: 204,
        ok: true,
        statusText: 'No Content',
        headers: new Headers(),
        json: async () => {
          throw new Error('no json on 204')
        },
      }
    }
    if (init.method === 'PATCH') {
      const encodedName = url.split('/labels/')[1]
      const decoded = decodeURIComponent(encodedName)
      repoLabels = repoLabels.map((l) => (l.name === decoded ? { name: body.new_name, color: body.color } : l))
      return mockResponse(200, { name: body.new_name, color: body.color })
    }
    if (init.method === 'POST') {
      repoLabels = [...repoLabels, { name: body.name, color: body.color }]
      return mockResponse(201, { name: body.name, color: body.color })
    }
    return mockResponse(404, {})
  }

  const source = createGitHubSource(baseBoard, { apiBase: 'https://gh.test', fetch: fakeFetch })

  // Collision with status label rejected BEFORE any write
  await assert.rejects(
    () => source.saveLabels([{ name: 'STATUS:IN-PROGRESS', color: 'blue' }]),
    (err) => err instanceof DataError && err.code === 'GITHUB_STATUS_LABEL_COLLISION' && err.status === 422
  )
  assert.equal(ops.length, 0)

  const result = await source.saveLabels(
    [
      { name: 'renamed/tag, v2', color: '#22C55E' },
      { name: 'brand new', color: 'blue' },
    ],
    { 'old/tag #1': 'renamed/tag, v2' }
  )

  // Verify exact order: GET baseline -> DELETE -> PATCH -> POST -> GET refreshed
  assert.deepEqual(ops.map((o) => o.method), ['GET', 'DELETE', 'PATCH', 'POST', 'GET'])
  assert.ok(ops[1].url.endsWith(`/labels/${encodeURIComponent('remove me%')}`))
  assert.ok(ops[2].url.endsWith(`/labels/${encodeURIComponent('old/tag #1')}`))
  assert.deepEqual(ops[2].body, { new_name: 'renamed/tag, v2', color: '22c55e' })
  assert.deepEqual(ops[3].body, { name: 'brand new', color: '3b82f6' })

  // Hidden status label was NEVER deleted and stays filtered from returned LabelDefs
  assert.ok(repoLabels.some((l) => l.name === 'status:in-progress'))
  assert.deepEqual(result, [
    { name: 'renamed/tag, v2', color: '#22c55e' },
    { name: 'brand new', color: '#3b82f6' },
  ])
})
