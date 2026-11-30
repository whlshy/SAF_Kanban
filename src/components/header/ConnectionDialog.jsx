import React from 'react'
import { Box, Button, Collapse, DialogContent, IconButton, Link, Tab, Tabs, Typography } from '@mui/material'
import { ContentCopy as CopyIcon, ExpandMore as ExpandIcon, VisibilityOffOutlined as HideIcon, VisibilityOutlined as ShowIcon } from '@mui/icons-material'
import { message } from '@/lib/notify'

import { localRequest, localToken, setLocalToken } from '@/data/localApi'
import { t as translate, useT } from '@/i18n'
import { useAlertStore, useDialogStore } from '@/store'

const API_DOCS_URL = "https://github.com/whlshy/SAF_Kanban/blob/main/desktop/README.md#api"
const MASK = "••••••••••••••••"

// The skill (SkillSetup) is how AI agents are meant to connect. MCP and the
// HTTP API are under "Advanced", for AI apps that can't run commands (such as
// a chat in Claude Desktop) and for people's own programs. `token` is the real
// token or the mask.
const MCP_SETUPS = [
  {
    key: "claudeCode",
    text: ({ mcpUrl }, token) => `claude mcp add --transport http saf-kanban ${mcpUrl} --header "Authorization: Bearer ${token}"`,
  },
  {
    key: "http",
    text: ({ mcpUrl }, token) => JSON.stringify({
      mcpServers: { "saf-kanban": { type: "http", url: mcpUrl, headers: { Authorization: `Bearer ${token}` } } },
    }, null, 2),
  },
  {
    // Started as a program; it works on the board files itself, no token needed.
    key: "stdio",
    text: ({ executable, dataDir }) => JSON.stringify({
      mcpServers: { "saf-kanban": { command: executable, args: ["mcp", "--data-dir", dataDir] } },
    }, null, 2),
  },
]

const copy = (text) => navigator.clipboard.writeText(text).then(
  () => message.success(translate("connection.copied")),
  () => message.error(translate("connection.copyFailed")),
)

function CopyButton({ text, label }) {
  return (
    <IconButton size="small" onClick={() => copy(text)} aria-label={label} title={label}>
      <CopyIcon sx={{ fontSize: 16 }} />
    </IconButton>
  )
}

// A block of text to copy, such as a setting or a file.
function CodeBox({ text, shown = text, copyLabel, maxHeight }) {
  return (
    <Box sx={{ position: 'relative', bgcolor: (theme) => (theme.palette.mode === 'dark' ? 'rgba(255, 255, 255, 0.06)' : 'grey.100'), borderRadius: 1, p: 1.5, pr: 5 }}>
      <Box component="pre" data-slot="connection-setup" sx={{ m: 0, fontFamily: 'monospace', fontSize: 12.5, whiteSpace: 'pre-wrap', overflowWrap: 'anywhere', maxHeight, overflowY: maxHeight ? 'auto' : undefined }}>
        {shown}
      </Box>
      <Box sx={{ position: 'absolute', top: 4, right: 4 }}>
        <CopyButton text={text} label={copyLabel} />
      </Box>
    </Box>
  )
}

const showError = (error) => message.error(error?.userMessage || translate("common.apiError"), 8)

// The skill teaches an AI agent the command line, which works on the board
// files directly: no token, and SAF Kanban doesn't have to be open. Users can
// install for a single tool (shared ~/.agents, Claude Code, or Antigravity) or
// install to all places at once.
function SkillSetup() {
  const t = useT()
  const [skill, setSkill] = React.useState(null)
  const [busy, setBusy] = React.useState(false)
  const load = React.useCallback(() => localRequest("GET", "/skill").then(setSkill, showError), [])
  React.useEffect(() => { load() }, [load])

  const install = async (agents = null) => {
    setBusy(true)
    try {
      await localRequest("POST", "/skill", agents ? { agents } : undefined)
      message.success(t("connection.skill.installed"), 6)
      await load()
    } catch (error) {
      showError(error)
    }
    setBusy(false)
  }

  if (!skill) return null
  const state = (place) => (place.upToDate ? "ok" : place.installed ? "old" : "none")
  const states = skill.places.map(state)
  const overall = states.length && states.every((each) => each === "ok") ? "ok" : states.includes("old") ? "old" : "none"
  const color = { ok: "success.main", old: "warning.main", none: "text.secondary" }
  return (
    <>
      <Box component="ul" data-slot="skill-places" sx={{ listStyle: 'none', p: 0, m: 0, mb: 1.5 }}>
        {skill.places.map((place) => {
          const placeState = state(place)
          return (
            <Box
              component="li"
              key={place.agents}
              className="flex flex-wrap items-center justify-between gap-2"
              sx={{ py: 0.75, borderBottom: 1, borderColor: 'divider' }}
            >
              <Box className="min-w-0 flex-1">
                <Box className="flex flex-wrap items-baseline gap-x-2">
                  <Typography variant="body2" sx={{ fontWeight: 500 }}>{t(`connection.skill.place.${place.agents}`)}</Typography>
                  <Typography variant="caption" data-slot="skill-state" sx={{ color: color[placeState], fontWeight: 500 }}>
                    {t(`connection.skill.state.${placeState}`)}
                  </Typography>
                </Box>
                <Typography variant="caption" component="code" color="text.secondary" sx={{ fontFamily: 'monospace', overflowWrap: 'anywhere' }}>
                  {place.file}
                </Typography>
              </Box>
              <Button
                variant={placeState === "ok" ? "outlined" : "contained"}
                size="small"
                onClick={() => install(place.agents)}
                disabled={busy}
                sx={{ textTransform: 'none', flexShrink: 0 }}
              >
                {t(`connection.skill.installOne.${placeState}`)}
              </Button>
            </Box>
          )
        })}
      </Box>
      <Button variant="outlined" size="small" onClick={() => install()} disabled={busy || !skill.places.length} sx={{ textTransform: 'none', mb: 1.5 }}>
        {t(`connection.skill.install.${overall}`)}
      </Button>
      <CodeBox text={skill.content} copyLabel={t("connection.skill.copy")} maxHeight={220} />
      <Typography variant="caption" color="text.secondary" component="div" sx={{ mt: 1 }}>
        {t("connection.skill.other")}
      </Typography>
    </>
  )
}

function Row({ label, value, shown = value, children }) {
  const t = useT()
  return (
    <Box className="flex items-center gap-2" sx={{ py: 0.5 }}>
      <Typography variant="body2" color="text.secondary" sx={{ width: '6.5em', flexShrink: 0 }}>{label}</Typography>
      <Typography variant="body2" component="code" data-slot="connection-value" sx={{ flex: 1, minWidth: 0, fontFamily: 'monospace', overflowWrap: 'anywhere' }}>
        {shown}
      </Typography>
      {children}
      <CopyButton text={value} label={t("connection.copy", { name: label })} />
    </Box>
  )
}

// Shows how another program (an AI agent, a script) connects to the boards on
// this computer, and lets the user replace the token it needs.
const ConnectionDialog = () => {
  const t = useT()
  const { setAlert } = useAlertStore()
  const [details, setDetails] = React.useState(null)
  const [token, setToken] = React.useState(localToken)
  const [showToken, setShowToken] = React.useState(false)
  const [tab, setTab] = React.useState(MCP_SETUPS[0].key)
  const [advanced, setAdvanced] = React.useState(false)

  React.useEffect(() => {
    localRequest("GET", "/connection").then(setDetails, showError)
  }, [])

  const replaceToken = () => setAlert({
    title: t("connection.newToken"),
    content: t("connection.newToken.confirm"),
    handleAgree: async (callback) => {
      callback?.()
      try {
        const answer = await localRequest("POST", "/token")
        setLocalToken(answer.token)
        setToken(answer.token)
        message.success(t("connection.newToken.done"))
      } catch (error) {
        showError(error)
      }
    },
  })

  const setup = MCP_SETUPS.find((each) => each.key === tab)

  return (
    <DialogContent>
      <Typography variant="body2" sx={{ mb: 2 }}>{t("connection.intro")}</Typography>
      {details && (
        <>
          <Typography variant="subtitle2">{t("connection.setup.skill")}</Typography>
          <Typography variant="caption" color="text.secondary" component="div" sx={{ mt: 0.5, mb: 1 }}>
            {t("connection.setup.skill.hint")}
          </Typography>
          <SkillSetup />

          {/* Where things are, MCP and the HTTP API: folded away by default. */}
          <Box data-slot="connection-advanced" sx={{ mt: 3, borderTop: 1, borderColor: 'divider', pt: 1.5 }}>
            <Button
              onClick={() => setAdvanced((open) => !open)}
              aria-expanded={advanced}
              aria-controls="connection-advanced-body"
              endIcon={<ExpandIcon sx={{ transform: advanced ? 'rotate(180deg)' : 'none', transition: 'transform 150ms' }} />}
              sx={{ textTransform: 'none', ml: -1, color: 'text.primary', fontWeight: 600 }}
            >
              {t("connection.advanced")}
            </Button>
            <Typography variant="caption" color="text.secondary" component="div">
              {t("connection.advanced.hint")}
            </Typography>
            <Collapse in={advanced} unmountOnExit>
              <Box id="connection-advanced-body" sx={{ mt: 2 }}>
                <Row label={t("connection.dataDir")} value={details.dataDir} />
                {details.cli && <Row label={t("connection.cli")} value={details.cli} />}
                <Typography variant="caption" color="text.secondary" component="div" sx={{ mt: 0.5, mb: 2 }}>
                  {t("connection.backupNote")}
                </Typography>
                <Row label={t("connection.mcpUrl")} value={details.mcpUrl} />
                <Row label={t("connection.apiUrl")} value={details.apiUrl} />
                <Row label={t("connection.token")} value={token} shown={showToken ? token : MASK}>
                  <IconButton size="small" onClick={() => setShowToken((shown) => !shown)} aria-label={t(showToken ? "connection.hideToken" : "connection.showToken")} title={t(showToken ? "connection.hideToken" : "connection.showToken")}>
                    {showToken ? <HideIcon sx={{ fontSize: 16 }} /> : <ShowIcon sx={{ fontSize: 16 }} />}
                  </IconButton>
                </Row>

                <Tabs value={tab} onChange={(e, value) => setTab(value)} variant="scrollable" sx={{ mt: 2, minHeight: 36, '& .MuiTab-root': { textTransform: 'none', minHeight: 36, py: 0.5 } }}>
                  {MCP_SETUPS.map(({ key }) => <Tab key={key} value={key} label={t(`connection.setup.${key}`)} />)}
                </Tabs>
                <Typography variant="caption" color="text.secondary" component="div" sx={{ mt: 1, mb: 0.5 }}>
                  {t(`connection.setup.${tab}.hint`)}
                </Typography>
                <CodeBox text={setup.text(details, token)} shown={setup.text(details, showToken ? token : MASK)} copyLabel={t("connection.copySetup")} />
                <Typography variant="caption" color="text.secondary" component="div" sx={{ mt: 2 }}>
                  {t("connection.note")}{" "}
                  <Link href={API_DOCS_URL} target="_blank" rel="noopener noreferrer">{t("connection.docs")}</Link>
                </Typography>
                <Button color="error" size="small" onClick={replaceToken} sx={{ textTransform: 'none', mt: 1.5, ml: -0.5 }}>
                  {t("connection.newToken")}
                </Button>
              </Box>
            </Collapse>
          </Box>
        </>
      )}
    </DialogContent>
  )
}

export function useOpenConnection() {
  const { setDialog } = useDialogStore()

  return React.useCallback(() => setDialog({
    title: translate("connection.title"),
    open: true, fullWidth: true, maxWidth: "md", content: <ConnectionDialog />
  }), [setDialog])
}
