import React, { useState } from 'react'
import {
  Box,
  Button as MuiButton,
  CircularProgress,
  DialogContent,
  FormControl,
  IconButton,
  InputLabel,
  MenuItem,
  Select,
  TextField,
  Tooltip,
  Typography,
  useMediaQuery,
} from '@mui/material'
import { AddPhotoAlternateOutlined as UploadImageIcon, Close as CloseIcon } from '@mui/icons-material'
import { useAlertStore } from '@/store'
import { useT } from '@/i18n'
import { DialogFooter } from '@/components/elements/dialog/Dialog'
import MarkdownContent from '@/components/elements/MarkdownContent'
import { localAvailable, uploadLocalAttachment } from '@/data/localApi'
import { taskAssignees } from '@/lib/filter'
import { resolveIssueUrl } from '@/lib/issueUrl'
import { parseLabels, taskLabels } from '@/lib/labels'
import { message } from '@/lib/notify'
import useSyncScroll from '@/lib/useSyncScroll'
import { applyDraft, changedFields, draftKey, loadDraft, pickFields, pruneDrafts, removeDraft, saveDraft } from '@/lib/taskDraft'
import { createdAtParts } from '@/lib/createdAt'
import { LabelBadge } from './LabelBadge'
import { taskTimes } from './taskDialog'

let nextUploadToken = 1

function extractImageFiles(fileList) {
  return Array.from(fileList || []).filter((file) => file && typeof file.type === "string" && file.type.startsWith("image/"))
}

function extractClipboardImages(clipboardData) {
  if (!clipboardData) return []
  const fromItems = Array.from(clipboardData.items || [])
    .filter((item) => item.kind === "file" && item.type.startsWith("image/"))
    .map((item) => item.getAsFile())
    .filter(Boolean)
  if (fromItems.length) return fromItems
  return extractImageFiles(clipboardData.files)
}

function normalizeAssigneeList(list = []) {
  const seen = new Set()
  const out = []
  for (const item of list || []) {
    const login = String(item ?? "").trim().replace(/^@/, "")
    if (!login) continue
    const key = login.toLowerCase()
    if (seen.has(key)) continue
    seen.add(key)
    out.push(login)
  }
  return out
}

const DRAFT_FIELD_LABELS = {
  title: "task.title", issueId: "task.jiraId", des: "task.description",
  priority: "task.priority", assignee: "task.assignee", assignees: "task.assignee", labels: "task.labels",
}
const DESCRIPTION_MODE_KEY = "taskDescriptionMode"
const DESCRIPTION_MODES = ["write", "preview", "split"]
const DESCRIPTION_MODE_LABELS = { write: "task.descriptionWrite", preview: "task.descriptionPreview", split: "task.descriptionSplit" }
const SPLIT_QUERY = "(min-width:768px)"
const SPLIT_HEIGHT = "clamp(240px, 46vh, 460px)"

// Side by side unless the person picked another mode before.
const readDescriptionMode = () => {
  try {
    const saved = localStorage.getItem(DESCRIPTION_MODE_KEY)
    return DESCRIPTION_MODES.includes(saved) ? saved : "split"
  } catch {
    return "split"
  }
}

export default function EditTask({
  task = { id: null, title: "", issueId: "", des: "", column: "", priority: "high", assignee: "", assignees: [], labels: [] },
  users = [],
  boardLabels = [],
  allLabels = [],
  board = null,
  boardId,
  canUploadImages = false,
  isGithub = false,
  showPriority = true,
  multiAssignee = false,
  supportsIssueIdEdit = true,
  hiddenLabels = [],
  onClose, onOk, onDel,
  closeGuardRef,
}) {
  // The task as it was when the dialog opened.
  const [original] = useState(() => ({
    ...task,
    labels: taskLabels(task, { allowCommas: isGithub }),
    assignees: taskAssignees(task),
  }))
  // Unsaved edits from last time come back on their own: only the fields that
  // were edited, on top of the task as it is now.
  const storageKey = draftKey(boardId || board?.id, task?.id)
  const [restored, setRestored] = useState(() => {
    pruneDrafts()
    const draft = loadDraft(storageKey)
    if (!draft) return null
    // A new task opened with values filled in (recreated from history) is not the draft's.
    if (!task?.id && (String(original.title || "").trim() || String(original.des || "").trim())) return null
    const result = applyDraft(original, draft)
    if (!result.edited.length && !draft.labelInput && !draft.assigneeInput) {
      removeDraft(storageKey)
      return null
    }
    return { ...result, savedAt: draft.savedAt, labelInput: draft.labelInput || "", assigneeInput: draft.assigneeInput || "" }
  })
  const [data, setData] = useState(() => (restored
    ? { ...original, ...Object.fromEntries(restored.edited.map((f) => [f, restored.data[f]])) }
    : original))
  const finished = React.useRef(false)
  // Write, preview, or both side by side; remembered for next time. Side by
  // side needs a wide enough dialog, so narrow screens fall back to Write.
  const wide = useMediaQuery(SPLIT_QUERY, { noSsr: true })
  const [savedMode, setSavedMode] = useState(readDescriptionMode)
  const desTab = savedMode === "split" && !wide ? "write" : savedMode
  const setDesTab = (mode) => {
    setSavedMode(mode)
    try { localStorage.setItem(DESCRIPTION_MODE_KEY, mode) } catch { /* not remembered */ }
  }
  // Adding images needs the text box on screen.
  const showEditor = () => { if (desTab === "preview") setDesTab("write") }
  const previewRef = React.useRef(null)
  const [labelInput, setLabelInput] = useState(() => restored?.labelInput || "")
  const [assigneeInput, setAssigneeInput] = useState(() => restored?.assigneeInput || "")
  const [loading, setLoading] = useState(false)
  const [uploadingCount, setUploadingCount] = useState(0)
  const [dragOver, setDragOver] = useState(false)
  const textareaRef = React.useRef(null)
  const selectionRef = React.useRef(null)
  const fileInputRef = React.useRef(null)
  const { setAlert } = useAlertStore()
  const t = useT()
  useSyncScroll(textareaRef, previewRef, data?.des || "", desTab === "split")

  const dirty = changedFields(pickFields(original), pickFields(data)).length > 0
    || Boolean(labelInput.trim() || assigneeInput.trim())

  // Every change is kept as a draft on this device until it is saved or given up.
  React.useEffect(() => {
    if (!storageKey || finished.current) return
    if (dirty) saveDraft(storageKey, { base: pickFields(original), data: pickFields(data), labelInput, assigneeInput })
    else removeDraft(storageKey)
  }, [storageKey, dirty, data, labelInput, assigneeInput, original])

  const finish = () => {
    finished.current = true
    removeDraft(storageKey)
  }

  // Closing with unsaved changes (✕ or Esc) asks first.
  const requestClose = () => {
    if (!dirty) {
      finish()
      onClose?.()
      return
    }
    setAlert({
      title: t("task.discard.title"),
      content: t("task.discard.content"),
      agreeLabel: t("task.discard.agree"),
      cancelLabel: t("task.discard.cancel"),
      agreeColor: "error",
      handleAgree: (close) => {
        close?.()
        finish()
        onClose?.()
      },
    })
  }
  React.useEffect(() => {
    if (!closeGuardRef) return undefined
    closeGuardRef.current = requestClose
    return () => { if (closeGuardRef.current === requestClose) closeGuardRef.current = null }
  })

  // On the website, reloading or closing the tab with unsaved changes asks the
  // browser to confirm. (The desktop app keeps running when its window
  // closes, and the draft covers quitting it.)
  React.useEffect(() => {
    if (!dirty || localAvailable()) return undefined
    const warn = (event) => {
      event.preventDefault()
      event.returnValue = ""
    }
    window.addEventListener("beforeunload", warn)
    return () => window.removeEventListener("beforeunload", warn)
  }, [dirty])

  const discardDraft = () => {
    removeDraft(storageKey)
    setData(original)
    setLabelInput("")
    setAssigneeInput("")
    setRestored(null)
  }
  const uploadsEnabled = Boolean(canUploadImages && boardId && localAvailable())
  const { created, moved } = taskTimes(task)
  const timeParts = [
    created && <span key="created" data-slot="task-created">{t("task.createdAt", { time: created.full })}</span>,
    moved && <span key="moved" data-slot="task-moved">{t("task.movedAt", { time: moved.full })}</span>,
  ].filter(Boolean)

  const hiddenLabelSet = React.useMemo(
    () => new Set((hiddenLabels || []).map((name) => String(name ?? "").trim().toLowerCase()).filter(Boolean)),
    [hiddenLabels]
  )

  const selectedLabels = React.useMemo(() => data?.labels || [], [data?.labels])
  const selectedKeys = React.useMemo(
    () => new Set(selectedLabels.map((l) => l.toLowerCase())),
    [selectedLabels]
  )
  // Match known casing when typing an existing preset or board label.
  const canonicalize = (raw) => {
    const clean = String(raw ?? "").trim()
    if (!clean) return ""
    const key = clean.toLowerCase()
    const match = allLabels.find((item) => item.toLowerCase() === key)
    return match || clean
  }
  const addLabelsFromText = (text) => {
    const incoming = parseLabels(text, { splitCommas: !isGithub }).map(canonicalize).filter(Boolean)
    if (!incoming.length) return
    const blocked = incoming.find((label) => hiddenLabelSet.has(label.toLowerCase()))
    if (blocked) {
      message.warning(t("github.labels.statusCollision", { label: blocked }), 5)
    }
    const allowed = incoming.filter((label) => !hiddenLabelSet.has(label.toLowerCase()))
    if (!allowed.length) return
    setData((d) => ({
      ...d,
      labels: parseLabels([...(d.labels || []), ...allowed], { splitCommas: !isGithub }),
    }))
  }
  const removeLabel = (name) => {
    const key = name.toLowerCase()
    setData((d) => ({ ...d, labels: (d.labels || []).filter((item) => item.toLowerCase() !== key) }))
  }

  const query = labelInput.trim().toLowerCase()
  const suggestions = React.useMemo(
    () => allLabels.filter((name) => {
      const lower = name.toLowerCase()
      return !selectedKeys.has(lower) && !hiddenLabelSet.has(lower) && (!query || lower.includes(query))
    }),
    [allLabels, selectedKeys, hiddenLabelSet, query]
  )

  // Multi-assignee helpers for GitHub boards.
  const selectedAssignees = React.useMemo(() => normalizeAssigneeList(data?.assignees), [data?.assignees])
  const selectedAssigneeKeys = React.useMemo(
    () => new Set(selectedAssignees.map((login) => login.toLowerCase())),
    [selectedAssignees]
  )
  const assigneeQuery = assigneeInput.trim().replace(/^@/, "").toLowerCase()
  const assigneeSuggestions = React.useMemo(
    () => (users || []).filter((login) => {
      const lower = String(login).toLowerCase()
      return !selectedAssigneeKeys.has(lower) && (!assigneeQuery || lower.includes(assigneeQuery))
    }),
    [users, selectedAssigneeKeys, assigneeQuery]
  )
  const addAssignee = (raw) => {
    const clean = String(raw ?? "").trim().replace(/^@/, "")
    if (!clean) return
    const match = (users || []).find((u) => u.toLowerCase() === clean.toLowerCase()) || clean
    setData((d) => {
      const next = normalizeAssigneeList([...(d.assignees || []), match])
      return { ...d, assignees: next, assignee: next.join(", ") }
    })
  }
  const removeAssignee = (login) => {
    const key = login.toLowerCase()
    setData((d) => {
      const next = normalizeAssigneeList(d.assignees).filter((item) => item.toLowerCase() !== key)
      return { ...d, assignees: next, assignee: next.join(", ") }
    })
  }

  const rememberSelection = (e) => {
    const el = e?.target
    if (typeof el?.selectionStart === "number" && typeof el?.selectionEnd === "number") {
      selectionRef.current = { start: el.selectionStart, end: el.selectionEnd }
    }
  }

  const handleUploadFiles = async (files) => {
    if (!uploadsEnabled || loading) return
    const images = extractImageFiles(files)
    if (!images.length) return

    const el = textareaRef.current
    const focused = Boolean(el && document.activeElement === el)
    const start = focused && typeof el.selectionStart === "number"
      ? el.selectionStart
      : (selectionRef.current?.start ?? null)
    const end = focused && typeof el.selectionEnd === "number"
      ? el.selectionEnd
      : (selectionRef.current?.end ?? null)

    const entries = images.map((file) => {
      const token = nextUploadToken++
      return {
        file,
        placeholder: `![${t("task.uploadingImage")}](uploading-${token})`,
      }
    })
    const block = entries.map((entry) => entry.placeholder).join("\n")

    setData((prev) => {
      const current = String(prev?.des || "")
      if (start !== null && end !== null && start <= current.length && end <= current.length) {
        const before = current.slice(0, start)
        const after = current.slice(end)
        const lead = before && !before.endsWith("\n") ? "\n" : ""
        const trail = after && !after.startsWith("\n") ? "\n" : ""
        return { ...prev, des: `${before}${lead}${block}${trail}${after}` }
      }
      const sep = current && !current.endsWith("\n") ? "\n" : ""
      return { ...prev, des: `${current}${sep}${block}` }
    })

    setUploadingCount((n) => n + entries.length)
    await Promise.all(entries.map(async ({ file, placeholder }) => {
      try {
        const saved = await uploadLocalAttachment(boardId, file)
        setData((prev) => ({
          ...prev,
          des: String(prev?.des || "").replace(placeholder, saved.markdown),
        }))
      } catch (error) {
        setData((prev) => ({
          ...prev,
          des: String(prev?.des || "")
            .replace(`${placeholder}\n`, "")
            .replace(`\n${placeholder}`, "")
            .replace(placeholder, ""),
        }))
        message.error(error?.userMessage || t("common.apiError"), 6)
      } finally {
        setUploadingCount((n) => Math.max(0, n - 1))
      }
    }))
  }

  const handlePaste = (e) => {
    if (!uploadsEnabled || loading) return
    const images = extractClipboardImages(e.clipboardData)
    if (!images.length) return
    e.preventDefault()
    handleUploadFiles(images)
  }

  const handleDragOver = (e) => {
    if (!uploadsEnabled || loading) return
    if (Array.from(e.dataTransfer?.types || []).includes("Files")) {
      e.preventDefault()
      setDragOver(true)
    }
  }

  const handleDrop = (e) => {
    if (!uploadsEnabled || loading) return
    setDragOver(false)
    const images = extractImageFiles(e.dataTransfer?.files)
    if (!images.length) return
    e.preventDefault()
    showEditor()
    handleUploadFiles(images)
  }

  const handleCallback = (tf) => {
    setLoading(false)
    if (tf) {
      finish()
      onClose?.()
    }
  }

  const handleSubmit = () => {
    if (uploadingCount > 0) return
    let nextData = data

    const pendingLabels = parseLabels(labelInput, { splitCommas: !isGithub })
      .map(canonicalize)
      .filter((label) => label && !hiddenLabelSet.has(label.toLowerCase()))
    if (pendingLabels.length) {
      nextData = {
        ...nextData,
        labels: parseLabels([...(nextData.labels || []), ...pendingLabels], { splitCommas: !isGithub }),
      }
      setLabelInput("")
    }

    if (multiAssignee) {
      const pendingAssignee = assigneeInput.trim().replace(/^@/, "")
      const nextAssignees = normalizeAssigneeList([
        ...(nextData.assignees || []),
        ...(pendingAssignee ? [pendingAssignee] : []),
      ])
      nextData = {
        ...nextData,
        assignees: nextAssignees,
        assignee: nextAssignees.join(", "),
      }
      if (pendingAssignee) setAssigneeInput("")
    }

    if (nextData !== data) setData(nextData)
    setLoading(true)
    onOk(nextData, handleCallback)
  }

  const issueHref = !supportsIssueIdEdit && task?.issueId ? resolveIssueUrl(task, board) : ""

  // Side by side, both panes have one fixed height and scroll on their own;
  // alone, the text box grows with its text.
  const renderEditor = ({ split }) => (
    <TextField
      id="task-description-input"
      inputRef={textareaRef}
      variant="outlined"
      size="small"
      value={data?.des || ""}
      onChange={(e) => { rememberSelection(e); setData(d => ({ ...d, des: e.target.value })) }}
      onPaste={handlePaste}
      inputProps={{
        onSelect: rememberSelection,
        onClick: rememberSelection,
        onKeyUp: rememberSelection,
      }}
      placeholder={t(uploadsEnabled ? "task.descriptionPlaceholderLocal" : "task.descriptionPlaceholder")}
      disabled={loading}
      fullWidth
      multiline
      {...(split ? { rows: 8 } : { minRows: 4, maxRows: 12 })}
      sx={{
        mb: '0 !important',
        ...(split ? { height: '100%' } : {}),
        '& .MuiOutlinedInput-root': {
          fontSize: '0.875rem',
          lineHeight: 1.6,
          ...(split ? { height: '100%', alignItems: 'stretch' } : {}),
        },
        ...(split ? { '& textarea': { height: '100% !important', overflowY: 'auto !important' } } : {}),
      }}
    />
  )

  const renderPreview = ({ split }) => (
    <div
      ref={split ? previewRef : undefined}
      data-slot="task-description-preview"
      className={`${split ? "h-full" : "min-h-[116px] max-h-[320px]"} overflow-y-auto rounded border border-border bg-background/60 px-3.5 py-2.5 dark:border-white/15 dark:bg-white/[0.02] ${
        dragOver && !split ? "ring-2 ring-blue-500/60" : ""
      }`}
    >
      {String(data?.des ?? "").trim() ? (
        <MarkdownContent text={data.des} boardId={uploadsEnabled ? boardId : undefined} sourceLines={split} />
      ) : (
        <Typography variant="body2" color="text.disabled">
          {t("task.descriptionEmptyPreview")}
        </Typography>
      )}
    </div>
  )

  return (
    <>
      <DialogContent sx={{ '& .MuiTextField-root': { mb: 2 } }}>
        {restored && (
          <div
            data-slot="task-draft-restored"
            role="status"
            className={`mb-3 flex flex-wrap items-center gap-x-3 gap-y-1 rounded-md border px-3 py-2 text-sm ${
              restored.conflicts.length
                ? "border-amber-300 bg-amber-50 text-amber-900 dark:border-amber-400/40 dark:bg-amber-400/10 dark:text-amber-200"
                : "border-blue-200 bg-blue-50 text-blue-900 dark:border-blue-400/40 dark:bg-blue-400/10 dark:text-blue-100"
            }`}
          >
            <span className="min-w-0 flex-1">
              {t(restored.conflicts.length ? "task.draft.restoredConflict" : "task.draft.restored", {
                time: createdAtParts(new Date(restored.savedAt).toISOString())?.full || "",
                fields: restored.conflicts.map((f) => t(DRAFT_FIELD_LABELS[f] || f)).join(t("task.draft.joiner")),
              })}
            </span>
            <button
              type="button"
              onClick={discardDraft}
              disabled={loading}
              className="shrink-0 rounded px-2 py-0.5 text-sm font-medium underline-offset-2 hover:underline"
            >
              {t(restored.conflicts.length ? "task.draft.useLatest" : "task.draft.discard")}
            </button>
          </div>
        )}
        {!supportsIssueIdEdit && task?.issueId && (
          <div className="mb-2 flex items-center gap-2 text-xs text-muted-foreground">
            {issueHref ? (
              <a
                href={issueHref}
                target="_blank"
                rel="noopener noreferrer"
                className="font-mono text-blue-600 underline-offset-2 hover:underline dark:text-[#58a6ff]"
              >
                {task.issueId}
              </a>
            ) : (
              <span className="font-mono">{task.issueId}</span>
            )}
          </div>
        )}
        <TextField
          label={t("task.title")}
          variant="standard"
          value={data?.title || ""}
          disabled={loading}
          onChange={(e) => setData(d => ({ ...d, title: e.target.value }))}
          fullWidth
          autoFocus
        />
        {supportsIssueIdEdit && (
          <TextField
            label={t("task.jiraId")}
            variant="standard"
            defaultValue={data?.issueId || ""}
            onChange={(e) => setData(d => ({ ...d, issueId: e.target.value }))}
            disabled={loading}
            fullWidth
          />
        )}
        <Box
          data-slot="task-description-editor"
          sx={{ mb: 2.5 }}
          onDragOver={handleDragOver}
          onDragLeave={() => setDragOver(false)}
          onDrop={handleDrop}
        >
          <div className="mb-1.5 flex items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <Typography variant="caption" color="text.secondary" component="label" htmlFor="task-description-input">
                {t("task.description")}
              </Typography>
              {uploadingCount > 0 && (
                <span className="inline-flex items-center gap-1 text-xs text-muted-foreground">
                  <CircularProgress size={12} />
                  {t("task.uploadingImage")}
                </span>
              )}
            </div>
            <div className="flex items-center gap-1.5">
              {uploadsEnabled && (
                <>
                  <input
                    ref={fileInputRef}
                    type="file"
                    accept="image/png,image/jpeg,image/webp,image/gif"
                    multiple
                    className="hidden"
                    onChange={(e) => {
                      const files = e.target.files
                      if (files?.length) {
                        showEditor()
                        handleUploadFiles(files)
                      }
                      e.target.value = ""
                    }}
                  />
                  <Tooltip title={t("task.uploadImageHint")}>
                    <span>
                      <IconButton
                        size="small"
                        disabled={loading}
                        aria-label={t("task.uploadImage")}
                        onClick={() => fileInputRef.current?.click()}
                        sx={{ p: 0.5 }}
                      >
                        <UploadImageIcon sx={{ fontSize: 18 }} />
                      </IconButton>
                    </span>
                  </Tooltip>
                </>
              )}
              <div
                role="tablist"
                aria-label={t("task.description")}
                className="inline-flex rounded-md border border-border bg-muted/60 p-0.5 text-xs dark:border-white/15 dark:bg-white/[0.04]"
              >
                {DESCRIPTION_MODES.filter((mode) => mode !== "split" || wide).map((mode) => (
                  <button
                    key={mode}
                    type="button"
                    role="tab"
                    aria-selected={desTab === mode}
                    data-mode={mode}
                    onClick={() => setDesTab(mode)}
                    className={`rounded px-2.5 py-0.5 font-medium transition-colors ${
                      desTab === mode
                        ? "bg-background text-foreground shadow-2xs dark:bg-white/12 dark:text-white"
                        : "text-muted-foreground hover:text-foreground"
                    }`}
                  >
                    {t(DESCRIPTION_MODE_LABELS[mode])}
                  </button>
                ))}
              </div>
            </div>
          </div>

          {desTab === "split" ? (
            <div data-slot="task-description-split" className="grid grid-cols-2 gap-3" style={{ height: SPLIT_HEIGHT }}>
              <div className={`min-h-0 ${dragOver ? "rounded ring-2 ring-blue-500/60" : ""}`}>
                {renderEditor({ split: true })}
              </div>
              {renderPreview({ split: true })}
            </div>
          ) : desTab === "write" ? (
            <div className={dragOver ? "rounded ring-2 ring-blue-500/60" : undefined}>
              {renderEditor({ split: false })}
            </div>
          ) : (
            renderPreview({ split: false })
          )}
        </Box>
        {showPriority && (
          <FormControl variant="standard" fullWidth sx={{ mb: 2 }}>
            <InputLabel>{t("task.priority")}</InputLabel>
            <Select
              label={t("task.priority")}
              value={data?.priority || ""}
              onChange={(e) => setData(d => ({ ...d, priority: e.target.value }))}
              disabled={loading}
            >
              <MenuItem value="high">{t("priority.high")}</MenuItem>
              <MenuItem value="medium">{t("priority.medium")}</MenuItem>
              <MenuItem value="low">{t("priority.low")}</MenuItem>
            </Select>
          </FormControl>
        )}
        {multiAssignee ? (
          <Box data-slot="task-assignees-editor" sx={{ mb: 2.5 }}>
            <Typography variant="caption" color="text.secondary" component="label" htmlFor="task-assignees-input" sx={{ display: 'block', mb: 0.75 }}>
              {t("github.task.assignees")}
            </Typography>
            <div className="flex flex-wrap items-center gap-1.5 rounded-md border border-border bg-background px-2.5 py-1.5 focus-within:ring-2 focus-within:ring-ring/40 dark:border-white/15 dark:bg-white/[0.03]">
              {selectedAssignees.map((login) => (
                <span
                  key={login}
                  data-slot="assignee-chip"
                  className="inline-flex items-center gap-1 rounded-full border border-border bg-muted/70 px-2 py-0.5 text-xs text-foreground dark:border-white/15 dark:bg-white/10"
                >
                  <span>{login}</span>
                  {!loading && (
                    <button
                      type="button"
                      onClick={() => removeAssignee(login)}
                      aria-label={t("list.remove")}
                      className="flex size-3.5 items-center justify-center rounded-full text-muted-foreground hover:text-foreground"
                    >
                      <CloseIcon sx={{ fontSize: 11 }} />
                    </button>
                  )}
                </span>
              ))}
              <input
                id="task-assignees-input"
                type="text"
                value={assigneeInput}
                disabled={loading}
                onChange={(e) => setAssigneeInput(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === "Enter" && !e.nativeEvent.isComposing) {
                    e.preventDefault()
                    if (assigneeInput.trim()) {
                      addAssignee(assigneeInput)
                      setAssigneeInput("")
                    }
                  } else if (e.key === "Backspace" && !assigneeInput && selectedAssignees.length) {
                    removeAssignee(selectedAssignees[selectedAssignees.length - 1])
                  }
                }}
                placeholder={t("github.task.assigneesPlaceholder")}
                className="min-w-[160px] flex-1 bg-transparent text-sm text-foreground outline-none placeholder:text-muted-foreground"
              />
            </div>
            {assigneeSuggestions.length > 0 && (
              <div className="mt-2 flex flex-wrap items-center gap-1.5">
                {assigneeSuggestions.map((login) => (
                  <button
                    key={login}
                    type="button"
                    disabled={loading}
                    onClick={() => {
                      addAssignee(login)
                      setAssigneeInput("")
                    }}
                    className="rounded-full border border-border bg-muted/40 px-2 py-0.5 text-xs text-muted-foreground transition-colors hover:bg-muted hover:text-foreground dark:border-white/15 dark:bg-white/[0.04] dark:hover:bg-white/10"
                  >
                    + {login}
                  </button>
                ))}
              </div>
            )}
          </Box>
        ) : (
          <FormControl variant="standard" fullWidth sx={{ mb: 2.5 }}>
            <InputLabel shrink>{t("task.assignee")}</InputLabel>
            <Select
              label={t("task.assignee")}
              value={data?.assignee || ""}
              onChange={(e) => setData(d => ({ ...d, assignee: e.target.value }))}
              disabled={loading}
              displayEmpty
              renderValue={(value) => value || <Box component="span" sx={{ color: 'text.disabled' }}>{t("task.unassigned")}</Box>}
            >
              {/* Lets a task go back to nobody, e.g. back in Todo waiting for someone to pick it up. */}
              <MenuItem value="">
                <em>{t("task.unassigned")}</em>
              </MenuItem>
              {/* Keep a current assignee who is no longer in the users sheet selectable. */}
              {(data?.assignee && !users.includes(data.assignee) ? [...users, data.assignee] : users).map(name => (
                <MenuItem key={name} value={name}>
                  {name}
                </MenuItem>
              ))}
            </Select>
          </FormControl>
        )}
        <Box data-slot="task-labels-editor" sx={{ mb: 1 }}>
          <Typography variant="caption" color="text.secondary" component="label" htmlFor="task-labels-input" sx={{ display: 'block', mb: 0.75 }}>
            {t("task.labels")}
          </Typography>
          <div className="flex flex-wrap items-center gap-1.5 rounded-md border border-border bg-background px-2.5 py-1.5 focus-within:ring-2 focus-within:ring-ring/40 dark:border-white/15 dark:bg-white/[0.03]">
            {selectedLabels.map((label) => (
              <LabelBadge
                key={label}
                name={label}
                boardLabels={boardLabels}
                size="md"
                onRemove={loading ? undefined : removeLabel}
              />
            ))}
            <input
              id="task-labels-input"
              type="text"
              value={labelInput}
              disabled={loading}
              onChange={(e) => {
                const value = e.target.value
                if (!isGithub && value.includes(",")) {
                  const parts = value.split(",")
                  const tail = parts.pop() ?? ""
                  addLabelsFromText(parts.join(","))
                  setLabelInput(tail)
                } else {
                  setLabelInput(value)
                }
              }}
              onKeyDown={(e) => {
                if (e.key === "Enter" && !e.nativeEvent.isComposing) {
                  e.preventDefault()
                  if (labelInput.trim()) {
                    addLabelsFromText(labelInput)
                    setLabelInput("")
                  }
                } else if (e.key === "Backspace" && !labelInput && selectedLabels.length) {
                  removeLabel(selectedLabels[selectedLabels.length - 1])
                }
              }}
              placeholder={t("task.labelsPlaceholder")}
              className="min-w-[140px] flex-1 bg-transparent text-sm text-foreground outline-none placeholder:text-muted-foreground"
            />
          </div>
          {suggestions.length > 0 && (
            <div className="mt-2 flex flex-wrap items-center gap-1.5">
              {suggestions.map((name) => (
                <LabelBadge
                  key={name}
                  name={name}
                  boardLabels={boardLabels}
                  size="sm"
                  onClick={loading ? undefined : () => {
                    addLabelsFromText(name)
                    setLabelInput("")
                  }}
                />
              ))}
            </div>
          )}
        </Box>
        {task?.id && timeParts.length > 0 && (
          <div className="mt-3 flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-muted-foreground">
            {timeParts.map((part, i) => (
              <React.Fragment key={i}>
                {i > 0 && <span aria-hidden="true">·</span>}
                {part}
              </React.Fragment>
            ))}
          </div>
        )}
      </DialogContent>
      <DialogFooter>
        {task?.id &&
          <MuiButton
            color="error"
            onClick={() =>
              setAlert({
                title: t(isGithub ? "github.task.close" : "task.delete"),
                content: t(isGithub ? "github.task.closeConfirm" : "task.deleteConfirm"),
                handleAgree: (callback) => (callback?.(), setLoading(true), onDel(task?.id, handleCallback))
              })
            }
            disabled={loading}
            sx={{ textTransform: 'none', ml: -1, minWidth: 0 }}
          >
            {t(isGithub ? "github.task.close" : "task.delete")}
          </MuiButton>
        }
        <MuiButton
          variant="contained"
          onClick={handleSubmit}
          disabled={loading || uploadingCount > 0}
          sx={{ textTransform: 'none', ml: 'auto' }}
        >
          {t("task.ok")}
        </MuiButton>
      </DialogFooter>
    </>
  )
}
