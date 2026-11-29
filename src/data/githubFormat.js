import { createdAtParts } from '../lib/createdAt.js'
import { labelColorToHex } from '../lib/labels.js'

// Pure schema, parser, classifier, label-mapping, and sorting helpers for
// GitHub Issues boards (`type: "github"`). Uses strictly relative `.js` imports
// so `node --test` executes directly without Vite.

export const DEFAULT_CLOSED_LIMIT = 50
export const MIN_CLOSED_LIMIT = 1
export const MAX_CLOSED_LIMIT = 200
export const DEFAULT_SORT_BY = "updated"
export const VALID_SORT_BY = Object.freeze(["updated", "created", "number"])
export const GITHUB_SORT_OPTIONS = VALID_SORT_BY

export const DEFAULT_GITHUB_COLUMNS = Object.freeze([
  Object.freeze({ name: "Todo", kind: "open", label: "" }),
  Object.freeze({ name: "In Progress", kind: "label", label: "status:in-progress" }),
  Object.freeze({ name: "In Review", kind: "label", label: "status:review" }),
  Object.freeze({ name: "Done", kind: "closed", label: "" }),
])

export const defaultGithubColumns = () =>
  DEFAULT_GITHUB_COLUMNS.map((col) => ({ ...col }))

const OWNER_SEGMENT_RE = /^[A-Za-z0-9](?:[A-Za-z0-9._-]*)$/
const REPO_SEGMENT_RE = /^[A-Za-z0-9._-]+$/
const GITHUB_HOSTS = new Set(["github.com", "www.github.com"])
const GITHUB_URL_INPUT_RE = /^(?:https?:\/\/(?:www\.)?github\.com\/|ssh:\/\/git@github\.com\/|(?:www\.)?github\.com\/|git@github\.com:)([^/\s?#]+)\/([^/\s#?]+)/i
const EXPLICIT_SCHEME_RE = /^[a-z][a-z0-9+.-]*:\/\//i

function isValidOwner(segment) {
  return Boolean(segment && segment !== "." && segment !== ".." && OWNER_SEGMENT_RE.test(segment))
}

function isValidRepo(segment) {
  return Boolean(segment && segment !== "." && segment !== ".." && REPO_SEGMENT_RE.test(segment))
}

// Parses a GitHub repository reference from `owner/repo`, HTTPS/HTTP URL,
// `github.com/owner/repo`, `ssh://git@github.com/owner/repo.git`, or
// `git@github.com:owner/repo.git`. Rejects non-GitHub hosts and unsafe segments.
export function parseGithubRepo(input) {
  const text = String(input ?? "").trim()
  if (!text) return null

  let rawOwner
  let rawRepo

  if (/^git@/i.test(text)) {
    const match = text.match(/^git@([^:\s/]+):([^?#\s]+)$/i)
    if (!match || !GITHUB_HOSTS.has(match[1].toLowerCase())) return null
    const parts = match[2].replace(/^\/+|\/+$/g, "").split("/")
    if (parts.length < 2) return null
    ;[rawOwner, rawRepo] = parts
  } else if (EXPLICIT_SCHEME_RE.test(text)) {
    let parsed
    try {
      parsed = new URL(text)
    } catch {
      return null
    }
    const protocol = parsed.protocol.toLowerCase()
    if (protocol !== "https:" && protocol !== "http:" && protocol !== "ssh:") return null
    if (!GITHUB_HOSTS.has(parsed.hostname.toLowerCase())) return null
    const parts = parsed.pathname.replace(/^\/+|\/+$/g, "").split("/")
    if (parts.length < 2) return null
    ;[rawOwner, rawRepo] = parts
  } else if (/^(?:www\.)?github\.com\//i.test(text)) {
    let parsed
    try {
      parsed = new URL(`https://${text}`)
    } catch {
      return null
    }
    if (!GITHUB_HOSTS.has(parsed.hostname.toLowerCase())) return null
    const parts = parsed.pathname.replace(/^\/+|\/+$/g, "").split("/")
    if (parts.length < 2) return null
    ;[rawOwner, rawRepo] = parts
  } else {
    if (/[?#:\s]/.test(text)) return null
    const parts = text.replace(/^\/+|\/+$/g, "").split("/")
    if (parts.length !== 2) return null
    ;[rawOwner, rawRepo] = parts
  }

  const owner = String(rawOwner ?? "").trim()
  const repo = String(rawRepo ?? "").trim().replace(/\.git$/i, "")
  if (!isValidOwner(owner) || !isValidRepo(repo)) return null
  return { owner, repo }
}

// Live-input normalizer for form fields: turns pasted GitHub URLs into
// `owner/repo` while leaving partial typing or plain `owner/repo` untouched.
export function normalizeGithubRepoInput(value) {
  const text = String(value ?? "").trim()
  const match = text.match(GITHUB_URL_INPUT_RE)
  if (match) {
    const owner = match[1].trim()
    const repo = match[2].trim().replace(/\.git$/i, "")
    if (isValidOwner(owner) && isValidRepo(repo)) return `${owner}/${repo}`
  }
  return text
}

export function clampClosedLimit(value) {
  if (value === undefined || value === null || String(value).trim() === "") {
    return DEFAULT_CLOSED_LIMIT
  }
  const num = Number(value)
  if (!Number.isFinite(num)) return DEFAULT_CLOSED_LIMIT
  return Math.min(MAX_CLOSED_LIMIT, Math.max(MIN_CLOSED_LIMIT, Math.trunc(num)))
}

export function normalizeSortBy(value) {
  const clean = String(value ?? "").trim().toLowerCase()
  return VALID_SORT_BY.includes(clean) ? clean : DEFAULT_SORT_BY
}

export function normalizeGithubColumns(columns) {
  if (!Array.isArray(columns) || columns.length === 0) {
    return defaultGithubColumns()
  }

  const result = []
  const seenNames = new Set()
  const seenLabels = new Set()
  let hasOpen = false
  let hasClosed = false

  for (const col of columns) {
    const name = String(col?.name ?? "").trim()
    if (!name) continue
    const nameKey = name.toLowerCase()
    if (seenNames.has(nameKey)) continue

    const kind = String(col?.kind ?? "").trim().toLowerCase()
    if (kind === "open") {
      if (hasOpen) continue
      hasOpen = true
      seenNames.add(nameKey)
      result.push({ name, kind: "open", label: "" })
    } else if (kind === "closed") {
      if (hasClosed) continue
      hasClosed = true
      seenNames.add(nameKey)
      result.push({ name, kind: "closed", label: "" })
    } else if (kind === "label") {
      const label = String(col?.label ?? "").trim()
      if (!label) continue
      const labelKey = label.toLowerCase()
      if (seenLabels.has(labelKey)) continue
      seenLabels.add(labelKey)
      seenNames.add(nameKey)
      result.push({ name, kind: "label", label })
    }
  }

  return result.length ? result : defaultGithubColumns()
}

// Normalizes a GitHub board config into ONLY the canonical persisted fields
// (`id`, `type`, `title`, `owner`, `repo`, `token`, `columns`, `closedLimit`,
// `sortBy`). Never persists `apiBase`, `fetch`, or unknown keys.
export function normalizeGithubBoard(input = {}) {
  let owner = String(input?.owner ?? "").trim().replace(/^@/, "")
  let repo = String(input?.repo ?? "").trim()

  const repoLooksCombined = repo.includes("/") || repo.includes(":") || /^(?:https?:\/\/|ssh:\/\/|git@|(?:www\.)?github\.com\/)/i.test(repo)
  if (repoLooksCombined) {
    const parsed = parseGithubRepo(repo)
    if (parsed) {
      owner = parsed.owner
      repo = parsed.repo
    }
  } else if (!repo && owner) {
    const parsed = parseGithubRepo(owner)
    if (parsed) {
      owner = parsed.owner
      repo = parsed.repo
    }
  } else if (repo) {
    repo = repo.replace(/\.git$/i, "")
  }

  const id = String(input?.id ?? "").trim()
  return {
    ...(id ? { id } : {}),
    type: "github",
    title: String(input?.title ?? "").trim(),
    owner,
    repo,
    token: String(input?.token ?? "").trim(),
    columns: normalizeGithubColumns(input?.columns),
    closedLimit: clampClosedLimit(input?.closedLimit),
    sortBy: normalizeSortBy(input?.sortBy),
  }
}

export const isPullRequest = (issue) => Boolean(issue?.pull_request)

export const filterNonPullRequests = (issues = []) =>
  (issues || []).filter((item) => item && !isPullRequest(item))

export const isDoneClosedIssue = (issue) =>
  issue?.state === "closed" && issue?.state_reason !== "not_planned"

export function getStatusLabels(columns = []) {
  return normalizeGithubColumns(columns)
    .filter((col) => col.kind === "label" && col.label)
    .map((col) => col.label)
}

export function getStatusLabelSet(columns = []) {
  return new Set(getStatusLabels(columns).map((label) => label.toLowerCase()))
}

export function isStatusLabel(name, columns = []) {
  const clean = String(name ?? "").trim().toLowerCase()
  return Boolean(clean && getStatusLabelSet(columns).has(clean))
}

export function findColumnByKind(columns = [], kind) {
  return normalizeGithubColumns(columns).find((col) => col.kind === kind) || null
}

export function findColumnByName(columns = [], name) {
  const target = String(name ?? "").trim()
  if (!target) return null
  const cols = normalizeGithubColumns(columns)
  const exact = cols.find((col) => col.name === target)
  if (exact) return exact
  const lower = target.toLowerCase()
  return cols.find((col) => col.name.toLowerCase() === lower) || null
}

// Extracts GitHub issue label names without splitting commas inside label names.
export function extractIssueLabelNames(issue) {
  const raw = Array.isArray(issue?.labels) ? issue.labels : []
  const result = []
  const seen = new Set()
  for (const item of raw) {
    const name = String(typeof item === "string" ? item : item?.name ?? "").trim()
    if (!name) continue
    const key = name.toLowerCase()
    if (seen.has(key)) continue
    seen.add(key)
    result.push(name)
  }
  return result
}

// Normalizes user-supplied labels for GitHub issues: preserves commas inside
// array elements, splits comma-separated strings, and deduplicates case-insensitively.
export function normalizeGithubLabelInput(labels) {
  const raw = Array.isArray(labels)
    ? labels.map((item) => String(typeof item === "string" ? item : item?.name ?? ""))
    : typeof labels === "string"
      ? labels.split(",")
      : []
  const result = []
  const seen = new Set()
  for (const item of raw) {
    const clean = item.trim()
    if (!clean) continue
    const key = clean.toLowerCase()
    if (seen.has(key)) continue
    seen.add(key)
    result.push(clean)
  }
  return result
}

export function stripStatusLabels(labels = [], columns = []) {
  const statusSet = getStatusLabelSet(columns)
  return normalizeGithubLabelInput(labels).filter((name) => !statusSet.has(name.toLowerCase()))
}

// Returns the exact status label name for a `"label"` column, preferring the
// repository's existing casing when available.
export function resolveColumnStatusLabel(columnName, columns = [], repoLabels = []) {
  const col = findColumnByName(columns, columnName)
  if (!col || col.kind !== "label" || !col.label) return ""
  const targetLower = col.label.toLowerCase()
  for (const item of repoLabels || []) {
    const name = String(typeof item === "string" ? item : item?.name ?? "").trim()
    if (name && name.toLowerCase() === targetLower) return name
  }
  return col.label
}

// Composes the full `labels[]` array to send to GitHub for a target column:
// keeps non-status regular labels and appends the target column's status label
// (when `targetColumnName` is a `"label"` column).
export function composeIssueLabels(regularLabels = [], targetColumnName = "", columns = [], repoLabels = []) {
  const cleaned = stripStatusLabels(regularLabels, columns)
  const statusLabel = resolveColumnStatusLabel(targetColumnName, columns, repoLabels)
  if (!statusLabel) return cleaned
  const seen = new Set(cleaned.map((name) => name.toLowerCase()))
  if (!seen.has(statusLabel.toLowerCase())) {
    cleaned.push(statusLabel)
  }
  return cleaned
}

export function classifyIssueColumn(issue, columns = []) {
  const cols = normalizeGithubColumns(columns)
  if (issue?.state === "closed") {
    if (issue?.state_reason === "not_planned") return ""
    return findColumnByKind(cols, "closed")?.name || ""
  }

  const issueLabelsLower = new Set(extractIssueLabelNames(issue).map((label) => label.toLowerCase()))
  for (const col of cols) {
    if (col.kind === "label" && col.label && issueLabelsLower.has(col.label.toLowerCase())) {
      return col.name
    }
  }

  return (
    findColumnByKind(cols, "open")?.name
    || cols.find((col) => col.kind !== "closed")?.name
    || cols[0]?.name
    || ""
  )
}

export function extractIssueAssignees(issue) {
  const raw = Array.isArray(issue?.assignees) && issue.assignees.length
    ? issue.assignees
    : issue?.assignee
      ? [issue.assignee]
      : []
  const result = []
  const seen = new Set()
  for (const item of raw) {
    const login = String(typeof item === "string" ? item : item?.login ?? "").trim()
    if (!login || seen.has(login)) continue
    seen.add(login)
    result.push(login)
  }
  return result
}

export function issueToTask(issue, columns = [], { owner = "", repo = "" } = {}) {
  const num = issue?.number
  const hasNum = num !== undefined && num !== null && String(num).trim() !== ""
  const assignees = extractIssueAssignees(issue)
  const labels = stripStatusLabels(extractIssueLabelNames(issue), columns)
  const issueUrl = issue?.html_url
    || (owner && repo && hasNum ? `https://github.com/${owner}/${repo}/issues/${num}` : "")

  return {
    id: hasNum ? String(num) : "",
    title: String(issue?.title ?? ""),
    issueId: hasNum ? `#${num}` : "",
    issueUrl,
    des: String(issue?.body ?? ""),
    column: classifyIssueColumn(issue, columns),
    priority: "",
    assignees,
    assignee: assignees.join(", "),
    labels,
    createdAt: issue?.created_at ? String(issue.created_at) : "",
    movedAt: issue?.updated_at
      ? String(issue.updated_at)
      : (issue?.created_at ? String(issue.created_at) : ""),
  }
}

const timeMs = (value) => {
  if (!value) return 0
  const parsed = Date.parse(value)
  return Number.isFinite(parsed) ? parsed : 0
}

const issueNum = (value) => {
  const num = Number(String(value ?? "").replace(/^#/, ""))
  return Number.isFinite(num) ? num : 0
}

export function closedIssuesToHistory(issues = [], columns = [], { owner = "", repo = "" } = {}) {
  const sorted = (issues || [])
    .filter((item) => item && !isPullRequest(item) && item.state === "closed")
    .sort((a, b) => {
      const diff = timeMs(b.closed_at || b.updated_at) - timeMs(a.closed_at || a.updated_at)
      if (diff !== 0) return diff
      return issueNum(b.number) - issueNum(a.number)
    })

  return sorted.map((issue, index) => {
    const assignees = extractIssueAssignees(issue)
    const closedIso = issue.closed_at || issue.updated_at || ""
    return {
      row: sorted.length - index,
      id: String(issue.number),
      title: String(issue.title ?? ""),
      issueId: `#${issue.number}`,
      issueUrl: issue.html_url || (owner && repo ? `https://github.com/${owner}/${repo}/issues/${issue.number}` : ""),
      des: String(issue.body ?? ""),
      column: "",
      priority: "",
      assignees,
      assignee: assignees.join(", "),
      labels: stripStatusLabels(extractIssueLabelNames(issue), columns),
      stateReason: issue.state_reason || "completed",
      deletedAt: createdAtParts(closedIso)?.full || closedIso,
      createdAt: issue.created_at ? String(issue.created_at) : "",
      movedAt: issue.updated_at ? String(issue.updated_at) : "",
    }
  })
}

export function sortGithubTasks(tasks = [], sortBy = DEFAULT_SORT_BY) {
  const mode = normalizeSortBy(sortBy)
  return [...(tasks || [])].sort((a, b) => {
    if (mode === "number") {
      return issueNum(b?.id) - issueNum(a?.id)
    }
    if (mode === "created") {
      const diff = timeMs(b?.createdAt) - timeMs(a?.createdAt)
      if (diff !== 0) return diff
      return issueNum(b?.id) - issueNum(a?.id)
    }
    const diff = timeMs(b?.movedAt || b?.createdAt) - timeMs(a?.movedAt || a?.createdAt)
    if (diff !== 0) return diff
    return issueNum(b?.id) - issueNum(a?.id)
  })
}

const HEX6_RE = /^#?([0-9a-f]{6})$/i

// Converts GitHub repo labels into board LabelDefs (`#rrggbb`), excluding
// configured status labels and preserving commas in regular label names.
export function githubLabelsToDefs(repoLabels = [], columns = []) {
  const statusSet = getStatusLabelSet(columns)
  const result = []
  const seen = new Set()

  for (const item of repoLabels || []) {
    const name = String(typeof item === "string" ? item : item?.name ?? "").trim()
    if (!name) continue
    const key = name.toLowerCase()
    if (statusSet.has(key) || seen.has(key)) continue
    seen.add(key)
    const rawColor = typeof item === "string" ? "" : String(item?.color ?? "").trim()
    const match = HEX6_RE.exec(rawColor)
    result.push(match ? { name, color: `#${match[1].toLowerCase()}` } : { name })
  }

  return result
}

export function labelColorToGithubHex(color, labelName = "") {
  return labelColorToHex(color, labelName)
}
