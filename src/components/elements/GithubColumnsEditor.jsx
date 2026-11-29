import React from 'react'
import { Box, Button, Chip, IconButton, TextField, Tooltip, Typography } from '@mui/material'
import { Add as AddIcon, DeleteOutline as RemoveIcon } from '@mui/icons-material'
import { useT } from '@/i18n'
import { normalizeGithubColumns } from '@/data/githubFormat'

let nextColKey = 1
const newColKey = () => `gh-col-${nextColKey++}`

export const toGithubColumnRows = (columns) =>
  normalizeGithubColumns(columns).map((col) => ({
    key: newColKey(),
    name: col.name,
    kind: col.kind,
    label: col.label || "",
  }))

export const githubColumnRowsToDefs = (rows = []) =>
  normalizeGithubColumns(rows.map(({ name, kind, label }) => ({ name, kind, label })))

export default function GithubColumnsEditor({ rows, onChange, disabled }) {
  const t = useT()

  const addStatusColumn = () => {
    const labelCount = rows.filter((r) => r.kind === "label").length + 1
    const nextRow = {
      key: newColKey(),
      name: `Stage ${labelCount}`,
      kind: "label",
      label: `status:stage-${labelCount}`,
    }
    const closedIdx = rows.findIndex((r) => r.kind === "closed")
    if (closedIdx >= 0) {
      const next = [...rows]
      next.splice(closedIdx, 0, nextRow)
      onChange(next)
    } else {
      onChange([...rows, nextRow])
    }
  }

  const updateRow = (key, patch) =>
    onChange(rows.map((row) => (row.key === key ? { ...row, ...patch } : row)))

  const removeRow = (key) =>
    onChange(rows.filter((row) => row.key !== key))

  return (
    <Box data-slot="github-columns-editor" sx={{ mb: 3 }}>
      <Typography variant="subtitle2">{t("github.columns.title")}</Typography>
      <Typography variant="caption" color="text.secondary" component="div" sx={{ mb: 1 }}>
        {t("github.columns.hint")}
      </Typography>
      <div className="flex flex-col gap-2">
        {rows.map((row) => {
          const isLabelKind = row.kind === "label"
          return (
            <div
              key={row.key}
              data-slot="github-column-row"
              className="flex items-center gap-2 rounded-md border border-border bg-muted/20 px-2.5 py-1.5 dark:border-white/15 dark:bg-white/[0.02]"
            >
              <Chip
                size="small"
                variant="outlined"
                color={row.kind === "closed" ? "success" : row.kind === "open" ? "primary" : "default"}
                label={t(`github.columns.kind.${row.kind}`)}
                sx={{ width: 92, justifyContent: 'center', fontSize: '0.7rem' }}
              />
              <TextField
                variant="standard"
                size="small"
                placeholder={t("github.columns.name")}
                value={row.name}
                disabled={disabled}
                onChange={(e) => updateRow(row.key, { name: e.target.value })}
                inputProps={{ "aria-label": t("github.columns.name") }}
                sx={{ flex: 1, minWidth: 90, mb: '0 !important' }}
              />
              {isLabelKind ? (
                <TextField
                  variant="standard"
                  size="small"
                  placeholder={t("github.columns.statusLabel")}
                  value={row.label}
                  disabled={disabled}
                  onChange={(e) => updateRow(row.key, { label: e.target.value })}
                  inputProps={{ "aria-label": t("github.columns.statusLabel") }}
                  sx={{ flex: 1.2, minWidth: 120, mb: '0 !important' }}
                />
              ) : (
                <Box sx={{ flex: 1.2, minWidth: 120 }} />
              )}
              {isLabelKind ? (
                <Tooltip title={t("list.remove")}>
                  <span>
                    <IconButton
                      size="small"
                      disabled={disabled}
                      onClick={() => removeRow(row.key)}
                      aria-label={t("list.remove")}
                    >
                      <RemoveIcon fontSize="small" />
                    </IconButton>
                  </span>
                </Tooltip>
              ) : (
                <Box sx={{ width: 30, flexShrink: 0 }} />
              )}
            </div>
          )
        })}
      </div>
      <Button
        size="small"
        startIcon={<AddIcon />}
        onClick={addStatusColumn}
        disabled={disabled}
        sx={{ textTransform: 'none', mt: 0.75, ml: -0.5 }}
      >
        {t("github.columns.add")}
      </Button>
    </Box>
  )
}
