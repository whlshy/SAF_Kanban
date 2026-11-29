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
  ToggleButton,
  ToggleButtonGroup,
  Typography,
} from '@mui/material'
import { message } from '@/lib/notify'

import { DialogFooter } from '@/components/elements/dialog/Dialog'
import GithubColumnsEditor, { githubColumnRowsToDefs, toGithubColumnRows } from '@/components/elements/GithubColumnsEditor'
import { localAvailable } from '@/data/localApi'
import { createGitHubSource } from '@/data/githubSource'
import {
  clampClosedLimit,
  DEFAULT_CLOSED_LIMIT,
  DEFAULT_SORT_BY,
  GITHUB_SORT_OPTIONS,
  normalizeGithubRepoInput,
  parseGithubRepo,
} from '@/data/githubFormat'
import { t as translate, useT } from '@/i18n'
import { useDialogStore } from '@/store'
import { boardTitle, normalizeBoardField, uniqueBoardTitle, useBoards } from '@/store/boards'
import { SETTING_FIELDS } from './SettingDialog'

// A local board starts with these columns, named in the current language.
const defaultColumns = () => ["todo", "doing", "done"].map((key) => translate(`local.column.${key}`))

const LOCAL_FIELDS = ["title", "jiraLink"]

const NewBoardDialog = ({ closeDialog }) => {
  const { boards, addBoard } = useBoards()
  const [fields, setFields] = React.useState({})
  // In the desktop app a board is kept on this computer unless the user picks Sheet or GitHub.
  const [type, setType] = React.useState(localAvailable() ? "local" : "sheet")
  const [ghRepo, setGhRepo] = React.useState("")
  const [ghToken, setGhToken] = React.useState("")
  const [ghColumns, setGhColumns] = React.useState(() => toGithubColumnRows())
  const [ghClosedLimit, setGhClosedLimit] = React.useState(String(DEFAULT_CLOSED_LIMIT))
  const [ghSortBy, setGhSortBy] = React.useState(DEFAULT_SORT_BY)
  const [testing, setTesting] = React.useState(false)
  const [testResult, setTestResult] = React.useState(null)
  const [saving, setSaving] = React.useState(false)
  const t = useT()

  const isLocal = type === "local"
  const isGithub = type === "github"
  const shownFields = SETTING_FIELDS.filter(({ field }) => !isLocal || LOCAL_FIELDS.includes(field))
  const sameSheet = type === "sheet" && fields.sheetId?.trim() && boards.find((b) => b.type !== "local" && b.type !== "github" && b.sheetId?.trim() === fields.sheetId.trim())

  const parsedRepo = React.useMemo(() => parseGithubRepo(ghRepo), [ghRepo])
  const sameGithubRepo = React.useMemo(() => {
    if (!isGithub || !parsedRepo) return null
    const target = `${parsedRepo.owner}/${parsedRepo.repo}`.toLowerCase()
    return boards.find((b) => b.type === "github" && `${b.owner}/${b.repo}`.toLowerCase() === target) || null
  }, [isGithub, parsedRepo, boards])

  // Tell the user up front when the name is taken and what it will become.
  const effectiveTitle = isGithub
    ? (fields.title?.trim() || (parsedRepo ? `${parsedRepo.owner}/${parsedRepo.repo}` : ""))
    : (fields.title?.trim() || "")
  const shownTitle = effectiveTitle || t("board.untitled")
  const finalTitle = uniqueBoardTitle(effectiveTitle, boards, t("board.untitled")) || shownTitle

  const handleTestGithub = async () => {
    if (!parsedRepo) return
    setTesting(true)
    setTestResult(null)
    try {
      const source = createGitHubSource(
        {
          owner: parsedRepo.owner,
          repo: parsedRepo.repo,
          token: ghToken.trim(),
          columns: githubColumnRowsToDefs(ghColumns),
          closedLimit: clampClosedLimit(ghClosedLimit),
          sortBy: ghSortBy,
        },
        { translate },
      )
      const info = await source.testConnection()
      if (!info.hasIssues) {
        setTestResult({ severity: "warning", text: t("github.testNoIssues", { repo: info.fullName }) })
      } else if (!ghToken.trim() || !info.canPush) {
        setTestResult({ severity: "info", text: t("github.testOkReadOnly", { repo: info.fullName }) })
      } else if (info.isPrivate) {
        setTestResult({ severity: "success", text: t("github.testOkPrivate", { repo: info.fullName }) })
      } else {
        setTestResult({ severity: "success", text: t("github.testOk", { repo: info.fullName }) })
      }
    } catch (error) {
      setTestResult({ severity: "error", text: error?.userMessage || error?.message || t("common.apiError") })
    } finally {
      setTesting(false)
    }
  }

  const handleCreate = async (e) => {
    e.preventDefault()
    if (isGithub) {
      if (!parsedRepo) {
        message.error(t("field.githubRepo.hint"), 6)
        return
      }
      setSaving(true)
      try {
        await addBoard({
          type: "github",
          title: fields.title?.trim() || `${parsedRepo.owner}/${parsedRepo.repo}`,
          owner: parsedRepo.owner,
          repo: parsedRepo.repo,
          token: ghToken.trim(),
          columns: githubColumnRowsToDefs(ghColumns),
          closedLimit: clampClosedLimit(ghClosedLimit),
          sortBy: ghSortBy,
        })
        closeDialog?.()
      } catch (error) {
        message.error(error?.userMessage || t("common.apiError"), 8)
        setSaving(false)
      }
      return
    }
    if (!isLocal) {
      addBoard(fields)
      closeDialog?.()
      return
    }
    setSaving(true)
    try {
      await addBoard({ type: "local", title: fields.title, jiraLink: fields.jiraLink, columns: defaultColumns() })
      closeDialog?.()
    } catch (error) {
      message.error(error?.userMessage || t("common.apiError"), 8)
      setSaving(false)
    }
  }

  const formId = React.useId()

  return (
    <DialogContent sx={{ '& .MuiTextField-root': { mb: 2 } }}>
      <form id={formId} onSubmit={handleCreate}>
        <ToggleButtonGroup
          exclusive
          fullWidth
          size="small"
          color="primary"
          value={type}
          onChange={(e, value) => {
            if (!value) return
            setType(value)
            setTestResult(null)
          }}
          sx={{ mb: 1, '& .MuiToggleButton-root': { textTransform: 'none' } }}
        >
          {localAvailable() && <ToggleButton value="local">{t("board.type.local")}</ToggleButton>}
          <ToggleButton value="sheet">{t("board.type.sheet")}</ToggleButton>
          <ToggleButton value="github">{t("board.type.github")}</ToggleButton>
        </ToggleButtonGroup>
        <Typography variant="caption" color="text.secondary" component="div" sx={{ mb: 2 }}>
          {t(isLocal ? "board.type.local.hint" : isGithub ? "board.type.github.hint" : "board.type.sheet.hint")}
        </Typography>

        {isGithub ? (
          <>
            <TextField
              label={t("field.title")}
              variant="standard"
              placeholder={parsedRepo ? `${parsedRepo.owner}/${parsedRepo.repo}` : t("board.untitled")}
              helperText={finalTitle !== shownTitle ? t("board.nameTaken", { name: finalTitle }) : undefined}
              value={fields.title || ""}
              onChange={(e) => setFields((f) => ({ ...f, title: e.target.value }))}
              disabled={saving}
              fullWidth
            />
            <TextField
              label={t("field.githubRepo")}
              variant="standard"
              placeholder="owner/repo"
              helperText={t("field.githubRepo.hint")}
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
              label={t("field.githubToken")}
              type="password"
              variant="standard"
              helperText={t("field.githubToken.hint")}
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
                disabled={!parsedRepo || testing || saving}
                onClick={handleTestGithub}
                startIcon={testing ? <CircularProgress size={14} /> : undefined}
                sx={{ textTransform: 'none' }}
              >
                {testing ? t("github.testing") : t("github.testConnection")}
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
            <Box sx={{ display: 'grid', gridTemplateColumns: { xs: '1fr', sm: '1fr 1fr' }, gap: 2, mb: 1 }}>
              <TextField
                label={t("field.githubClosedLimit")}
                type="number"
                variant="standard"
                helperText={t("field.githubClosedLimit.hint")}
                value={ghClosedLimit}
                onChange={(e) => setGhClosedLimit(e.target.value)}
                inputProps={{ min: 1, max: 200 }}
                disabled={saving}
                fullWidth
              />
              <FormControl variant="standard" fullWidth>
                <InputLabel>{t("field.githubSortBy")}</InputLabel>
                <Select
                  value={ghSortBy}
                  onChange={(e) => setGhSortBy(e.target.value)}
                  disabled={saving}
                >
                  {GITHUB_SORT_OPTIONS.map((opt) => (
                    <MenuItem key={opt} value={opt}>{t(`github.sort.${opt}`)}</MenuItem>
                  ))}
                </Select>
              </FormControl>
            </Box>
          </>
        ) : (
          shownFields.map(({ field, labelKey, hintKey }) => (
            <TextField
              key={field}
              label={t(labelKey)}
              variant="standard"
              placeholder={field === "title" ? t("board.untitled") : undefined}
              helperText={field === "title" && finalTitle !== shownTitle
                ? t("board.nameTaken", { name: finalTitle })
                : hintKey && t(hintKey)}
              value={fields[field] || ""}
              onChange={(e) => setFields((f) => ({ ...f, [field]: normalizeBoardField(field, e.target.value) }))}
              disabled={saving}
              fullWidth
              autoFocus={field === "title"}
            />
          ))
        )}
      </form>
      {sameSheet && (
        <Typography variant="body2" color="warning.main">
          {t("board.sameSheet", { name: boardTitle(sameSheet) })}
        </Typography>
      )}
      {sameGithubRepo && (
        <Typography variant="body2" color="warning.main">
          {t("github.sameRepo", { name: boardTitle(sameGithubRepo) })}
        </Typography>
      )}
      <DialogFooter>
        <Button
          type="submit"
          form={formId}
          variant="contained"
          disabled={saving || (isGithub && !parsedRepo)}
          sx={{ textTransform: 'none', ml: 'auto' }}
        >
          {t("board.create")}
        </Button>
      </DialogFooter>
    </DialogContent>
  )
}

export function useOpenNewBoard() {
  const { setDialog } = useDialogStore()

  return React.useCallback(() => setDialog({
    title: translate("board.new"),
    open: true, fullWidth: true, maxWidth: "sm", content: <NewBoardDialog />
  }), [setDialog])
}
