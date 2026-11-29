import { matchesTerms, searchTerms } from './search.js'
import { taskLabels } from './labels.js'

// The board filter: a keyword search plus assignee, priority and label.
// `assignee` is "" (anyone), UNASSIGNED, or a name;
// `priority` is "" (any) or a value;
// `label` is "" (any), UNLABELED, or a label name (matched case-insensitively).

// Priority values the app knows; a Sheet may hold others, which are shown as they are.
export const PRIORITIES = ["high", "medium", "low"]

export const UNASSIGNED = "\u0000unassigned"
export const UNLABELED = "\u0000unlabeled"
export const EMPTY_FILTER = { query: "", assignee: "", priority: "", label: "" }

export const isFilterActive = (filter) =>
  !!(filter?.query?.trim() || filter?.assignee || filter?.priority || filter?.label)

// Returns a normalized, deduplicated list of assignee names for a task or
// history record. Supports both multi-assignee arrays (`assignees: string[]`,
// GitHub boards) and legacy single-string `assignee` (Sheet / Local boards).
export const taskAssignees = (task) => {
  if (Array.isArray(task?.assignees)) {
    const seen = new Set()
    const out = []
    for (const item of task.assignees) {
      const name = String(item ?? "").trim()
      if (!name || seen.has(name)) continue
      seen.add(name)
      out.push(name)
    }
    return out
  }
  const single = String(task?.assignee ?? "").trim()
  return single ? [single] : []
}

// Returns a function that tells whether a task passes the filter.
export const taskMatcher = (filter = EMPTY_FILTER) => {
  const terms = searchTerms(filter.query)
  const { assignee, priority, label } = filter
  const wantedLabel = label && label !== UNLABELED ? label.trim().toLowerCase() : ""
  return (task) => {
    const assignees = taskAssignees(task)
    if (assignee === UNASSIGNED ? assignees.length > 0 : assignee && !assignees.includes(assignee)) return false
    if (priority && task.priority !== priority) return false
    const labels = taskLabels(task?.labels)
    if (label === UNLABELED) {
      if (labels.length > 0) return false
    } else if (wantedLabel) {
      if (!labels.some((item) => item.toLowerCase() === wantedLabel)) return false
    }
    return matchesTerms([task?.title, task?.des, task?.issueId, ...assignees, ...labels], terms)
  }
}

// Names to offer in the assignee filter: the users list, then anyone else who
// has a task (e.g. removed from the users list since).
export const assigneeOptions = (users = [], tasks = []) => [
  ...new Set([
    ...(users || []).map((user) => String(user ?? "").trim()),
    ...(tasks || []).flatMap(taskAssignees),
  ].filter(Boolean)),
]
