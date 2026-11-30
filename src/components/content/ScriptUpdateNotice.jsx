import React from 'react'
import { useAtomValue } from 'jotai'
import { SystemUpdateAltOutlined as UpdateIcon } from '@mui/icons-material'
import { langAtom, useT } from '@/i18n'
import { missingScriptFeatures, updateScriptUrl } from '@/lib/scriptVersion'
import { useScriptVersion } from '@/data/useScriptVersion'

const linkClass = "font-medium text-blue-600 underline underline-offset-2 hover:text-blue-700 dark:text-[#58a6ff] dark:hover:text-blue-300"

// Above a Google Sheet board whose Apps Script is older than the latest: what
// updating it adds, how to update, and a way to stop being told (until a
// newer script comes out).
export function ScriptUpdateNotice({ version, latest, onDismiss }) {
  const t = useT()
  const lang = useAtomValue(langAtom)
  const features = missingScriptFeatures(version).map((feature) => t(feature.key)).join(t("script.update.separator"))

  return (
    <div role="status" data-slot="script-update-notice" className="mb-3 flex shrink-0 flex-wrap items-center justify-between gap-2 rounded-md border border-blue-500/30 bg-blue-500/10 px-3 py-2 text-xs text-foreground dark:border-blue-400/30 dark:bg-blue-400/10">
      <span className="flex items-center gap-2">
        <UpdateIcon sx={{ fontSize: 16 }} className="shrink-0 text-blue-600 dark:text-blue-400" />
        <span>{t("script.update.notice", { version, latest, features })}</span>
      </span>
      <span className="flex shrink-0 items-center gap-3">
        <a href={updateScriptUrl(lang)} target="_blank" rel="noopener noreferrer" className={linkClass}>
          {t("script.update.how")}
        </a>
        <button type="button" onClick={onDismiss} className="text-muted-foreground underline-offset-2 hover:underline">
          {t("script.update.dismiss")}
        </button>
      </span>
    </div>
  )
}

// Under the Apps Script field in Settings: the version the saved deployment
// runs, asked afresh when Settings opens.
export function ScriptVersionStatus({ board, source }) {
  const t = useT()
  const lang = useAtomValue(langAtom)
  const { version, latest, recheck } = useScriptVersion(board, source)
  const [checking, setChecking] = React.useState(true)

  React.useEffect(() => {
    let active = true
    recheck().finally(() => active && setChecking(false))
    return () => { active = false }
    // Once per opening of Settings.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  const text = version === null
    ? t(checking ? "script.version.checking" : "script.version.unknown")
    : version >= latest
      ? t("script.version.latest", { version })
      : t("script.version.older", { version, latest })

  return (
    <div data-slot="script-version" className="-mt-1 mb-4 flex flex-wrap items-center gap-x-2 text-xs text-muted-foreground">
      <span>{text}</span>
      {version !== null && version < latest && (
        <a href={updateScriptUrl(lang)} target="_blank" rel="noopener noreferrer" className={linkClass}>
          {t("script.update.how")}
        </a>
      )}
    </div>
  )
}
