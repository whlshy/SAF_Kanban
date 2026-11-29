import { isSafeUrl } from './markdown.js'

// Valid GitHub owner/repo path segment (no slashes, traversal, query, or fragment).
const GITHUB_SEGMENT_RE = /^[A-Za-z0-9._-]+$/
const POSITIVE_INT_RE = /^[1-9]\d*$/

const isSafeGithubSegment = (value) => {
  const seg = String(value ?? "").trim()
  return Boolean(seg && seg !== "." && seg !== ".." && GITHUB_SEGMENT_RE.test(seg))
}

/**
 * Resolves a safe external `http:` / `https:` URL for a task or history record's
 * issue reference, or returns `""` when unavailable or unsafe.
 *
 * Precedence:
 * 1. Explicit `task.issueUrl` (validated `http:` / `https:`)
 * 2. GitHub board (`board.type === "github"`): `#123` or `123` ->
 *    `https://github.com/{owner}/{repo}/issues/123`
 * 3. Legacy Sheet/Local board: `${board.jiraLink}${task.issueId}` (validated `http:` / `https:`)
 */
export function resolveIssueUrl(task, board) {
  const direct = String(task?.issueUrl ?? "").trim()
  if (direct && isSafeUrl(direct, { allowMailto: false })) {
    return direct
  }

  const issueId = String(task?.issueId ?? "").trim()
  if (!issueId) return ""

  if (board?.type === "github") {
    const owner = String(board.owner ?? "").trim()
    const repo = String(board.repo ?? "").trim()
    if (!isSafeGithubSegment(owner) || !isSafeGithubSegment(repo)) return ""
    const num = issueId.replace(/^#/, "")
    if (!POSITIVE_INT_RE.test(num)) return ""
    return `https://github.com/${owner}/${repo}/issues/${num}`
  }

  const prefix = String(board?.jiraLink ?? "").trim()
  if (!prefix) return ""
  const candidate = `${prefix}${issueId}`
  return isSafeUrl(candidate, { allowMailto: false }) ? candidate : ""
}
