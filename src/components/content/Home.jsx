import React, { useEffect } from 'react'
import { useAtom } from 'jotai'
import { Refresh as RefreshIcon, CloudOffOutlined as OfflineIcon, LockOutlined as ReadOnlyIcon } from '@mui/icons-material'
import { message } from '@/lib/notify'
import { Kanban, KanbanBoard, KanbanOverlay } from '@/components/ui/kanban'
import { useBoards } from '@/store/boards'
import { t as translate, useT } from '@/i18n'
import { useBoardData, useBoardWrite } from '@/data/useBoardData'
import { EMPTY_FILTER, PRIORITIES, isFilterActive, taskAssignees, taskMatcher } from '@/lib/filter'
import { labelOptions, taskLabels } from '@/lib/labels'
import useOnline from '@/lib/useOnline'
import { filterAtom } from '@/store/filter'
import { useDialogStore } from '@/store'
import AppDialog from '@/components/elements/dialog/Dialog'
import { useOpenSettings } from '@/components/header/SettingDialog'
import FilterBar from './FilterBar'
import { BoardNotice, EmptyBoards } from './BoardStates'
import TaskCard, { PriorityBadge } from './TaskCard'
import TaskColumn from './TaskColumn'
import EditTask from './EditTaskDialog'
import { dialogAtom } from './taskDialog'
import { ScriptUpdateNotice } from './ScriptUpdateNotice'
import { rememberScriptVersion, useScriptVersion } from '@/data/useScriptVersion'

export { dialogAtom, PriorityBadge, PRIORITIES }

function Home() {
  const { currentBoard, loading } = useBoards()
  const { open } = useDialogStore()
  const openSettings = useOpenSettings()
  const t = useT()
  const connected = useOnline()
  const [filter, setFilter] = useAtom(filterAtom)
  // Typing in the search box stays smooth on a board with many tasks.
  const shownFilter = React.useDeferredValue(filter)

  // While a dialog is open nothing is fetched (typing a Sheet ID in Settings
  // shouldn't load every partial ID), and closing it refreshes the board.
  const { source, columns, tasks, users, labels: boardLabels, columnsLoaded, tasksLoading, tasksUpdatedAt, reloadTasks, reloadLabels } =
    useBoardData(currentBoard, { paused: open })

  // A Google Sheet board running an older Apps Script says what updating adds.
  const scriptInfo = useScriptVersion(currentBoard, source)

  // Each board starts unfiltered.
  const boardId = currentBoard?.id
  useEffect(() => {
    setFilter({ open: false, ...EMPTY_FILTER })
  }, [boardId, setFilter])

  // Clicking a label pill on a card opens the filter bar and toggles that label.
  const handleToggleLabel = React.useCallback((labelName) => {
    setFilter((f) => {
      const same = String(f.label ?? "").trim().toLowerCase() === String(labelName ?? "").trim().toLowerCase()
      return { ...f, open: true, label: same ? "" : labelName }
    })
  }, [setFilter])

  // A board on this computer works without a connection.
  const online = connected || source?.needsNetwork === false
  const isGithub = currentBoard?.type === "github"
  const readOnly = Boolean(source?.readOnly)
  const showPriority = source?.supportsPriority !== false

  const notice = !source ? (
    <BoardNotice
      title={t("board.notice.unsupported.title")}
      description={t("board.notice.unsupported.description")}
      action={{ label: t("board.notice.unsupported.reload"), icon: <RefreshIcon />, onClick: () => window.location.reload() }}
    />
  ) : !source.ready ? (
    <BoardNotice
      title={t(isGithub ? "github.noRepo.title" : "board.notice.noSheet.title")}
      description={t(isGithub ? "github.noRepo.description" : "board.notice.noSheet.description")}
    />
  ) : columnsLoaded && !columns.length ? (
    <BoardNotice title={t("board.notice.noColumns.title")} description={t("board.notice.noColumns.description")} />
  ) : null

  return (
    <div
      style={{ paddingTop: "80px" }}
      className="flex h-screen min-h-0 flex-col overflow-hidden p-4">
      {!!currentBoard && !online && (
        <div role="status" data-slot="offline-notice" className="mb-3 flex shrink-0 items-center gap-2 rounded-md border bg-muted/60 px-3 py-2 text-xs text-muted-foreground dark:bg-card">
          <OfflineIcon sx={{ fontSize: 16 }} />
          <span>{t("offline.notice")}</span>
        </div>
      )}
      {!!currentBoard && online && readOnly && !notice && (
        <div role="status" data-slot="readonly-notice" className="mb-3 flex shrink-0 flex-wrap items-center justify-between gap-2 rounded-md border border-amber-500/30 bg-amber-500/10 px-3 py-2 text-xs text-foreground dark:border-amber-400/30 dark:bg-amber-400/10">
          <span className="flex items-center gap-2">
            <ReadOnlyIcon sx={{ fontSize: 16 }} className="text-amber-600 dark:text-amber-400" />
            <span>{t("github.readOnlyNotice")}</span>
          </span>
          <button
            type="button"
            onClick={openSettings}
            className="font-medium text-blue-600 underline underline-offset-2 hover:text-blue-700 dark:text-[#58a6ff] dark:hover:text-blue-300"
          >
            {t("github.readOnlySettingsLink")}
          </button>
        </div>
      )}
      {!!currentBoard && online && scriptInfo.showUpdate && !notice && (
        <ScriptUpdateNotice version={scriptInfo.version} latest={scriptInfo.latest} onDismiss={scriptInfo.dismiss} />
      )}
      {!!currentBoard && filter.open && !notice && (
        <FilterBar
          filter={filter}
          onChange={(patch) => setFilter((f) => ({ ...f, ...patch }))}
          tasks={tasks}
          users={users}
          boardLabels={boardLabels}
          shown={tasks.filter(taskMatcher(shownFilter)).length}
          showPriority={showPriority}
        />
      )}
      <div className="min-h-0 flex-1">
        {loading ? null : !currentBoard ? (
          <EmptyBoards />
        ) : (
          <WHLKanban
            board={currentBoard}
            notice={notice}
            source={source}
            columnNames={columns}
            tasks={tasks}
            tasksUpdatedAt={tasksUpdatedAt}
            users={users}
            boardLabels={boardLabels}
            filter={shownFilter}
            onToggleLabel={handleToggleLabel}
            reloadTasks={reloadTasks}
            reloadLabels={reloadLabels}
            disabled={tasksLoading}
            locked={!online || readOnly}
            readOnly={readOnly}
          />
        )}
      </div>
    </div>
  )
}

export default Home

function WHLKanban({
  board,
  source,
  columnNames,
  tasks,
  tasksUpdatedAt,
  users,
  boardLabels,
  filter,
  onToggleLabel,
  reloadTasks,
  reloadLabels,
  disabled,
  locked,
  readOnly = false,
  notice,
}) {
  // What the board shows: column name -> its tasks that pass the filter.
  // Dragging and saving update it right away; reloading then confirms it.
  const [columns, setColumns] = React.useState({})
  const [dialogProps, setDialog] = useAtom(dialogAtom)
  // Lets the task dialog ask before closing when it has unsaved changes.
  const closeGuard = React.useRef(null)
  const t = useT()
  const write = useBoardWrite(source)

  const isGithub = board?.type === "github"
  const allowReorder = source?.supportsReorder !== false
  const showPriority = source?.supportsPriority !== false
  const multiAssignee = Boolean(source?.multiAssignee)
  const supportsIssueIdEdit = source?.supportsIssueIdEdit !== false
  const hiddenLabels = source?.hiddenLabels || []

  const filtering = isFilterActive(filter)
  const matches = React.useMemo(
    () => taskMatcher({ query: filter.query, assignee: filter.assignee, priority: showPriority ? filter.priority : "", label: filter.label }),
    [filter.query, filter.assignee, filter.priority, filter.label, showPriority]
  )
  const allLabels = React.useMemo(() => labelOptions(boardLabels, tasks), [boardLabels, tasks])

  useEffect(() => {
    const newColumns = {}
    columnNames.forEach((name) => {
      newColumns[name] = tasks.filter((task) => task.column == name && matches(task))
    })
    setColumns(newColumns)
  }, [tasks, tasksUpdatedAt, columnNames, matches])

  const totals = React.useMemo(
    () => Object.fromEntries(columnNames.map((name) => [name, tasks.filter((task) => task.column == name).length])),
    [tasks, columnNames]
  )

  // A saved task that the filter hides would seem to vanish, so say why.
  const onSaved = (task, toastText) => {
    reloadTasks()
    if (task && taskLabels(task, { allowCommas: isGithub }).length) reloadLabels?.()
    if (task && filtering && !matches(task)) message.info(translate("filter.savedHidden"), 5)
    else message.success(toastText || translate("common.success"))
  }

  const handleMoveTask = ({ event, activeContainer, activeIndex, overContainer, overIndex, previousColumns, columns: nextColumns }) => {
    if (activeContainer === overContainer && (activeIndex === overIndex || !allowReorder)) return

    const targetTasks = [...nextColumns[overContainer]]
    const newIndex = targetTasks.findIndex(item => item.id === event.active.id)
    if (newIndex < 0) return

    const movedTask = activeContainer === overContainer
      ? targetTasks[newIndex]
      : { ...targetTasks[newIndex], column: overContainer }

    targetTasks[newIndex] = movedTask
    const committedColumns = activeContainer === overContainer
      ? nextColumns
      : { ...nextColumns, [overContainer]: targetTasks }
    // The neighbours on screen. With a filter on, tasks it hides may sit
    // between them; the task lands next to the neighbour either way.
    let beforeId = allowReorder ? targetTasks[newIndex + 1]?.id : undefined
    let afterId = allowReorder ? targetTasks[newIndex - 1]?.id : undefined

    if (allowReorder) {
      // `tasks` is in stored order. If the task already sits right before
      // beforeId (or right after afterId), Apps Script's moveRows rejects the
      // no-op move, so only send the column change.
      const storedIndex = (id) => tasks.findIndex(item => item.id === id)
      const sourceIndex = storedIndex(movedTask.id)
      const beforeIndex = beforeId ? storedIndex(beforeId) : -1
      const alreadyInPlace = sourceIndex >= 0 && (beforeIndex >= 0
        ? beforeIndex === sourceIndex + 1
        : !!afterId && storedIndex(afterId) === sourceIndex - 1)
      if (alreadyInPlace) {
        beforeId = undefined
        afterId = undefined
      }
    }

    setColumns(committedColumns)
    write.mutate(
      { op: "moveTask", payload: { id: movedTask.id, column: overContainer, beforeId, afterId } },
      {
        onSuccess: () => onSaved(),
        onError: () => setColumns(previousColumns),
      }
    )
  }

  const handleEditTask = (newTask, callback) => {
    const existing = newTask?.id ? tasks.find((item) => item.id == newTask.id) : null
    const prevLabels = taskLabels(existing, { allowCommas: isGithub })
    const nextLabels = taskLabels(newTask, { allowCommas: isGithub })
    const labelsChanged = existing
      ? (prevLabels.length !== nextLabels.length || prevLabels.some((label, i) => label !== nextLabels[i]))
      : nextLabels.length > 0
    const prevAssignees = taskAssignees(existing).join(",")
    const nextAssignees = taskAssignees(newTask).join(",")
    const otherFieldsChanged = !existing
      || prevAssignees !== nextAssignees
      || ["title", "issueId", "des", "priority", "assignee"]
        .some((field) => String(existing[field] ?? "") !== String(newTask?.[field] ?? ""))

    const applyTask = (committedTask) => {
      if (newTask?.id) {
        return Object.fromEntries(Object.entries(columns).map(([name, items]) =>
          [name, items.map(f => f?.id == newTask.id ? { ...f, ...committedTask } : f).filter(matches)]))
      }
      const targetColumn = committedTask.column || columnNames[0]
      if (!columns[targetColumn]) return columns
      return { ...columns, [targetColumn]: columns[targetColumn].concat([committedTask]).filter(matches) }
    }

    let task = newTask
    let saveOptions
    if (!newTask?.id) {
      const firstColumn = columnNames[0]
      if (!columns[firstColumn]) {
        message.error(translate("task.noColumns"))
        callback?.(false)
        return
      }
      if (source?.serverAssignedId) {
        task = { ...newTask, id: null, column: firstColumn }
        saveOptions = { isNew: true }
      } else {
        task = { ...newTask, id: crypto.randomUUID().split('-')[0], column: firstColumn }
      }
    }

    write.mutate(
      { op: "saveTask", payload: task, options: saveOptions },
      {
        onSuccess: (result) => {
          rememberScriptVersion(board?.scriptId, result?.scriptVersion)
          if (labelsChanged && result?.supportsLabels === false) {
            const persistedTask = { ...task, labels: prevLabels }
            setColumns(applyTask(persistedTask))
            reloadTasks()
            const versionText = result.scriptVersion > 0 ? `v${result.scriptVersion}` : "v1"
            const key = otherFieldsChanged ? "script.labelsPartialSave" : "script.labelsNeedV6"
            message.warning(translate(key, { version: versionText }), 8)
            callback?.(otherFieldsChanged)
            return
          }
          const committed = result?.task || task
          setColumns(applyTask(committed))
          callback?.(true)
          onSaved(committed)
        },
        onError: () => callback?.(false),
      }
    )
  }

  const handleDelete = (taskId, callback) => {
    const newColumns = Object.fromEntries(Object.entries(columns).map(([name, items]) =>
      [name, items.filter(f => f?.id != taskId)]))

    write.mutate(
      { op: "deleteTask", payload: taskId },
      {
        onSuccess: () => (
          setColumns(newColumns),
          callback?.(true),
          onSaved(null, isGithub ? translate("github.task.closedToast") : undefined)
        ),
        onError: () => callback?.(false),
      }
    )
  }

  return (
    <>
      {/* The notice replaces only the board, so the task dialog below still works. */}
      {notice || <Kanban
        value={columns}
        onValueChange={setColumns}
        onMove={handleMoveTask}
        allowReorder={allowReorder}
        getItemValue={(item) => item.id}
        className="h-full min-h-0"
      >
        <KanbanBoard
          className="kanban-columns h-full min-h-0 auto-rows-auto overflow-x-auto"
          // Column widths are set in tailwind.css (.kanban-columns), per screen size.
          style={{ '--kanban-columns': Math.max(Object.keys(columns).length, 1) }}
        >
          {Object.entries(columns).map(([columnValue, tasks]) => (
            <TaskColumn
              key={columnValue}
              value={columnValue}
              tasks={tasks}
              total={filtering ? totals[columnValue] : undefined}
              disabled={disabled || write.isPending}
              locked={locked}
              readOnly={readOnly}
              boardLabels={boardLabels}
              activeLabel={filter.label}
              onLabelClick={onToggleLabel}
            />
          ))}
        </KanbanBoard>

        <KanbanOverlay>
          {({ value, variant }) => {
            if (variant === 'column') {
              const columnTasks = columns[value] || []
              return (
                <TaskColumn
                  value={value}
                  tasks={columnTasks}
                  boardLabels={boardLabels}
                  isOverlay
                />
              )
            }

            const task = Object.values(columns)
              .flat()
              .find((item) => item.id === value)

            if (!task) return null

            return <TaskCard task={task} boardLabels={boardLabels} />
          }}
        </KanbanOverlay>
      </Kanban>}
      {/* Same dialog as the rest of the app: ✕ in the title row, buttons in the
          footer; a click outside doesn't close it, Esc does. */}
      {!!dialogProps.open && !readOnly &&
        <AppDialog
          open={dialogProps.open}
          title={dialogProps.task?.id ? t("task.edit") : t("task.create")}
          closeDialog={() => (closeGuard.current ? closeGuard.current() : setDialog({ open: false }))}
          persistent
          fullWidth
          maxWidth="lg"
          content={
            <EditTask
              task={dialogProps.task}
              users={users}
              boardLabels={boardLabels}
              allLabels={allLabels}
              board={board}
              boardId={board?.id}
              canUploadImages={board?.type === "local"}
              isGithub={isGithub}
              showPriority={showPriority}
              multiAssignee={multiAssignee}
              supportsIssueIdEdit={supportsIssueIdEdit}
              hiddenLabels={hiddenLabels}
              onClose={() => setDialog({ open: false })}
              closeGuardRef={closeGuard}
              onOk={handleEditTask}
              onDel={handleDelete}
            />
          }
        />
      }
    </>
  )
}
