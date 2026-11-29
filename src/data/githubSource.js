import { createGitHubApi, makeGitHubError } from './githubApi.js'
import {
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
  resolveColumnStatusLabel,
  sortGithubTasks,
  stripStatusLabels,
} from './githubFormat.js'
import { withOfflineCopy } from './offlineCopy.js'

// Data source adapter for GitHub Issues boards (`type: "github"`).
// Uses strictly relative `.js` imports so `node --test` runs natively in Node.

// Where a repository's offline copies are kept (see offlineCopy.js): their
// keys are "github|" + the source key, which starts with "owner/repo|".
export const offlineCopyPrefix = (owner, repo) =>
  `github|${String(owner || "").toLowerCase()}/${String(repo || "").toLowerCase()}|`

function tokenFingerprint(token) {
  if (!token) return "ro"
  // Non-reversible 32-bit FNV-1a digest: changes cache key on PAT swap
  // without ever embedding the raw token or any prefix in `source.key`.
  let hash = 2166136261
  for (let i = 0; i < token.length; i++) {
    hash ^= token.charCodeAt(i)
    hash = Math.imul(hash, 16777619)
  }
  return `auth:${(hash >>> 0).toString(16).padStart(8, "0")}`
}

function normalizeAssigneesInput(task) {
  if (Array.isArray(task?.assignees)) {
    const seen = new Set()
    const out = []
    for (const item of task.assignees) {
      const login = String(typeof item === "string" ? item : item?.login ?? "").trim()
      if (!login || seen.has(login)) continue
      seen.add(login)
      out.push(login)
    }
    return out
  }
  if (task?.assignee !== undefined) {
    const raw = String(task.assignee ?? "")
    const seen = new Set()
    const out = []
    for (const part of raw.split(",")) {
      const login = part.trim()
      if (!login || seen.has(login)) continue
      seen.add(login)
      out.push(login)
    }
    return out
  }
  return undefined
}

function parseIssueNumber(id) {
  return Number(String(id ?? "").trim().replace(/^#/, ""))
}

export const createGitHubSource = (board = {}, options = {}) => {
  const config = normalizeGithubBoard(board)
  const { owner, repo, token, columns, closedLimit, sortBy } = config
  const ready = Boolean(owner && repo)
  const readOnly = !token
  const translate = options.translate

  const api = createGitHubApi({
    token,
    apiBase: options.apiBase,
    fetch: options.fetch,
    fetchImpl: options.fetchImpl,
    translate,
  })

  const repoPath = `/repos/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}`
  const issuesPath = `${repoPath}/issues`
  const labelsPath = `${repoPath}/labels`
  const assigneesPath = `${repoPath}/assignees`

  const hiddenLabels = getStatusLabels(columns).map((label) => label.toLowerCase())
  const columnsSpec = columns.map((col) => `${col.name}:${col.kind}:${col.label}`).join(",")
  const key = `${owner.toLowerCase()}/${repo.toLowerCase()}|${tokenFingerprint(token)}|${closedLimit}|${sortBy}|${columnsSpec}`

  let lastRepoLabels = []

  const fetchAllRepoLabels = async () => {
    const list = await api.paginate(`${labelsPath}?per_page=100`, { maxPages: 10 })
    lastRepoLabels = list
    return list
  }

  const hasUnknownLabel = (labelNames = []) => {
    if (!labelNames.length) return false
    const known = new Set(
      lastRepoLabels.map((item) => String(typeof item === "string" ? item : item?.name ?? "").trim().toLowerCase())
    )
    return labelNames.some((name) => !known.has(name.toLowerCase()))
  }

  const requireWritable = () => {
    if (!ready) {
      throw makeGitHubError("GITHUB_NOT_FOUND", { status: 404, translate })
    }
    if (readOnly) {
      throw makeGitHubError("GITHUB_READ_ONLY", { status: 403, translate })
    }
    if (globalThis.navigator?.onLine === false) {
      throw makeGitHubError("GITHUB_OFFLINE", { translate })
    }
  }

  const loadColumns = () => Promise.resolve(columns.map((col) => col.name))

  const loadTasks = async () => {
    if (!ready) return []
    const hasClosedColumn = Boolean(findColumnByKind(columns, "closed"))
    const [openIssues, closedIssues] = await Promise.all([
      api.paginate(`${issuesPath}?state=open&per_page=100`, {
        maxPages: 20,
        filterItem: (item) => !isPullRequest(item),
      }),
      hasClosedColumn
        ? api.paginate(`${issuesPath}?state=closed&sort=updated&direction=desc&per_page=100`, {
            maxPages: 10,
            filterItem: (item) => !isPullRequest(item) && isDoneClosedIssue(item),
            limit: closedLimit,
          })
        : Promise.resolve([]),
    ])

    const byId = new Map()
    for (const issue of [...openIssues, ...closedIssues]) {
      const id = String(issue?.number ?? "")
      if (!id) continue
      const existing = byId.get(id)
      if (!existing || Date.parse(issue.updated_at || "") >= Date.parse(existing.updated_at || "")) {
        byId.set(id, issue)
      }
    }

    const tasks = [...byId.values()]
      .map((issue) => issueToTask(issue, columns, { owner, repo }))
      .filter((task) => Boolean(task.column))

    return sortGithubTasks(tasks, sortBy)
  }

  const loadUsers = async () => {
    if (!ready) return []
    const list = await api.paginate(`${assigneesPath}?per_page=100`, { maxPages: 10 })
    const seen = new Set()
    const users = []
    for (const item of list) {
      const login = String(item?.login ?? "").trim()
      if (!login || seen.has(login)) continue
      seen.add(login)
      users.push(login)
    }
    return users
  }

  const loadLabels = async () => {
    if (!ready) return []
    const repoLabels = await fetchAllRepoLabels()
    return githubLabelsToDefs(repoLabels, columns)
  }

  const loadHistory = async () => {
    if (!ready) return { status: "ready", records: [] }
    const closed = await api.paginate(`${issuesPath}?state=closed&sort=updated&direction=desc&per_page=100`, {
      maxPages: 10,
      filterItem: (item) => !isPullRequest(item),
      limit: closedLimit,
    })
    return {
      status: "ready",
      records: closedIssuesToHistory(closed, columns, { owner, repo }),
    }
  }

  const saveTask = async (task = {}, opts = {}) => {
    requireWritable()
    const isNew = Boolean(opts?.isNew)
      || Boolean(task?.isNew)
      || !/^\d+$/.test(String(task?.id ?? ""))
    const assignees = normalizeAssigneesInput(task)

    if (isNew) {
      const targetColName = task.column || findColumnByKind(columns, "open")?.name || columns[0]?.name || ""
      const targetCol = findColumnByName(columns, targetColName)
      const labels = composeIssueLabels(task.labels || [], targetCol?.name || targetColName, columns, lastRepoLabels)

      const { data: created } = await api.request("POST", issuesPath, {
        body: {
          title: String(task.title ?? "").trim(),
          body: String(task.des ?? ""),
          labels,
          assignees: assignees || [],
        },
      })

      let finalIssue = created
      if (targetCol?.kind === "closed" && created?.number !== undefined) {
        const { data: closed } = await api.request("PATCH", `${issuesPath}/${created.number}`, {
          body: { state: "closed", state_reason: "completed" },
        })
        finalIssue = closed || created
      }

      api.invalidate("/issues")
      if (hasUnknownLabel(labels)) api.invalidate("/labels")
      return { task: issueToTask(finalIssue, columns, { owner, repo }) }
    }

    const issueNum = parseIssueNumber(task.id)
    let colName = task.column || ""
    if (!colName && task.labels !== undefined) {
      const { data: current } = await api.request("GET", `${issuesPath}/${issueNum}`, { skipCache: true })
      if (isPullRequest(current)) {
        throw makeGitHubError("GITHUB_PR_NOT_ISSUE", { status: 400, params: { number: issueNum }, translate })
      }
      colName = classifyIssueColumn(current, columns)
    }

    const body = {}
    if (task.title !== undefined) body.title = String(task.title ?? "").trim()
    if (task.des !== undefined) body.body = String(task.des ?? "")
    if (task.labels !== undefined) {
      body.labels = composeIssueLabels(task.labels, colName, columns, lastRepoLabels)
    }
    if (assignees !== undefined) body.assignees = assignees

    const { data: updated } = await api.request("PATCH", `${issuesPath}/${issueNum}`, { body })
    api.invalidate("/issues")
    if (body.labels && hasUnknownLabel(body.labels)) api.invalidate("/labels")
    return { task: issueToTask(updated, columns, { owner, repo }) }
  }

  const moveTask = async ({ id, column }) => {
    requireWritable()
    const targetCol = findColumnByName(columns, column)
    if (!targetCol) {
      throw makeGitHubError("GITHUB_UNKNOWN_COLUMN", { status: 400, params: { column: String(column ?? "") }, translate })
    }

    const issueNum = parseIssueNumber(id)
    const { data: current } = await api.request("GET", `${issuesPath}/${issueNum}`, { skipCache: true })
    if (isPullRequest(current)) {
      throw makeGitHubError("GITHUB_PR_NOT_ISSUE", { status: 400, params: { number: issueNum }, translate })
    }

    const nonStatusLabels = stripStatusLabels(extractIssueLabelNames(current), columns)
    let payload
    let addedStatusLabel = ""

    if (targetCol.kind === "closed") {
      payload = {
        state: "closed",
        state_reason: "completed",
        labels: nonStatusLabels,
      }
    } else {
      const nextLabels = composeIssueLabels(nonStatusLabels, targetCol.name, columns, lastRepoLabels)
      addedStatusLabel = resolveColumnStatusLabel(targetCol.name, columns, lastRepoLabels)
      payload = {
        labels: nextLabels,
        ...(current.state === "closed" ? { state: "open", state_reason: "reopened" } : {}),
      }
    }

    const { data: updated } = await api.request("PATCH", `${issuesPath}/${issueNum}`, { body: payload })
    api.invalidate("/issues")
    if (addedStatusLabel && hasUnknownLabel([addedStatusLabel])) {
      api.invalidate("/labels")
    }
    return { task: issueToTask(updated, columns, { owner, repo }) }
  }

  const deleteTask = async (id) => {
    requireWritable()
    const issueNum = parseIssueNumber(id)
    const { data: current } = await api.request("GET", `${issuesPath}/${issueNum}`, { skipCache: true })
    if (isPullRequest(current)) {
      throw makeGitHubError("GITHUB_PR_NOT_ISSUE", { status: 400, params: { number: issueNum }, translate })
    }

    const nonStatusLabels = stripStatusLabels(extractIssueLabelNames(current), columns)
    await api.request("PATCH", `${issuesPath}/${issueNum}`, {
      body: {
        state: "closed",
        state_reason: "not_planned",
        labels: nonStatusLabels,
      },
    })
    api.invalidate("/issues")
  }

  const restoreTask = async (id, { column } = {}) => {
    requireWritable()
    const issueNum = parseIssueNumber(id)

    let targetCol
    if (column !== undefined && String(column).trim() !== "") {
      targetCol = findColumnByName(columns, column)
      if (!targetCol) {
        throw makeGitHubError("GITHUB_UNKNOWN_COLUMN", { status: 400, params: { column: String(column) }, translate })
      }
    } else {
      targetCol = findColumnByKind(columns, "open") || columns.find((col) => col.kind !== "closed") || columns[0]
    }

    const { data: current } = await api.request("GET", `${issuesPath}/${issueNum}`, { skipCache: true })
    if (isPullRequest(current)) {
      throw makeGitHubError("GITHUB_PR_NOT_ISSUE", { status: 400, params: { number: issueNum }, translate })
    }

    const nonStatusLabels = stripStatusLabels(extractIssueLabelNames(current), columns)
    const nextLabels = targetCol?.kind === "label"
      ? composeIssueLabels(nonStatusLabels, targetCol.name, columns, lastRepoLabels)
      : nonStatusLabels

    const { data: updated } = await api.request("PATCH", `${issuesPath}/${issueNum}`, {
      body: {
        state: "open",
        state_reason: "reopened",
        labels: nextLabels,
      },
    })
    api.invalidate("/issues")
    return issueToTask(updated, columns, { owner, repo })
  }

  const saveLabels = async (nextLabels = [], renames = {}, prevLabels) => {
    requireWritable()

    // Normalize incoming regular label list preserving commas in label names.
    const next = []
    const seenNext = new Set()
    for (const item of nextLabels || []) {
      const name = String(typeof item === "string" ? item : item?.name ?? "").trim()
      if (!name) continue
      const lower = name.toLowerCase()
      if (isStatusLabel(name, columns)) {
        throw makeGitHubError("GITHUB_STATUS_LABEL_COLLISION", {
          status: 422,
          params: { label: name },
          translate,
        })
      }
      if (seenNext.has(lower)) continue
      seenNext.add(lower)
      const color = typeof item === "string" ? "" : item?.color
      next.push({ name, lower, hex6: labelColorToGithubHex(color, name) })
    }

    for (const target of Object.values(renames || {})) {
      const cleanTarget = String(target ?? "").trim()
      if (cleanTarget && isStatusLabel(cleanTarget, columns)) {
        throw makeGitHubError("GITHUB_STATUS_LABEL_COLLISION", {
          status: 422,
          params: { label: cleanTarget },
          translate,
        })
      }
    }

    const rawBaseline = Array.isArray(prevLabels) ? prevLabels : await fetchAllRepoLabels()
    const baseline = []
    const seenBase = new Set()
    for (const item of rawBaseline || []) {
      const name = String(typeof item === "string" ? item : item?.name ?? "").trim()
      if (!name || isStatusLabel(name, columns)) continue
      const lower = name.toLowerCase()
      if (seenBase.has(lower)) continue
      seenBase.add(lower)
      const color = typeof item === "string" ? "" : item?.color
      baseline.push({ name, lower, hex6: labelColorToGithubHex(color, name) })
    }

    // Build case-insensitive rename lookup (oldLower -> newLower) and reverse (newLower -> oldEntry).
    const baseByLower = new Map(baseline.map((entry) => [entry.lower, entry]))
    const renameSourceByNewLower = new Map()
    for (const [oldName, newName] of Object.entries(renames || {})) {
      const oldLower = String(oldName ?? "").trim().toLowerCase()
      const newLower = String(newName ?? "").trim().toLowerCase()
      if (!oldLower || !newLower) continue
      const oldEntry = baseByLower.get(oldLower)
      if (oldEntry && !renameSourceByNewLower.has(newLower)) {
        renameSourceByNewLower.set(newLower, oldEntry)
      }
    }

    const handledOld = new Set()
    const toPatch = []
    const toCreate = []

    for (const item of next) {
      const renamedFrom = renameSourceByNewLower.get(item.lower)
      const matched = (renamedFrom && !handledOld.has(renamedFrom.lower))
        ? renamedFrom
        : (!handledOld.has(item.lower) ? baseByLower.get(item.lower) : undefined)

      if (matched) {
        handledOld.add(matched.lower)
        if (matched.name !== item.name || matched.hex6 !== item.hex6) {
          toPatch.push({ oldName: matched.name, newName: item.name, color: item.hex6 })
        }
      } else {
        toCreate.push({ name: item.name, color: item.hex6 })
      }
    }

    const toDelete = baseline.filter((entry) => !handledOld.has(entry.lower))

    for (const del of toDelete) {
      await api.request("DELETE", `${labelsPath}/${encodeURIComponent(del.name)}`)
    }
    for (const patch of toPatch) {
      await api.request("PATCH", `${labelsPath}/${encodeURIComponent(patch.oldName)}`, {
        body: { new_name: patch.newName, color: patch.color },
      })
    }
    for (const add of toCreate) {
      await api.request("POST", labelsPath, {
        body: { name: add.name, color: add.color },
      })
    }

    api.invalidate("/labels")
    api.invalidate("/issues")
    return loadLabels()
  }

  const testConnection = async () => {
    if (!ready) {
      throw makeGitHubError("GITHUB_NOT_FOUND", { status: 404, translate })
    }
    const { data } = await api.request("GET", repoPath, { skipCache: true })
    return {
      fullName: data?.full_name || `${owner}/${repo}`,
      isPrivate: Boolean(data?.private),
      hasIssues: data?.has_issues !== false,
      canPush: Boolean(data?.permissions?.push || data?.permissions?.admin || data?.permissions?.maintain),
    }
  }

  // Without a connection the board shows what it loaded last time.
  const kept = (name, load) => (ready ? withOfflineCopy(`github|${key}|${name}`, load) : load)

  return {
    type: "github",
    key,
    ready,
    needsNetwork: true,
    readOnly,
    supportsReorder: false,
    supportsPriority: false,
    multiAssignee: true,
    supportsIssueIdEdit: false,
    serverAssignedId: true,
    hiddenLabels,
    loadColumns,
    loadTasks: kept("tasks", loadTasks),
    loadUsers: kept("users", loadUsers),
    loadLabels: kept("labels", loadLabels),
    loadHistory: kept("history", loadHistory),
    saveTask,
    moveTask,
    deleteTask,
    restoreTask,
    saveLabels,
    testConnection,
  }
}
