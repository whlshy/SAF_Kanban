import { useCallback, useEffect, useState } from 'react'
import { needsCheck, shouldShowUpdate, LATEST_SCRIPT_VERSION } from '@/lib/scriptVersion'

// Remembers, per Apps Script deployment and in this browser only, which
// version it runs and whether people dismissed the update notice:
// localStorage "scriptInfo:<scriptId>" = { version, checkedAt, dismissedFor }.

const KEY = (scriptId) => `scriptInfo:${scriptId}`
const CHANGED = "saf-kanban:script-info"

function readEntry(scriptId) {
  if (!scriptId) return null
  try {
    const entry = JSON.parse(localStorage.getItem(KEY(scriptId)) || "null")
    return entry && typeof entry === "object" ? entry : null
  } catch {
    return null
  }
}

function writeEntry(scriptId, patch) {
  if (!scriptId) return
  const next = { ...(readEntry(scriptId) || {}), ...patch }
  try {
    localStorage.setItem(KEY(scriptId), JSON.stringify(next))
  } catch {
    // Storage unavailable: the notice just comes back next time.
  }
  window.dispatchEvent(new CustomEvent(CHANGED, { detail: { scriptId } }))
}

// A save that the script answered tells its version too, so the notice goes
// away as soon as the script has been updated.
export function rememberScriptVersion(scriptId, version) {
  if (!scriptId || !Number.isFinite(version) || version <= 0) return
  if (readEntry(scriptId)?.version === version) return
  writeEntry(scriptId, { version, checkedAt: Date.now() })
}

// For a Google Sheet board: { version, latest, showUpdate, dismiss, recheck }.
// `version` is null until known.
export function useScriptVersion(board, source) {
  const scriptId = board?.type === "local" || board?.type === "github" ? "" : String(board?.scriptId || "")
  const [entry, setEntry] = useState(() => readEntry(scriptId))

  const check = useCallback(async (force = false) => {
    if (!scriptId || typeof source?.loadScriptInfo !== "function") return
    if (!force && !needsCheck(readEntry(scriptId), Date.now())) return
    const version = await source.loadScriptInfo().catch(() => null)
    if (version !== null) writeEntry(scriptId, { version, checkedAt: Date.now() })
  }, [scriptId, source])

  useEffect(() => {
    setEntry(readEntry(scriptId))
    const onChange = (event) => event.detail?.scriptId === scriptId && setEntry(readEntry(scriptId))
    window.addEventListener(CHANGED, onChange)
    check()
    return () => window.removeEventListener(CHANGED, onChange)
  }, [scriptId, check])

  return {
    version: Number.isFinite(entry?.version) ? entry.version : null,
    latest: LATEST_SCRIPT_VERSION,
    showUpdate: shouldShowUpdate(entry),
    dismiss: () => writeEntry(scriptId, { dismissedFor: LATEST_SCRIPT_VERSION }),
    recheck: () => check(true),
  }
}
