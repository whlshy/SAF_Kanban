import React from 'react'
import {
  Box,
  Button,
  CircularProgress,
  DialogContent,
  FormControl,
  InputLabel,
  MenuItem,
  Select,
  TextField,
  Typography,
} from '@mui/material'
import { FileDownloadOutlined as ExportIcon, ContentCopy as CopyIcon } from '@mui/icons-material'
import { useQueryClient } from '@tanstack/react-query'
import { message } from '@/lib/notify'

import { useAlertStore, useDialogStore } from '@/store'
import { boardPlaceholderTitle, boardTitle, normalizeBoardField, useBoards } from '@/store/boards'
import { t, useT } from '@/i18n'
import { DialogFooter } from '@/components/elements/dialog/Dialog'
import ListEditor, { rowNames, rowRenames, toRows } from '@/components/elements/ListEditor'
import LabelListEditor, { labelRowDefs, labelRowRenames, toLabelRows } from '@/components/elements/LabelListEditor'
import GithubColumnsEditor, { githubColumnRowsToDefs, toGithubColumnRows } from '@/components/elements/GithubColumnsEditor'
import { createBoardSource } from '@/data'
import { localAvailable } from '@/data/localApi'
import { createGitHubSource } from '@/data/githubSource'
import {
  clampClosedLimit,
  DEFAULT_CLOSED_LIMIT,
  DEFAULT_SORT_BY,
  getStatusLabels,
  GITHUB_SORT_OPTIONS,
  normalizeGithubRepoInput,
  parseGithubRepo,
} from '@/data/githubFormat'
import { exportLocalBoard } from './BoardTransfer'
import { offerUndo } from './DeletedBoardsDialog'
import { sheetTimeToIso } from '@/lib/createdAt'
import { hashLabelColor, normalizeLabelDefs, taskLabels } from '@/lib/labels'
import { ScriptVersionStatus } from '@/components/content/ScriptUpdateNotice'

export const SETTING_FIELDS = [
  { field: "title", labelKey: "field.title" },
  { field: "sheetId", labelKey: "field.sheetId", hintKey: "field.sheetId.hint", autoFocus: true },
  { field: "scriptId", labelKey: "field.scriptId", hintKey: "field.scriptId.hint" },
  { field: "userKey", labelKey: "field.userKey" },
  { field: "jiraLink", labelKey: "field.jiraLink", hintKey: "field.jiraLink.hint" },
]

// A local board has no Sheet or Script to point at; its columns, assignees
// and preset labels are edited here instead of in a Sheet.
const LOCAL_FIELDS = ["title", "jiraLink"]

function countLabelUsage(tasks = [], { allowCommas = false } = {}) {
  const counts = {}
  for (const task of tasks || []) {
    for (const label of taskLabels(task, { allowCommas })) {
      const key = label.toLowerCase()
      counts[key] = (counts[key] || 0) + 1
    }
  }
  return counts
}

// Include any label currently present on tasks even if it wasn't yet listed in
// the board's preset definitions (e.g. a Google Sheet upgraded from v6).
function mergeTaskLabels(defs = [], tasks = [], { allowCommas = false } = {}) {
  const merged = normalizeLabelDefs(defs, { allowCommas })
  const seen = new Set(merged.map((def) => def.name.toLowerCase()))
  for (const task of tasks || []) {
    for (const label of taskLabels(task, { allowCommas })) {
      const key = label.toLowerCase()
      if (seen.has(key)) continue
      seen.add(key)
      merged.push({ name: label, color: hashLabelColor(label) })
    }
  }
  return merged
}

const SettingDialog = ({ closeDialog }) => {
  const { currentBoard, updateCurrentBoard, deleteBoard, addBoard, restoreBoard } = useBoards()
  const { setAlert } = useAlertStore()
  const queryClient = useQueryClient()
  const tHook = useT()
  const formId = React.useId()
  const isLocal = currentBoard?.type === "local"
  const isGithub = currentBoard?.type === "github"
  const shownFields = SETTING_FIELDS.filter(({ field }) => !isLocal || LOCAL_FIELDS.includes(field))

  // Edits stay in the dialog until Confirm; Cancel, ✕ and Esc discard them.
  const [fields, setFields] = React.useState(() =>
    Object.fromEntries(SETTING_FIELDS.map(({ field }) => [field, currentBoard?.[field] || ""])))
  const [columns, setColumns] = React.useState(() => toRows(currentBoard?.columns))
  const [users, setUsers] = React.useState(() => toRows(currentBoard?.users))

  // GitHub board specific form state.
  const [ghRepo, setGhRepo] = React.useState(() =>
    currentBoard?.owner && currentBoard?.repo ? `${currentBoard.owner}/${currentBoard.repo}` : ""
  )
  const [ghToken, setGhToken] = React.useState(() => currentBoard?.token || "")
  const [ghColumns, setGhColumns] = React.useState(() => toGithubColumnRows(currentBoard?.columns))
  const [ghClosedLimit, setGhClosedLimit] = React.useState(() => String(currentBoard?.closedLimit ?? DEFAULT_CLOSED_LIMIT))
  const [ghSortBy, setGhSortBy] = React.useState(() => currentBoard?.sortBy || DEFAULT_SORT_BY)
  const [testing, setTesting] = React.useState(false)
  const [testResult, setTestResult] = React.useState(null)

  const initialSource = React.useMemo(() => createBoardSource(currentBoard), [currentBoard])
  const cachedTasks = currentBoard && initialSource
    ? (queryClient.getQueryData(["board", currentBoard.id, initialSource.type, initialSource.key, "tasks"]) || [])
    : []
  const cachedLabels = isLocal
    ? (currentBoard?.labels || [])
    : (currentBoard && initialSource
        ? (queryClient.getQueryData(["board", currentBoard.id, initialSource.type, initialSource.key, "labels"]) || [])
        : [])

  const initialMergedLabels = React.useMemo(
    () => (isGithub ? normalizeLabelDefs(cachedLabels, { allowCommas: true }) : mergeTaskLabels(cachedLabels, cachedTasks)),
    // Computed once when the dialog mounts for this board.
    // eslint-disable-next-line react-hooks/exhaustive-deps
    []
  )
  const [labels, setLabels] = React.useState(() => toLabelRows(initialMergedLabels))
  const [savedLabels, setSavedLabels] = React.useState(() => normalizeLabelDefs(cachedLabels, { allowCommas: isGithub }))
  const [usedCounts, setUsedCounts] = React.useState(() => countLabelUsage(cachedTasks, { allowCommas: isGithub }))
  const labelsTouchedRef = React.useRef(false)
  const [saving, setSaving] = React.useState(false)

  const parsedGhRepo = React.useMemo(() => parseGithubRepo(ghRepo), [ghRepo])
  const ghStatusLabels = React.useMemo(
    () => (isGithub ? getStatusLabels(githubColumnRowsToDefs(ghColumns)) : []),
    [isGithub, ghColumns]
  )
  const isGhReadOnly = isGithub && !ghToken.trim()

  const canEditSheetLabels = !isLocal && !isGithub && Boolean(fields.sheetId && fields.scriptId)
  const canEditGithubLabels = isGithub && Boolean(parsedGhRepo) && !isGhReadOnly
  const showLabelsEditor = isLocal || canEditSheetLabels || (isGithub && Boolean(parsedGhRepo))

  // Refresh latest labels & task usage counts on open when cache might be cold.
  React.useEffect(() => {
    if (!currentBoard) return
    const source = createBoardSource(currentBoard)
    if (!source?.ready) return
    let cancelled = false
    Promise.all([
      source.loadLabels ? source.loadLabels().catch(() => null) : Promise.resolve(null),
      source.loadTasks ? source.loadTasks().catch(() => null) : Promise.resolve(null),
    ]).then(([freshLabels, freshTasks]) => {
      if (cancelled) return
      if (freshTasks) setUsedCounts(countLabelUsage(freshTasks, { allowCommas: isGithub }))
      if (freshLabels && !labelsTouchedRef.current) {
        const normalized = normalizeLabelDefs(freshLabels, { allowCommas: isGithub })
        setSavedLabels(normalized)
        setLabels(toLabelRows(isGithub ? normalized : mergeTaskLabels(normalized, freshTasks || cachedTasks)))
      }
    })
    return () => { cancelled = true }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [currentBoard?.id])

  const handleLabelsChange = (nextRows) => {
    labelsTouchedRef.current = true
    setLabels(nextRows)
  }

  const showError = (error) => message.error(error?.userMessage || tHook("common.apiError"), 8)

  const handleDelete = () => setAlert({
    title: tHook("board.delete"),
    content: tHook(
      isLocal ? "board.deleteConfirm.local" : isGithub ? "github.deleteBoardConfirm" : "board.deleteConfirm",
      { name: boardTitle(currentBoard) }
    ),
    handleAgree: async (callback) => {
      callback?.()
      try {
        const deleted = await deleteBoard(currentBoard.id)
        closeDialog?.()
        // A local board waits in the trash folder: offer to bring it back.
        if (isLocal) offerUndo(deleted, restoreBoard)
      } catch (error) {
        showError(error)
      }
    },
  })

  const handleTestGithub = async () => {
    if (!parsedGhRepo) return
    setTesting(true)
    setTestResult(null)
    try {
      const source = createGitHubSource(
        {
          owner: parsedGhRepo.owner,
          repo: parsedGhRepo.repo,
          token: ghToken.trim(),
          columns: githubColumnRowsToDefs(ghColumns),
          closedLimit: clampClosedLimit(ghClosedLimit),
          sortBy: ghSortBy,
        },
        { translate: t },
      )
      const info = await source.testConnection()
      if (!info.hasIssues) {
        setTestResult({ severity: "warning", text: tHook("github.testNoIssues", { repo: info.fullName }) })
      } else if (!ghToken.trim() || !info.canPush) {
        setTestResult({ severity: "info", text: tHook("github.testOkReadOnly", { repo: info.fullName }) })
      } else if (info.isPrivate) {
        setTestResult({ severity: "success", text: tHook("github.testOkPrivate", { repo: info.fullName }) })
      } else {
        setTestResult({ severity: "success", text: tHook("github.testOk", { repo: info.fullName }) })
      }
    } catch (error) {
      setTestResult({ severity: "error", text: error?.userMessage || error?.message || tHook("common.apiError") })
    } finally {
      setTesting(false)
    }
  }

  // Desktop app: a Google Sheet board can be copied into a board kept on this
  // computer. The Sheet is only read, and the two go their own ways afterwards.
  const canCopy = localAvailable() && !isLocal && !isGithub && !!currentBoard?.sheetId

  const handleExport = async () => {
    setSaving(true)
    try {
      await exportLocalBoard(currentBoard)
    } catch (error) {
      showError(error)
    }
    setSaving(false)
  }

  const handleCopy = async () => {
    setSaving(true)
    let content
    try {
      const source = createBoardSource(currentBoard)
      const [cols, tasks, loadedUsers, sheetLabels] = await Promise.all([
        source.loadColumns(),
        source.loadTasks(),
        source.loadUsers(),
        source.loadLabels ? source.loadLabels().catch(() => []) : Promise.resolve([]),
      ])
      content = {
        columns: [...new Set(cols.map((name) => String(name).trim()).filter(Boolean))],
        users: loadedUsers,
        labels: normalizeLabelDefs(sheetLabels),
        // Blank rows of the Sheet aren't tasks. Creation and column-move times
        // the Sheet has are kept; without a creation time the copy's time is used.
        tasks: tasks
          .filter((task) => task.id || task.title)
          .map((task) => ({
            ...task,
            createdAt: sheetTimeToIso(task.createdAt),
            movedAt: sheetTimeToIso(task.movedAt),
          })),
      }
    } catch {
      message.error(tHook("copyLocal.unreadable"), 8)
      return setSaving(false)
    }
    try {
      const board = await addBoard({ type: "local", title: boardTitle(currentBoard), jiraLink: currentBoard.jiraLink, ...content })
      message.success(tHook("copyLocal.done", { name: boardTitle(board), count: content.tasks.length }))
      closeDialog?.()
    } catch (error) {
      showError(error)
      setSaving(false)
    }
  }

  const handleConfirm = async (e) => {
    e.preventDefault()

    const nextLabels = labelRowDefs(labels, { allowCommas: isGithub })
    const renamedLabels = labelRowRenames(labels, { allowCommas: isGithub })
    const labelsChanged = labelsTouchedRef.current
      && (JSON.stringify(nextLabels) !== JSON.stringify(savedLabels) || Object.keys(renamedLabels).length > 0)

    if (isGithub) {
      if (!parsedGhRepo) {
        message.error(tHook("field.githubRepo.hint"), 6)
        return
      }
      const nextCols = githubColumnRowsToDefs(ghColumns)
      const nextClosedLimit = clampClosedLimit(ghClosedLimit)
      const patch = {}
      if ((fields.title || "") !== (currentBoard.title || "")) patch.title = fields.title
      if (parsedGhRepo.owner !== currentBoard.owner) patch.owner = parsedGhRepo.owner
      if (parsedGhRepo.repo !== currentBoard.repo) patch.repo = parsedGhRepo.repo
      if (ghToken.trim() !== (currentBoard.token || "")) patch.token = ghToken.trim()
      if (JSON.stringify(nextCols) !== JSON.stringify(currentBoard.columns || [])) patch.columns = nextCols
      if (nextClosedLimit !== (currentBoard.closedLimit ?? DEFAULT_CLOSED_LIMIT)) patch.closedLimit = nextClosedLimit
      if (ghSortBy !== (currentBoard.sortBy || DEFAULT_SORT_BY)) patch.sortBy = ghSortBy

      const saveGhLabels = canEditGithubLabels && labelsChanged
      if (!Object.keys(patch).length && !saveGhLabels) return closeDialog?.()

      setSaving(true)
      try {
        if (saveGhLabels) {
          const ghSource = createBoardSource({
            ...currentBoard,
            ...patch,
            owner: parsedGhRepo.owner,
            repo: parsedGhRepo.repo,
            token: ghToken.trim(),
            columns: nextCols,
          })
          await ghSource.saveLabels(nextLabels, renamedLabels, savedLabels)
        }
        if (Object.keys(patch).length) {
          await updateCurrentBoard(patch)
        }
        queryClient.invalidateQueries({ queryKey: ["board", currentBoard?.id] })
        message.success(tHook("settings.saved"))
        closeDialog?.()
      } catch (error) {
        showError(error)
        setSaving(false)
      }
      return
    }

    // Only changed fields are saved, so confirming untouched settings with no
    // board yet doesn't create an empty one.
    const patch = Object.fromEntries(
      shownFields
        .map(({ field }) => [field, fields[field]])
        .filter(([field, value]) => value !== (currentBoard?.[field] || "")))

    if (isLocal) {
      const same = (rows, saved = []) => JSON.stringify(rowNames(rows)) === JSON.stringify(saved)
      if (!same(columns, currentBoard.columns)) Object.assign(patch, { columns: rowNames(columns), renames: rowRenames(columns) })
      if (!same(users, currentBoard.users)) patch.users = rowNames(users)
      if (labelsChanged) {
        patch.labels = nextLabels
        if (Object.keys(renamedLabels).length) patch.labelRenames = renamedLabels
      }
    }

    const saveSheetLabels = !isLocal && canEditSheetLabels && labelsChanged
    if (!Object.keys(patch).length && !saveSheetLabels) return closeDialog?.()

    setSaving(true)
    try {
      if (Object.keys(patch).length) {
        await updateCurrentBoard(patch)
      }
      if (saveSheetLabels) {
        const sheetSource = createBoardSource({ ...currentBoard, ...fields })
        await sheetSource.saveLabels(nextLabels, renamedLabels)
        queryClient.invalidateQueries({ queryKey: ["board", currentBoard?.id] })
      }
      message.success(tHook("settings.saved"))
      closeDialog?.()
    } catch (error) {
      // E.g. removing a column/label that still has tasks: keep the dialog and its edits.
      showError(error)
      setSaving(false)
    }
  }

  return (
    <DialogContent sx={{ '& .MuiTextField-root': { mb: 2 } }}>
      <form id={formId} onSubmit={handleConfirm}>
        {isGithub ? (
          <>
            <TextField
              label={tHook("field.title")}
              variant="standard"
              placeholder={boardPlaceholderTitle(currentBoard)}
              value={fields.title}
              onChange={(e) => setFields((f) => ({ ...f, title: e.target.value }))}
              disabled={saving}
              fullWidth
            />
            <TextField
              label={tHook("field.githubRepo")}
              variant="standard"
              placeholder="owner/repo"
              helperText={tHook("field.githubRepo.hint")}
              value={ghRepo}
              onChange={(e) => {
                setGhRepo(normalizeGithubRepoInput(e.target.value))
                setTestResult(null)
              }}
              disabled={saving}
              fullWidth
              required
              autoFocus
            />
            <TextField
              label={tHook("field.githubToken")}
              type="password"
              variant="standard"
              helperText={tHook("field.githubToken.hint")}
              value={ghToken}
              onChange={(e) => {
                setGhToken(e.target.value)
                setTestResult(null)
              }}
              autoComplete="off"
              disabled={saving}
              fullWidth
            />
            <Box sx={{ display: 'flex', alignItems: 'center', gap: 1.5, mb: 2, flexWrap: 'wrap' }}>
              <Button
                type="button"
                variant="outlined"
                size="small"
                disabled={!parsedGhRepo || testing || saving}
                onClick={handleTestGithub}
                startIcon={testing ? <CircularProgress size={14} /> : undefined}
                sx={{ textTransform: 'none' }}
              >
                {testing ? tHook("github.testing") : tHook("github.testConnection")}
              </Button>
              {testResult && (
                <Typography
                  variant="caption"
                  color={
                    testResult.severity === "error"
                      ? "error.main"
                      : testResult.severity === "warning"
                        ? "warning.main"
                        : testResult.severity === "success"
                          ? "success.main"
                          : "text.secondary"
                  }
                >
                  {testResult.text}
                </Typography>
              )}
            </Box>
            <GithubColumnsEditor rows={ghColumns} onChange={setGhColumns} disabled={saving} />
            <Box sx={{ display: 'grid', gridTemplateColumns: { xs: '1fr', sm: '1fr 1fr' }, gap: 2, mb: 2 }}>
              <TextField
                label={tHook("field.githubClosedLimit")}
                type="number"
                variant="standard"
                helperText={tHook("field.githubClosedLimit.hint")}
                value={ghClosedLimit}
                onChange={(e) => setGhClosedLimit(e.target.value)}
                inputProps={{ min: 1, max: 200 }}
                disabled={saving}
                fullWidth
              />
              <FormControl variant="standard" fullWidth>
                <InputLabel>{tHook("field.githubSortBy")}</InputLabel>
                <Select
                  value={ghSortBy}
                  onChange={(e) => setGhSortBy(e.target.value)}
                  disabled={saving}
                >
                  {GITHUB_SORT_OPTIONS.map((opt) => (
                    <MenuItem key={opt} value={opt}>{tHook(`github.sort.${opt}`)}</MenuItem>
                  ))}
                </Select>
              </FormControl>
            </Box>
          </>
        ) : (
          shownFields.map(({ field, labelKey, hintKey, autoFocus }) => (
            <React.Fragment key={field}>
            <TextField
              label={tHook(labelKey)}
              variant="standard"
              placeholder={field === "title" ? boardPlaceholderTitle(currentBoard) : undefined}
              helperText={hintKey && tHook(hintKey)}
              value={fields[field]}
              // A pasted URL is reduced to its ID right away, so the field shows what is saved.
              onChange={(e) => {
                const value = normalizeBoardField(field, e.target.value)
                setFields((f) => ({ ...f, [field]: value }))
              }}
              disabled={saving}
              fullWidth
              autoFocus={autoFocus}
            />
            {/* The version of the deployment that is saved, not of an ID being typed. */}
            {field === "scriptId" && !isLocal && !isGithub && currentBoard?.scriptId && fields.scriptId === currentBoard.scriptId && (
              <ScriptVersionStatus board={currentBoard} source={initialSource} />
            )}
            </React.Fragment>
          ))
        )}
        {isLocal && (
          <>
            <ListEditor
              label={tHook("settings.columns")}
              hint={tHook("settings.columns.hint")}
              rows={columns}
              onChange={setColumns}
              addLabel={tHook("settings.columns.add")}
              disabled={saving}
            />
            <ListEditor
              label={tHook("settings.users")}
              hint={tHook("settings.users.hint")}
              rows={users}
              onChange={setUsers}
              addLabel={tHook("settings.users.add")}
              disabled={saving}
            />
          </>
        )}
        {showLabelsEditor && (
          <LabelListEditor
            label={tHook("settings.labels")}
            hint={tHook(
              isLocal
                ? "settings.labels.hint"
                : isGithub
                  ? (isGhReadOnly ? "github.labels.readOnlyHint" : "github.labels.hint")
                  : "settings.labels.hint.sheet"
            )}
            rows={labels}
            onChange={handleLabelsChange}
            addLabel={tHook("settings.labels.add")}
            disabled={saving || isGhReadOnly}
            usedCounts={usedCounts}
            reorderable={!isGithub}
            allowHex={isGithub}
            allowCommas={isGithub}
            reservedLabels={ghStatusLabels}
          />
        )}
      </form>
      {(isLocal || canCopy) && (
        <Box data-slot="board-copy" sx={{ mt: 1 }}>
          <Button
            variant="outlined"
            size="small"
            startIcon={isLocal ? <ExportIcon /> : <CopyIcon />}
            onClick={isLocal ? handleExport : handleCopy}
            disabled={saving}
            sx={{ textTransform: 'none' }}
          >
            {tHook(isLocal ? "exportLocal.button" : "copyLocal.button")}
          </Button>
          <Typography variant="caption" color="text.secondary" component="div" sx={{ mt: 0.5 }}>
            {tHook(isLocal ? "exportLocal.hint" : "copyLocal.hint")}
          </Typography>
        </Box>
      )}
      <DialogFooter>
        {currentBoard && (
          <Button color="error" onClick={handleDelete} disabled={saving} sx={{ textTransform: 'none', ml: -1, minWidth: 0 }}>
            {tHook("board.delete")}
          </Button>
        )}
        {/* Outside the form in the page (footer), so it names the form to submit. */}
        <Button type="submit" form={formId} variant="contained" disabled={saving || (isGithub && !parsedGhRepo)} sx={{ textTransform: 'none', ml: 'auto' }}>
          {tHook("common.confirm")}
        </Button>
      </DialogFooter>
    </DialogContent>
  )
}

export function useOpenSettings() {
  const { setDialog } = useDialogStore()

  return React.useCallback(() => setDialog({
    title: t("settings.title"),
    open: true, fullWidth: true, maxWidth: "sm", content: <SettingDialog />
  }), [setDialog])
}
