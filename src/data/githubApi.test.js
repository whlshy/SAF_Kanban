import test from 'node:test'
import assert from 'node:assert/strict'
import {
  GITHUB_ACCEPT,
  GITHUB_API_VERSION,
  createGitHubApi,
  parseNextLink,
} from './githubApi.js'
import { DataError } from './errors.js'

const mockResponse = (status, body, headers = {}) => ({
  status,
  ok: status >= 200 && status < 300,
  statusText: status === 200 ? 'OK' : `Status ${status}`,
  headers: new Headers(headers),
  json: async () => body,
})

test('parseNextLink extracts cursor rel="next" URL and ignores other rels', () => {
  const link = '<https://api.github.com/repositories/99/issues?after=cursor_abc&per_page=100>; rel="next", <https://api.github.com/repositories/99/issues?page=5>; rel="last"'
  assert.equal(parseNextLink(link), 'https://api.github.com/repositories/99/issues?after=cursor_abc&per_page=100')
  assert.equal(parseNextLink('<https://api.github.com/repositories/99/issues?page=1>; rel="prev"'), null)
  assert.equal(parseNextLink(null), null)
})

test('createGitHubApi sends required headers and omits Authorization when token is blank', async () => {
  const seen = []
  const fakeFetch = async (url, init) => {
    seen.push({ url, init })
    return mockResponse(200, { ok: true })
  }

  const publicApi = createGitHubApi({ token: '', apiBase: 'https://gh.test', fetch: fakeFetch })
  await publicApi.request('GET', '/repos/a/b')
  assert.equal(seen[0].url, 'https://gh.test/repos/a/b')
  assert.equal(seen[0].init.headers.Accept, GITHUB_ACCEPT)
  assert.equal(seen[0].init.headers['X-GitHub-Api-Version'], GITHUB_API_VERSION)
  assert.equal('Authorization' in seen[0].init.headers, false)
  assert.equal('Content-Type' in seen[0].init.headers, false)

  const authApi = createGitHubApi({ token: 'ghp_secret_123', apiBase: 'https://gh.test', fetch: fakeFetch })
  await authApi.request('POST', '/repos/a/b/issues', { body: { title: 'Hi' } })
  assert.equal(seen[1].init.headers.Authorization, 'Bearer ghp_secret_123')
  assert.equal(seen[1].init.headers['Content-Type'], 'application/json')
  assert.equal(seen[1].init.body, JSON.stringify({ title: 'Hi' }))
})

test('ETag / If-None-Match 304 caching and targeted invalidation across cursor URLs', async () => {
  const calls = []
  const fakeFetch = async (url, init) => {
    calls.push({ url, ifNoneMatch: init.headers['If-None-Match'] })
    if (url.includes('/labels')) {
      if (init.headers['If-None-Match'] === '"etag-labels"') {
        return mockResponse(304, null)
      }
      return mockResponse(200, [{ name: 'bug', color: 'd73a4a' }], { etag: '"etag-labels"' })
    }
    if (url.includes('/repositories/7/issues?after=c2')) {
      if (init.headers['If-None-Match'] === '"etag-p2"') {
        return mockResponse(304, null)
      }
      return mockResponse(200, [{ number: 2 }], { etag: '"etag-p2"' })
    }
    if (init.headers['If-None-Match'] === '"etag-p1"') {
      return mockResponse(304, null)
    }
    return mockResponse(200, [{ number: 1 }], {
      etag: '"etag-p1"',
      link: '<https://gh.test/repositories/7/issues?after=c2>; rel="next"',
    })
  }

  const api = createGitHubApi({ apiBase: 'https://gh.test', fetch: fakeFetch })

  // First paginated load caches both /repos/.../issues and cursor /repositories/7/issues
  const first = await api.paginate('/repos/whlshy/SAF_Kanban/issues?state=open')
  assert.deepEqual(first.map((i) => i.number), [1, 2])
  await api.request('GET', '/repos/whlshy/SAF_Kanban/labels')
  assert.equal(api.cacheSize(), 3)

  // Second paginated load sends If-None-Match and receives cached data & cached nextUrl on 304
  const second = await api.paginate('/repos/whlshy/SAF_Kanban/issues?state=open')
  assert.deepEqual(second.map((i) => i.number), [1, 2])
  assert.equal(calls[3].ifNoneMatch, '"etag-p1"')
  assert.equal(calls[4].ifNoneMatch, '"etag-p2"')

  // Targeted invalidate("/issues") clears BOTH /repos/.../issues and /repositories/7/issues, keeping /labels
  api.invalidate('/issues')
  assert.equal(api.cacheSize(), 1)
  const labels304 = await api.request('GET', '/repos/whlshy/SAF_Kanban/labels')
  assert.equal(labels304.status, 304)
  assert.equal(labels304.fromCache, true)
  assert.deepEqual(labels304.data, [{ name: 'bug', color: 'd73a4a' }])
})

test('paginate stops immediately when limit matching non-PR items are collected across PR-heavy pages', async () => {
  let fetchCount = 0
  const pages = [
    [
      { number: 100, pull_request: {} },
      { number: 99 },
      { number: 98, pull_request: {} },
    ],
    [
      { number: 97 },
      { number: 96 },
      { number: 95 },
    ],
    [
      { number: 94 },
    ],
  ]

  const fakeFetch = async () => {
    const idx = fetchCount++
    const nextLink = idx < pages.length - 1
      ? `<https://gh.test/repositories/1/issues?after=page${idx + 2}>; rel="next"`
      : ''
    return mockResponse(200, pages[idx], nextLink ? { link: nextLink } : {})
  }

  const api = createGitHubApi({ apiBase: 'https://gh.test', fetch: fakeFetch })
  const collected = await api.paginate('/repos/a/b/issues?state=closed', {
    filterItem: (i) => !i.pull_request,
    limit: 3,
  })

  assert.deepEqual(collected.map((i) => i.number), [99, 97, 96])
  assert.equal(fetchCount, 2, 'must not fetch page 3 once limit is satisfied on page 2')
})

test('same-origin guard blocks cross-origin Link next URLs to prevent PAT leakage', async () => {
  const seenUrls = []
  const fakeFetch = async (url) => {
    seenUrls.push(url)
    return mockResponse(200, [{ number: 1 }], {
      link: '<https://evil.example.com/steal>; rel="next"',
    })
  }

  const api = createGitHubApi({ token: 'ghp_super_secret', apiBase: 'https://gh.test', fetch: fakeFetch })
  await assert.rejects(
    () => api.paginate('/repos/a/b/issues'),
    (err) => err instanceof DataError && err.code === 'GITHUB_NETWORK' && !err.userMessage.includes('ghp_super_secret')
  )
  assert.deepEqual(seenUrls, ['https://gh.test/repos/a/b/issues'])
})

test('204 No Content returns null without JSON parse error', async () => {
  const fakeFetch = async () => ({
    status: 204,
    ok: true,
    statusText: 'No Content',
    headers: new Headers(),
    json: async () => {
      throw new Error('should not parse JSON on 204')
    },
  })
  const api = createGitHubApi({ token: 'ghp_abc', apiBase: 'https://gh.test', fetch: fakeFetch })
  const res = await api.request('DELETE', '/repos/a/b/labels/bug')
  assert.equal(res.status, 204)
  assert.equal(res.data, null)
})

test('HTTP and network errors map to structured DataError with .status/.code and zero token leakage', async () => {
  const secretToken = 'github_pat_NEVER_LEAK_THIS_999'

  const cases = [
    { status: 401, body: { message: 'Bad credentials' }, headers: {}, code: 'GITHUB_UNAUTHORIZED' },
    {
      status: 403,
      body: { message: 'API rate limit exceeded' },
      headers: { 'x-ratelimit-remaining': '0', 'x-ratelimit-reset': '1800000000' },
      code: 'GITHUB_RATE_LIMIT',
    },
    { status: 429, body: { message: 'Too many requests' }, headers: { 'retry-after': '60' }, code: 'GITHUB_RATE_LIMIT' },
    { status: 403, body: { message: 'Resource not accessible by personal access token' }, headers: {}, code: 'GITHUB_FORBIDDEN' },
    { status: 404, body: { message: 'Not Found' }, headers: {}, code: 'GITHUB_NOT_FOUND' },
    { status: 410, body: { message: 'Issues are disabled for this repo' }, headers: {}, code: 'GITHUB_ISSUES_DISABLED' },
    {
      status: 422,
      body: { message: 'Validation Failed', errors: [{ resource: 'Label', field: 'name', code: 'already_exists' }] },
      headers: {},
      code: 'GITHUB_VALIDATION',
    },
  ]

  for (const tc of cases) {
    const api = createGitHubApi({
      token: secretToken,
      apiBase: 'https://gh.test',
      fetch: async () => mockResponse(tc.status, tc.body, tc.headers),
    })
    await assert.rejects(
      () => api.request('GET', '/repos/a/b'),
      (err) => {
        assert.ok(err instanceof DataError)
        assert.equal(err.status, tc.status)
        assert.equal(err.code, tc.code)
        assert.equal(err.userMessage.includes(secretToken), false)
        if (tc.code === 'GITHUB_VALIDATION') {
          assert.match(err.userMessage, /already_exists/)
        }
        return true
      }
    )
  }

  // Network error omits .status so React Query retry policy can retry transient drops
  const netApi = createGitHubApi({
    token: secretToken,
    apiBase: 'https://gh.test',
    fetch: async () => {
      throw new TypeError('Failed to fetch')
    },
  })
  await assert.rejects(
    () => netApi.request('GET', '/repos/a/b'),
    (err) => {
      assert.ok(err instanceof DataError)
      assert.equal(err.status, undefined)
      assert.equal(err.code, 'GITHUB_NETWORK')
      assert.equal(err.userMessage.includes(secretToken), false)
      return true
    }
  )

  // Custom translate bridge overrides fallback cleanly
  const localizedApi = createGitHubApi({
    apiBase: 'https://gh.test',
    fetch: async () => mockResponse(401, { message: 'Bad credentials' }),
    translate: (key) => (key === 'githubError.GITHUB_UNAUTHORIZED' ? 'Token 無效' : key),
  })
  await assert.rejects(
    () => localizedApi.request('GET', '/repos/a/b'),
    (err) => err instanceof DataError && err.userMessage === 'Token 無效'
  )
})
