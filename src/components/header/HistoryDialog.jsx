import React from 'react'
import { Box, Button, Chip, CircularProgress, DialogContent, IconButton, InputAdornment, Link, TextField, Tooltip, Typography } from '@mui/material'
import { Search as SearchIcon, Replay as ReplayIcon, RestoreFromTrash as RestoreIcon } from '@mui/icons-material'
import { message } from '@/lib/notify'

import { useBoardSource } from '@/data/useBoardData'
import { dialogAtom, PriorityBadge } from '@/components/content/Home'
import { LabelBadge } from '@/components/content/LabelBadge'
import { PRIORITIES, taskAssignees } from '@/lib/filter'
import { resolveIssueUrl } from '@/lib/issueUrl'
import { taskLabels } from '@/lib/labels'
import { markdownToPlainText } from '@/lib/markdown'
import { langAtom, useT } from '@/i18n'
import { filterHistory } from '@/lib/history'
import { createdAtParts } from '@/lib/createdAt'
import { useBoards } from '@/store/boards'
import { useAtomValue, useSetAtom } from 'jotai'
import { useQueryClient } from '@tanstack/react-query'

const PAGE_SIZE = 50

const UPDATE_SCRIPT_URL = {
  "zh-TW": "https://github.com/whlshy/SAF_Kanban/blob/main/README.md#更新-apps-script",
  en: "https://github.com/whlshy/SAF_Kanban/blob/main/README.en.md#update-the-apps-script",
}

export default function HistoryDialog({ closeDialog }) {
  const { currentBoard } = useBoards()
  const lang = useAtomValue(langAtom)
  const setTaskDialog = useSetAtom(dialogAtom)
  const queryClient = useQueryClient()
  const t = useT()
  const [state, setState] = React.useState({ status: "loading", records: [] })
  const [boardLabels, setBoardLabels] = React.useState(() => currentBoard?.labels || [])
  const [query, setQuery] = React.useState("")
  const [limit, setLimit] = React.useState(PAGE_SIZE)
  const [restoringKey, setRestoringKey] = React.useState(null)
  const deferredQuery = React.useDeferredValue(query)

  const source = useBoardSource(currentBoard)
  const isGithub = currentBoard?.type === "github"
  const readOnly = Boolean(source?.readOnly)
  const canRestore = typeof source?.restoreTask === "function" && !readOnly
  const showRecreate = !isGithub

  // Loaded each time the dialog opens. A board without a history yet (older
  // Apps Script, or nothing deleted) is an expected state, not an error toast.
  const load = React.useCallback(() => {
    setState({ status: "loading", records: [] })
    Promise.resolve(source?.loadHistory())
      .catch(() => null)
      .then((result) => setState(result || { status: "error", records: [] }))
    if (source?.loadLabels) {
      Promise.resolve(source.loadLabels())
        .catch(() => currentBoard?.labels || [])
        .then((defs) => setBoardLabels(defs || []))
    }
  }, [source, currentBoard?.labels])

  React.useEffect(() => { load() }, [load])
  React.useEffect(() => { setLimit(PAGE_SIZE) }, [deferredQuery])

  const matches = React.useMemo(() => filterHistory(state.records, deferredQuery), [state.records, deferredQuery])
  const shown = matches.slice(0, limit)

  // Open the usual "Create task" dialog filled with the deleted task's values;
  // saving creates a new task (new ID) in the first column. history is untouched.
  const recreate = (record) => {
    closeDialog?.()
    setTaskDialog({
      open: true,
      task: {
        id: null,
        title: record.title,
        issueId: record.issueId,
        des: record.des,
        column: "",
        priority: PRIORITIES.includes(record.priority) ? record.priority : "high",
        assignee: record.assignee,
        labels: taskLabels(record, { allowCommas: isGithub }),
      },
    })
  }

  // Local boards & GitHub boards: restore a deleted task or reopen a closed issue.
  const restore = async (record) => {
    if (!canRestore || restoringKey) return
    const key = `${record.row}-${record.id}`
    setRestoringKey(key)
    try {
      let restored
      let fallbackColumn = ""
      try {
        restored = await source.restoreTask(record.id)
      } catch (error) {
        const firstColumn = typeof currentBoard?.columns?.[0] === "string"
          ? currentBoard.columns[0]
          : currentBoard?.columns?.[0]?.name
        if (error?.code === "COLUMN_GONE" && firstColumn) {
          restored = await source.restoreTask(record.id, { column: firstColumn })
          fallbackColumn = firstColumn
        } else {
          throw error
        }
      }
      setState((prev) => ({
        ...prev,
        records: prev.records.filter((item) => item.row !== record.row || item.id !== record.id),
      }))
      queryClient.invalidateQueries({ queryKey: ["board", currentBoard?.id] })
      if (isGithub) {
        message.success(t("github.history.reopened", { column: restored?.column || record.column }))
      } else if (fallbackColumn) {
        message.success(t("history.restoredToColumn", { oldColumn: record.column, column: fallbackColumn }))
      } else {
        message.success(t("history.restored", { column: restored?.column || record.column }))
      }
    } catch (error) {
      message.error(error?.userMessage || t("common.apiError"), 8)
    } finally {
      setRestoringKey(null)
    }
  }
  const searching = !!deferredQuery.trim()

  return (
    <DialogContent sx={{ minHeight: 320 }}>
      <TextField
        size="small"
        fullWidth
        autoFocus
        placeholder={t(isGithub ? "github.history.search" : "history.search")}
        value={query}
        onChange={(e) => setQuery(e.target.value)}
        disabled={state.status !== "ready" || !state.records.length}
        InputProps={{ startAdornment: <InputAdornment position="start"><SearchIcon fontSize="small" /></InputAdornment> }}
      />

      {state.status === "loading" && (
        <Box className="flex items-center justify-center gap-2" sx={{ py: 6, color: 'text.secondary' }}>
          <CircularProgress size={18} /> {t("history.loading")}
        </Box>
      )}

      {state.status === "error" && (
        <Box sx={{ py: 6, textAlign: 'center' }}>
          <Typography color="error" sx={{ mb: 1 }}>{t("history.error")}</Typography>
          <Button onClick={load} sx={{ textTransform: 'none' }}>{t("history.retry")}</Button>
        </Box>
      )}

      {state.status === "missing" && (
        <Box sx={{ py: 6, textAlign: 'center' }}>
          <Typography color="text.secondary" sx={{ mb: 1 }}>{t("history.missing")}</Typography>
          <Link href={UPDATE_SCRIPT_URL[lang] || UPDATE_SCRIPT_URL.en} target="_blank" rel="noopener noreferrer">
            {t("history.missingLink")}
          </Link>
        </Box>
      )}

      {state.status === "ready" && (
        <>
          <Typography variant="body2" color="text.secondary" sx={{ mt: 1.5, mb: 0.5 }}>
            {searching
              ? t(isGithub ? "github.history.found" : "history.found", { count: matches.length })
              : t(isGithub ? "github.history.total" : "history.total", { count: state.records.length })}
          </Typography>

          {!matches.length && (
            <Typography color="text.secondary" sx={{ py: 6, textAlign: 'center' }}>
              {searching ? t("history.noMatch") : t(isGithub ? "github.history.empty" : "history.empty")}
            </Typography>
          )}

          {shown.map((record) => {
            const rowKey = `${record.row}-${record.id}`
            const recordLabels = taskLabels(record, { allowCommas: isGithub })
            const assignees = taskAssignees(record)
            const issueHref = resolveIssueUrl(record, currentBoard)
            const reasonKey = record.stateReason === "not_planned" ? "not_planned" : "completed"
            return (
              <Box
                key={rowKey}
                data-testid="history-row"
                sx={{ py: 1.25, borderBottom: 1, borderColor: 'divider' }}
              >
                {/* The title takes the rest of the line; when less than 12em is left
                    (phones), priority/reason and time move below it instead of squeezing it. */}
                <Box className="flex flex-wrap items-center gap-x-2 gap-y-0.5">
                  <Typography sx={{ fontWeight: 500, flex: '1 1 12em', minWidth: 0, wordBreak: 'break-word' }}>
                    {record.title}
                  </Typography>
                  <Box className="flex items-center gap-2">
                    {isGithub ? (
                      <Chip
                        size="small"
                        variant="outlined"
                        color={reasonKey === "not_planned" ? "default" : "secondary"}
                        label={t(`github.history.reason.${reasonKey}`)}
                        sx={{ height: 20, fontSize: '0.6875rem' }}
                      />
                    ) : (
                      record.priority && <PriorityBadge priority={record.priority} />
                    )}
                    <Typography variant="caption" color="text.secondary" sx={{ whiteSpace: 'nowrap', fontVariantNumeric: 'tabular-nums' }}>
                      {record.deletedAt ? (isGithub ? createdAtParts(record.deletedAt).full || record.deletedAt : record.deletedAt) : t("history.noTime")}
                    </Typography>
                  </Box>
                </Box>
                {recordLabels.length > 0 && (
                  <Box className="mt-1.5 flex flex-wrap items-center gap-1">
                    {recordLabels.map((label) => (
                      <LabelBadge key={label} name={label} boardLabels={boardLabels} size="sm" />
                    ))}
                  </Box>
                )}
                <Box className="flex items-center gap-2" sx={{ mt: 0.25 }}>
                  <Typography variant="caption" color="text.secondary" component="div" sx={{ flex: 1, minWidth: 0 }}>
                    {[
                      record.issueId && (issueHref
                        ? <Link key="issue" href={issueHref} target="_blank" rel="noopener noreferrer">{record.issueId}</Link>
                        : <span key="issue">{record.issueId}</span>),
                      !isGithub && record.column && <span key="column">{t("history.column", { name: record.column })}</span>,
                      assignees.length > 0 && <span key="assignee">{assignees.join(", ")}</span>,
                      record.createdAt && <span key="created">{t("task.createdAt", { time: createdAtParts(record.createdAt).full })}</span>,
                    ].filter(Boolean).map((part, i) => (
                      <React.Fragment key={i}>
                        {i > 0 && " · "}
                        <span className="inline-block max-w-full break-words">{part}</span>
                      </React.Fragment>
                    ))}
                  </Typography>
                  <Box className="flex items-center gap-0.5" sx={{ flexShrink: 0, my: -0.5 }}>
                    {typeof source?.restoreTask === "function" && (
                      <Tooltip title={readOnly ? t("github.readOnlyTooltip") : t(isGithub ? "github.history.reopenHint" : "history.restoreHint")}>
                        <span>
                          <IconButton
                            size="small"
                            color="primary"
                            onClick={() => restore(record)}
                            disabled={!!restoringKey || readOnly}
                            aria-label={t(isGithub ? "github.history.reopen" : "history.restore")}
                            data-testid="history-restore"
                          >
                            <RestoreIcon fontSize="small" />
                          </IconButton>
                        </span>
                      </Tooltip>
                    )}
                    {showRecreate && (
                      <Tooltip title={t("history.recreateHint")}>
                        <span>
                          <IconButton
                            size="small"
                            color={canRestore ? "default" : "primary"}
                            onClick={() => recreate(record)}
                            disabled={!!restoringKey}
                            aria-label={t("history.recreate")}
                          >
                            <ReplayIcon fontSize="small" />
                          </IconButton>
                        </span>
                      </Tooltip>
                    )}
                  </Box>
                </Box>
                {record.des && (
                  <Typography
                    variant="body2"
                    color="text.secondary"
                    sx={{ mt: 0.75, overflow: 'hidden', display: '-webkit-box', WebkitLineClamp: 2, WebkitBoxOrient: 'vertical' }}
                  >
                    {markdownToPlainText(record.des) || record.des}
                  </Typography>
                )}
              </Box>
            )
          })}

          {matches.length > limit && (
            <Box sx={{ pt: 2, textAlign: 'center' }}>
              <Button onClick={() => setLimit((n) => n + PAGE_SIZE)} sx={{ textTransform: 'none' }}>
                {t("history.more", { count: matches.length - limit })}
              </Button>
            </Box>
          )}
        </>
      )}
    </DialogContent>
  )
}
