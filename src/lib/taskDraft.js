// Unsaved task edits kept on this device, so closing the dialog by mistake,
// reloading the page or restarting the app loses nothing. A draft lives in
// localStorage only; it is never written to the board, so AI agents reading
// the board don't see half-written text.
//
// A draft remembers the task as it was when editing began (`base`) and what
// the editor held (`data`). Reopening the task applies only the fields that
// were edited, so a change someone else made to another field meanwhile (an
// agent moving the card, say) is kept.

export const DRAFT_FIELDS = ["title", "issueId", "des", "column", "priority", "assignee", "assignees", "labels"]
const PREFIX = "taskDraft:"
const MAX_AGE_MS = 30 * 24 * 60 * 60 * 1000

const norm = (field, value) => {
  if (field === "assignees" || field === "labels") return Array.isArray(value) ? value.map(String) : []
  return value === undefined || value === null ? "" : String(value)
}

export const pickFields = (task) => Object.fromEntries(DRAFT_FIELDS.map((f) => [f, norm(f, task?.[f])]))

const same = (a, b) => JSON.stringify(a) === JSON.stringify(b)

export const changedFields = (base, data) =>
  DRAFT_FIELDS.filter((f) => !same(norm(f, base?.[f]), norm(f, data?.[f])))

// The task as it is now, with the draft's edits on top. `conflicts` are the
// edited fields that also changed on the board after the draft began.
export function applyDraft(current, draft) {
  const now = pickFields(current)
  const edited = changedFields(draft?.base, draft?.data)
  const merged = { ...now }
  for (const f of edited) merged[f] = norm(f, draft.data[f])
  const conflicts = edited.filter((f) => !same(now[f], norm(f, draft.base?.[f])) && !same(now[f], merged[f]))
  return { data: merged, edited: changedFields(now, merged), conflicts }
}

export const draftKey = (boardId, taskId) => (boardId ? `${PREFIX}${boardId}:${taskId || "new"}` : null)

export function loadDraft(key, { storage = globalThis.localStorage, now = Date.now() } = {}) {
  if (!key) return null
  try {
    const draft = JSON.parse(storage.getItem(key) || "null")
    if (!draft || typeof draft !== "object" || !draft.data) return null
    if (!(now - Number(draft.savedAt) < MAX_AGE_MS)) {
      storage.removeItem(key)
      return null
    }
    return draft
  } catch {
    return null
  }
}

export function saveDraft(key, draft, { storage = globalThis.localStorage, now = Date.now() } = {}) {
  if (!key) return
  try {
    storage.setItem(key, JSON.stringify({ ...draft, savedAt: now }))
  } catch {
    // Storage full or unavailable: nothing kept, editing still works.
  }
}

export function removeDraft(key, { storage = globalThis.localStorage } = {}) {
  if (!key) return
  try { storage.removeItem(key) } catch { /* nothing to remove */ }
}

// Drops drafts older than 30 days (tasks deleted elsewhere leave them behind).
export function pruneDrafts({ storage = globalThis.localStorage, now = Date.now() } = {}) {
  try {
    const keys = []
    for (let i = 0; i < storage.length; i++) {
      const key = storage.key(i)
      if (key?.startsWith(PREFIX)) keys.push(key)
    }
    keys.forEach((key) => loadDraft(key, { storage, now }))
  } catch {
    // Storage unavailable.
  }
}
