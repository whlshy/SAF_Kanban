import { useCallback, useMemo, useState } from 'react'
import { atom, getDefaultStore, useAtom, useAtomValue } from 'jotai'
import { atomWithStorage } from 'jotai/utils'
import { useSearchParams } from 'react-router-dom'
import { t } from '@/i18n'
import { localAvailable, localRequest, onLocalChange } from '@/data/localApi'
import { normalizeGithubBoard, normalizeGithubRepoInput } from '@/data/githubFormat'
import { forgetOfflineCopies } from '@/data/offlineCopy'
import { offlineCopyPrefix } from '@/data/githubSource'
import { sheetCopyPrefix } from '@/data/sheetSource'

// Each board is one set of settings pointing at its own backend (Google Sheet,
// GitHub repository, or local desktop file). Web boards live in localStorage
// (`boards` for Sheets, `githubBoards` for GitHub); which board a tab shows
// comes from the URL (?board=<id>), so tabs can show different boards.
//
// In the desktop app there are also local boards (type "local"): the local
// server keeps them, settings and tasks, as files on this computer, and shares
// Sheet/GitHub board configs via `<data dir>/sheets.json` and `github.json`.

const BOARDS_KEY = "boards"
const GITHUB_BOARDS_KEY = "githubBoards"
const LAST_BOARD_KEY = "lastBoardId"
const SHEETS_MIGRATED_KEY = "sheetsMigratedToDisk"
const GITHUB_MIGRATED_KEY = "githubMigratedToDisk"
export const DEFAULT_BOARD_ID = "default"
export const DEFAULT_TITLE = "SAF Kanban"
// "Make a copy" link of the template Sheet (tabs and Apps Script ready to deploy).
export const TEMPLATE_COPY_URL = "https://docs.google.com/spreadsheets/d/1-gsXi8JZQrIwAiK6q2koaPp0resipV-G_0YFYOja7yc/copy"

// Settings from the single-board version. The default board keeps writing
// them so an older cached build still works.
const LEGACY_KEYS = {
  sheetId: { key: "sheetId", json: true },
  scriptId: { key: "sheet" },
  userKey: { key: "user" },
  jiraLink: { key: "jiraLink" },
  title: { key: "title", json: true },
}

const readLegacy = ({ key, json }) => {
  const raw = localStorage.getItem(key)
  if (raw === null) return null
  if (!json) return raw
  try {
    return JSON.parse(raw)
  } catch {
    return raw
  }
}

const writeLegacy = (board) => {
  Object.entries(LEGACY_KEYS).forEach(([field, { key, json }]) => {
    if (board) {
      const value = board[field] || ""
      localStorage.setItem(key, json ? JSON.stringify(value) : value)
    } else {
      localStorage.removeItem(key)
    }
  })
}

const migrateLegacySettings = () => {
  try {
    if (localStorage.getItem(BOARDS_KEY) !== null) return

    const legacy = {}
    Object.entries(LEGACY_KEYS).forEach(([field, spec]) => {
      const value = readLegacy(spec)
      if (value) legacy[field] = value
    })

    const boards = Object.keys(legacy).length ? [createBoard(DEFAULT_BOARD_ID, legacy)] : []
    localStorage.setItem(BOARDS_KEY, JSON.stringify(boards))
  } catch {
    // localStorage unavailable: start with no boards
  }
}

export const BOARD_FIELDS = ["title", "sheetId", "scriptId", "userKey", "jiraLink"]
export const GITHUB_BOARD_FIELDS = ["title", "owner", "repo", "token", "columns", "closedLimit", "sortBy"]

// The Sheet ID, Apps Script Deployment ID, and GitHub Repo fields also accept
// full URLs people copy from the browser or git remotes.
export const normalizeBoardField = (field, value) => {
  if (field === "sheetId") {
    const text = String(value ?? "").trim()
    return text.match(/\/spreadsheets\/d\/([A-Za-z0-9_-]+)/)?.[1] || text
  }
  if (field === "scriptId") {
    const text = String(value ?? "").trim()
    return text.match(/\/macros\/s\/([A-Za-z0-9_-]+)\/exec/)?.[1] || text
  }
  if (field === "repo") {
    return normalizeGithubRepoInput(value)
  }
  if (field === "owner") {
    return String(value ?? "").trim().replace(/^@/, "")
  }
  if (field === "token") {
    return String(value ?? "").trim()
  }
  return value
}

const normalizeBoardFields = (fields = {}) =>
  Object.fromEntries(Object.entries(fields).map(([field, value]) => [field, normalizeBoardField(field, value)]))

const createBoard = (id, fields = {}) => ({
  id,
  title: "",
  sheetId: "",
  scriptId: "",
  userKey: "",
  jiraLink: "",
  ...fields,
})

const newBoardId = () => crypto.randomUUID().split('-')[0]
const newGithubBoardId = () => `gh-${newBoardId()}`

migrateLegacySettings()

const boardsAtom = atomWithStorage(BOARDS_KEY, [], undefined, { getOnInit: true })
const githubBoardsAtom = atomWithStorage(GITHUB_BOARDS_KEY, [], undefined, { getOnInit: true })

// Local boards, Google Sheet boards, and GitHub boards from the desktop server;
// null until first loaded in desktop mode.
const localBoardsAtom = atom(localAvailable() ? null : [])
// Deleted local boards still in the trash folder, most recently deleted first.
const deletedBoardsAtom = atom([])
const desktopSheetsAtom = atom(localAvailable() ? null : [])
const desktopGithubAtom = atom(localAvailable() ? null : [])

const toLocalBoard = (info) => ({
  id: info.id,
  type: "local",
  title: info.title,
  jiraLink: info.issueLink,
  columns: info.columns,
  users: info.users,
  labels: info.labels || [],
})

const toSheetBoard = (info) => createBoard(info.id, {
  title: info.title || "",
  sheetId: info.sheetId || "",
  scriptId: info.scriptId || "",
  userKey: info.userKey || "",
  jiraLink: info.jiraLink || "",
})

const toGithubBoard = (info) => normalizeGithubBoard(info)

const reloadLocalBoards = async () => {
  const list = await localRequest("GET", "/boards")
  getDefaultStore().set(localBoardsAtom, list.map(toLocalBoard))
}

const reloadDeletedBoards = async () => {
  const list = await localRequest("GET", "/deleted-boards")
  const deleted = Array.isArray(list) ? list : []
  getDefaultStore().set(deletedBoardsAtom, deleted)
  return deleted
}

// Removes a deleted local board for good, with its tasks and attachments.
export const purgeDeletedBoard = (entry) =>
  localRequest("DELETE", `/deleted-boards/${encodeURIComponent(entry)}`).then(reloadDeletedBoards)

export const useDeletedBoards = () => useAtomValue(deletedBoardsAtom)

const reloadDesktopSheets = async ({ allowMigration = false } = {}) => {
  let list = await localRequest("GET", "/sheets")
  // One-time migration: carry over any Google Sheet boards previously stored
  // only in the desktop WebView's localStorage into `<data dir>/sheets.json`.
  if (allowMigration && !list.length) {
    try {
      if (localStorage.getItem(SHEETS_MIGRATED_KEY) !== "1") {
        const legacy = JSON.parse(localStorage.getItem(BOARDS_KEY) || "[]")
        if (Array.isArray(legacy) && legacy.length) {
          list = await localRequest("PUT", "/sheets", legacy.map(toSheetBoard))
        }
        localStorage.setItem(SHEETS_MIGRATED_KEY, "1")
      }
    } catch {
      // Ignore malformed legacy localStorage
    }
  } else if (allowMigration) {
    try { localStorage.setItem(SHEETS_MIGRATED_KEY, "1") } catch { /* ignore */ }
  }
  getDefaultStore().set(desktopSheetsAtom, list.map(toSheetBoard))
}

const saveDesktopSheets = (next) => {
  const normalized = next.map(toSheetBoard)
  getDefaultStore().set(desktopSheetsAtom, normalized)
  return localRequest("PUT", "/sheets", normalized).then((saved) => {
    const mapped = saved.map(toSheetBoard)
    getDefaultStore().set(desktopSheetsAtom, mapped)
    return mapped
  })
}

const reloadDesktopGithub = async ({ allowMigration = false } = {}) => {
  let list = await localRequest("GET", "/github")
  if (!Array.isArray(list)) list = []
  // One-time migration: carry over any GitHub boards previously stored only
  // in the desktop WebView's localStorage into `<data dir>/github.json`.
  if (allowMigration && !list.length) {
    try {
      if (localStorage.getItem(GITHUB_MIGRATED_KEY) !== "1") {
        const legacy = JSON.parse(localStorage.getItem(GITHUB_BOARDS_KEY) || "[]")
        if (Array.isArray(legacy) && legacy.length) {
          list = await localRequest("PUT", "/github", legacy.map(toGithubBoard))
        }
        localStorage.setItem(GITHUB_MIGRATED_KEY, "1")
      }
    } catch {
      // Ignore malformed legacy localStorage or transient migration failure
    }
  } else if (allowMigration) {
    try { localStorage.setItem(GITHUB_MIGRATED_KEY, "1") } catch { /* ignore */ }
  }
  getDefaultStore().set(desktopGithubAtom, (Array.isArray(list) ? list : []).map(toGithubBoard))
}

const saveDesktopGithub = (next) => {
  const normalized = next.map(toGithubBoard)
  const prev = getDefaultStore().get(desktopGithubAtom)
  getDefaultStore().set(desktopGithubAtom, normalized)
  return localRequest("PUT", "/github", normalized).then((saved) => {
    const mapped = (Array.isArray(saved) ? saved : normalized).map(toGithubBoard)
    getDefaultStore().set(desktopGithubAtom, mapped)
    return mapped
  }).catch((err) => {
    getDefaultStore().set(desktopGithubAtom, prev)
    throw err
  })
}

if (localAvailable()) {
  reloadLocalBoards().catch(() => getDefaultStore().set(localBoardsAtom, []))
  reloadDeletedBoards().catch(() => {})
  reloadDesktopSheets({ allowMigration: true }).catch(() => getDefaultStore().set(desktopSheetsAtom, []))
  reloadDesktopGithub({ allowMigration: true }).catch(() => getDefaultStore().set(desktopGithubAtom, []))
  // Boards, sheets, or GitHub boards added, renamed or removed by another window, CLI, or API.
  onLocalChange((change) => {
    if (change.kind === "boards") {
      reloadLocalBoards().catch(() => {})
      reloadDeletedBoards().catch(() => {})
      reloadDesktopSheets().catch(() => {})
      reloadDesktopGithub().catch(() => {})
    }
  })
}

// The default board keeps "SAF Kanban" as its fallback so upgrading users see
// no change; other untitled boards read "未命名看板" / "Untitled board".
export const boardPlaceholderTitle = (board) =>
  !board || board.id === DEFAULT_BOARD_ID ? DEFAULT_TITLE : t("board.untitled")

export const boardTitle = (board) => board?.title?.trim() || boardPlaceholderTitle(board)

// A new board whose name another board already shows gets the first free
// number: "Kanban" → "Kanban (1)", "Kanban (2)", … ("Kanban (1)" counts on
// from "Kanban"). Names match exactly, as when importing. An untitled board is
// matched by its placeholder and, when numbered, keeps it as its title.
export const uniqueBoardTitle = (title, boards, placeholder) => {
  const name = String(title ?? "").trim()
  const shown = name || placeholder
  const taken = new Set(boards.map(boardTitle))
  if (!taken.has(shown)) return name
  const base = shown.replace(/\s*\(\d+\)$/, "") || shown
  let n = 1
  while (taken.has(`${base} (${n})`)) n++
  return `${base} (${n})`
}

export function useBoards() {
  const [webStored, setWebStored] = useAtom(boardsAtom)
  const [webGithub, setWebGithub] = useAtom(githubBoardsAtom)
  const localBoards = useAtomValue(localBoardsAtom)
  const desktopSheets = useAtomValue(desktopSheetsAtom)
  const desktopGithub = useAtomValue(desktopGithubAtom)
  const [searchParams, setSearchParams] = useSearchParams()
  // Read once per mount: syncing it across tabs would switch other tabs' boards.
  const [lastBoardId] = useState(() => localStorage.getItem(LAST_BOARD_KEY))

  const isDesktop = localAvailable()
  const stored = useMemo(
    () => (isDesktop ? (desktopSheets || []) : (Array.isArray(webStored) ? webStored : [])),
    [isDesktop, desktopSheets, webStored]
  )
  const githubStored = useMemo(
    () => (isDesktop ? (desktopGithub || []) : (Array.isArray(webGithub) ? webGithub.map(toGithubBoard) : [])),
    [isDesktop, desktopGithub, webGithub]
  )
  const loading = localBoards === null || (isDesktop && (desktopSheets === null || desktopGithub === null))
  const boards = useMemo(
    () => [...(localBoards || []), ...stored, ...githubStored],
    [localBoards, stored, githubStored]
  )

  const persistSheets = useCallback((nextOrUpdater) => {
    if (isDesktop) {
      const prev = getDefaultStore().get(desktopSheetsAtom) || []
      const next = typeof nextOrUpdater === "function" ? nextOrUpdater(prev) : nextOrUpdater
      return saveDesktopSheets(next)
    }
    setWebStored(nextOrUpdater)
    return undefined
  }, [isDesktop, setWebStored])

  const persistGithub = useCallback((nextOrUpdater) => {
    if (isDesktop) {
      const prev = getDefaultStore().get(desktopGithubAtom) || []
      const next = typeof nextOrUpdater === "function" ? nextOrUpdater(prev) : nextOrUpdater
      return saveDesktopGithub(next)
    }
    setWebGithub((prev) => {
      const list = Array.isArray(prev) ? prev.map(toGithubBoard) : []
      const next = typeof nextOrUpdater === "function" ? nextOrUpdater(list) : nextOrUpdater
      return next.map(toGithubBoard)
    })
    return undefined
  }, [isDesktop, setWebGithub])

  const requestedId = searchParams.get("board")
  const currentBoard = useMemo(
    () => boards.find((b) => b.id === requestedId)
      || boards.find((b) => b.id === lastBoardId)
      || boards[0]
      || null,
    [boards, requestedId, lastBoardId]
  )

  const switchBoard = useCallback((id) => {
    localStorage.setItem(LAST_BOARD_KEY, id)
    setSearchParams((params) => {
      const next = new URLSearchParams(params)
      if (id) next.set("board", id)
      else next.delete("board")
      return next
    })
  }, [setSearchParams])

  // 3-way dispatch: local (desktop server), github (githubBoards / github.json),
  // and sheet (boards / sheets.json).
  const addBoard = useCallback((fields) => {
    const title = (id) => uniqueBoardTitle(fields.title, boards, boardPlaceholderTitle({ id }))

    if (fields.type === "local") {
      return localRequest("POST", "/boards", {
        title: title(),
        issueLink: fields.jiraLink || "",
        columns: fields.columns,
        users: fields.users,
        labels: fields.labels,
        tasks: fields.tasks,
        history: fields.history,
        ...(fields.attachments ? { attachments: fields.attachments } : {}),
      }).then(async (info) => {
        await reloadLocalBoards()
        switchBoard(info.id)
        return toLocalBoard(info)
      })
    }

    if (fields.type === "github") {
      const id = newGithubBoardId()
      const normalized = toGithubBoard({ ...normalizeBoardFields(fields), id })
      const board = { ...normalized, title: title(id) }
      const promise = persistGithub((prev) => [...prev, board])
      if (promise) {
        return promise.then((saved) => {
          const created = saved.find((b) => b.id === board.id) || board
          switchBoard(created.id)
          return created
        })
      }
      switchBoard(board.id)
      return board
    }

    const id = stored.length ? newBoardId() : DEFAULT_BOARD_ID
    const board = createBoard(id, { ...normalizeBoardFields(fields), title: title(id) })
    persistSheets((prev) => [...prev, board])
    if (!isDesktop && board.id === DEFAULT_BOARD_ID) writeLegacy(board)
    switchBoard(board.id)
    return board
  }, [boards, stored, persistSheets, persistGithub, isDesktop, switchBoard])

  // With no boards yet, the first edit creates the default board, so a new
  // user fills in the settings exactly as before. For a local board the patch
  // may also carry `columns`, `users` and `renames` (old column name -> new),
  // and the result is a promise that rejects with a DataError.
  const updateCurrentBoard = useCallback((patch) => {
    if (currentBoard?.type === "local") {
      const { jiraLink, ...rest } = patch
      return localRequest("PATCH", `/boards/${currentBoard.id}`, {
        ...rest,
        ...(jiraLink === undefined ? {} : { issueLink: jiraLink }),
      }).then(reloadLocalBoards)
    }

    if (currentBoard?.type === "github") {
      const normalizedPatch = normalizeBoardFields(patch)
      const updated = toGithubBoard({ ...currentBoard, ...normalizedPatch, id: currentBoard.id })
      return persistGithub((prev) => prev.map((b) => (b.id === updated.id ? updated : b)))
    }

    const normalizedPatch = normalizeBoardFields(patch)
    const target = currentBoard || createBoard(DEFAULT_BOARD_ID)
    const updated = { ...target, ...normalizedPatch }
    const promise = persistSheets((prev) => currentBoard
      ? prev.map((b) => (b.id === updated.id ? { ...b, ...normalizedPatch } : b))
      : [...prev, updated])
    if (!isDesktop && updated.id === DEFAULT_BOARD_ID) writeLegacy(updated)
    return promise
  }, [currentBoard, persistSheets, persistGithub, isDesktop])

  // Adds boards (e.g. from an imported file) with fresh ids. Handles mixed
  // Google Sheet and GitHub boards without ever writing legacy keys for GitHub.
  const importBoards = useCallback((list) => {
    const addedSheets = []
    const addedGithub = []
    const added = []

    for (const fields of list || []) {
      if (fields?.type === "github") {
        const id = newGithubBoardId()
        const board = toGithubBoard({ ...normalizeBoardFields(fields), id })
        addedGithub.push(board)
        added.push(board)
      } else {
        const id = !stored.length && addedSheets.length === 0 ? DEFAULT_BOARD_ID : newBoardId()
        const board = createBoard(
          id,
          normalizeBoardFields(Object.fromEntries(BOARD_FIELDS.map((f) => [f, fields?.[f] || ""])))
        )
        addedSheets.push(board)
        added.push(board)
      }
    }

    const pending = []
    if (addedSheets.length) {
      const p = persistSheets((prev) => [...prev, ...addedSheets])
      if (p) pending.push(p)
      if (!isDesktop && addedSheets[0]?.id === DEFAULT_BOARD_ID) writeLegacy(addedSheets[0])
    }
    if (addedGithub.length) {
      const p = persistGithub((prev) => [...prev, ...addedGithub])
      if (p) pending.push(p)
    }
    return pending.length ? Promise.all(pending).then(() => added) : added
  }, [stored, persistSheets, persistGithub, isDesktop])

  // Removing a Google Sheet or GitHub board only forgets its settings. A local
  // board's file is moved to the trash folder by the server (a promise, as
  // above), resolving with its entry there ({ entry, title }) to bring it back.
  const deleteBoard = useCallback((id) => {
    const target = boards.find((b) => b.id === id)
    const remaining = boards.filter((b) => b.id !== id)
    const next = () => switchBoard(remaining[0]?.id || "")

    if (target?.type === "local") {
      return localRequest("DELETE", `/boards/${id}`)
        .then(reloadLocalBoards)
        .then(next)
        .then(() => reloadDeletedBoards().catch(() => []))
        .then((deleted) => deleted.find((each) => each.id === id) || null)
    }
    if (target?.type === "github") {
      // What it kept for offline use goes with it.
      forgetOfflineCopies(offlineCopyPrefix(target.owner, target.repo))
      const promise = persistGithub((prev) => prev.filter((b) => b.id !== id))
      if (promise) return promise.then(next)
      next()
      return undefined
    }
    // What a Google Sheet board kept for offline use goes with it.
    if (target?.sheetId) forgetOfflineCopies(sheetCopyPrefix(target.sheetId))
    const promise = persistSheets((prev) => prev.filter((b) => b.id !== id))
    if (!isDesktop && id === DEFAULT_BOARD_ID) writeLegacy(null)
    if (promise) return promise.then(next)
    next()
  }, [boards, persistSheets, persistGithub, isDesktop, switchBoard])

  // Brings a deleted local board back from the trash folder and shows it. The
  // server numbers its name when another board has it ("Home" → "Home (1)").
  const restoreBoard = useCallback((entry) =>
    localRequest("POST", `/deleted-boards/${encodeURIComponent(entry)}/restore`).then(async (restored) => {
      await Promise.all([reloadLocalBoards(), reloadDeletedBoards().catch(() => {})])
      switchBoard(restored.board.id)
      return { board: toLocalBoard(restored.board), originalTitle: restored.originalTitle }
    }), [switchBoard])

  return { boards, currentBoard, loading, switchBoard, addBoard, updateCurrentBoard, importBoards, deleteBoard, restoreBoard }
}
