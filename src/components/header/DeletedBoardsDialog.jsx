import React from 'react'
import { Box, Button, DialogContent, Typography } from '@mui/material'
import { message } from '@/lib/notify'
import { createdAtParts } from '@/lib/createdAt'
import { t, useT } from '@/i18n'
import { useAlertStore, useDialogStore } from '@/store'
import { purgeDeletedBoard, useBoards, useDeletedBoards } from '@/store/boards'

// Desktop app only: local boards deleted into the trash folder, which can be
// restored or removed permanently. Google Sheet and GitHub boards keep their
// data elsewhere, so a removed one is simply added again.

const deletedTitle = (deleted) => deleted?.title?.trim() || t("board.untitled")

const showError = (error) => message.error(error?.userMessage || error?.message || t("common.apiError"), 8)

// "Restored …", saying so when the name was numbered because another board has it.
export function announceRestored({ board, originalTitle }) {
  const name = originalTitle?.trim() || t("board.untitled")
  const title = board.title?.trim() || t("board.untitled")
  message.success(
    title === name ? t("deletedBoards.restored", { name }) : t("deletedBoards.restoredRenamed", { name, title }),
    title === name ? 3 : 6
  )
}

const undoKey = (entry) => `undo-board-${entry}`

// After a local board is deleted: "Deleted …" with an Undo button for a while
// (hovering pauses it), which brings the board back and shows it.
export function offerUndo(deleted, restoreBoard) {
  if (!deleted?.entry) return
  message.open({
    key: undoKey(deleted.entry),
    type: "success",
    content: t("deletedBoards.deleted", { name: deletedTitle(deleted) }),
    duration: 10,
    action: {
      label: t("deletedBoards.undo"),
      onClick: () => restoreBoard(deleted.entry).then(announceRestored, showError),
    },
  })
}

export default function DeletedBoardsDialog({ closeDialog }) {
  const t = useT()
  const deleted = useDeletedBoards()
  const { restoreBoard } = useBoards()
  const { setAlert } = useAlertStore()
  const [busy, setBusy] = React.useState(null)

  const restore = async (item) => {
    setBusy(item.entry)
    try {
      const restored = await restoreBoard(item.entry)
      message.destroy(undoKey(item.entry))
      closeDialog?.()
      announceRestored(restored)
    } catch (error) {
      showError(error)
    } finally {
      setBusy(null)
    }
  }

  const purge = (item) => setAlert({
    title: t("deletedBoards.purge"),
    content: t("deletedBoards.purgeConfirm", { name: deletedTitle(item) }),
    handleAgree: async (close) => {
      close?.()
      setBusy(item.entry)
      try {
        await purgeDeletedBoard(item.entry)
        message.destroy(undoKey(item.entry))
        message.success(t("deletedBoards.purged", { name: deletedTitle(item) }))
      } catch (error) {
        showError(error)
      } finally {
        setBusy(null)
      }
    },
  })

  return (
    <DialogContent sx={{ pt: 0 }}>
      <Typography variant="body2" color="text.secondary" sx={{ mb: 1 }}>
        {t("deletedBoards.hint")}
      </Typography>

      {!deleted.length && (
        <Typography color="text.secondary" sx={{ py: 6, textAlign: 'center' }}>
          {t("deletedBoards.empty")}
        </Typography>
      )}

      {deleted.map((item) => (
        <Box
          key={item.entry}
          data-testid="deleted-board"
          className="flex flex-wrap items-center gap-x-3 gap-y-1"
          sx={{ py: 1.25, borderBottom: 1, borderColor: 'divider' }}
        >
          <Box sx={{ flex: '1 1 14em', minWidth: 0 }}>
            <Typography sx={{ fontWeight: 500, wordBreak: 'break-word' }}>
              {deletedTitle(item)}
            </Typography>
            <Typography variant="caption" color="text.secondary" component="div" sx={{ fontVariantNumeric: 'tabular-nums' }}>
              {[
                t("deletedBoards.tasks", { count: item.taskCount }),
                item.hasAttachments && t("deletedBoards.attachments"),
                t("deletedBoards.deletedAt", { time: createdAtParts(item.deletedAt)?.full || item.deletedAt }),
              ].filter(Boolean).join(" · ")}
            </Typography>
          </Box>
          <Box className="flex items-center gap-1" sx={{ ml: 'auto' }}>
            <Button
              size="small"
              color="error"
              onClick={() => purge(item)}
              disabled={!!busy}
              sx={{ textTransform: 'none' }}
            >
              {t("deletedBoards.purge")}
            </Button>
            <Button
              size="small"
              variant="outlined"
              onClick={() => restore(item)}
              disabled={!!busy}
              sx={{ textTransform: 'none' }}
            >
              {t("deletedBoards.restore")}
            </Button>
          </Box>
        </Box>
      ))}
    </DialogContent>
  )
}

export function useOpenDeletedBoards() {
  const { setDialog } = useDialogStore()

  return React.useCallback(() => setDialog({
    title: t("deletedBoards.title"),
    open: true, fullWidth: true, maxWidth: "sm", content: <DeletedBoardsDialog />,
  }), [setDialog])
}
