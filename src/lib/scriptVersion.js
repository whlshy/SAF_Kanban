// Which Apps Script version a Google Sheet board runs, and what updating it
// would add. The site asks the script with `action=info` (v2 and later answer
// with their version; v1 answers with an error, and changes nothing), at most
// once a day per script, and remembers the answer in this browser.

// Keep in step with SCRIPT_VERSION in apps-script/Code.gs (a test checks).
export const LATEST_SCRIPT_VERSION = 7

// What each version adds that people notice, oldest first (i18n keys).
export const SCRIPT_FEATURES = [
  { version: 2, key: "script.feature.v2" },
  { version: 3, key: "script.feature.v3" },
  { version: 4, key: "script.feature.v4" },
  { version: 5, key: "script.feature.v5" },
  { version: 6, key: "script.feature.v6" },
  { version: 7, key: "script.feature.v7" },
]

export const CHECK_EVERY_MS = 24 * 60 * 60 * 1000

// How to update the script, in the README of each language.
export const UPDATE_SCRIPT_URL = {
  "zh-TW": "https://github.com/whlshy/SAF_Kanban/blob/main/README.md#更新-apps-script",
  en: "https://github.com/whlshy/SAF_Kanban/blob/main/README.en.md#update-the-apps-script",
}
export const updateScriptUrl = (lang) => UPDATE_SCRIPT_URL[lang] || UPDATE_SCRIPT_URL.en

export const missingScriptFeatures = (version) =>
  SCRIPT_FEATURES.filter((feature) => feature.version > version)

// The version from the script's answer to `action=info`: a number, 1 for a
// script too old to know the action, or null when it couldn't be reached or
// didn't answer with JSON (then nothing is shown).
export function scriptVersionFromInfo(response) {
  const body = response?.ok ? response.body : null
  if (!body || typeof body !== "object") return null
  if (body.status === "success" && body.action === "info") {
    const version = Number(body.version)
    return Number.isFinite(version) && version >= 2 ? Math.floor(version) : 2
  }
  if (body.status === "error" && body.version === undefined) return 1
  return null
}

// Whether the remembered answer is too old to rely on.
export const needsCheck = (entry, now) =>
  !entry || !Number.isFinite(entry.checkedAt) || now - entry.checkedAt >= CHECK_EVERY_MS || now < entry.checkedAt

// Whether to tell people about a newer script. Dismissing it holds until a
// version newer than the one current at the time comes out.
export const shouldShowUpdate = (entry) =>
  Number.isFinite(entry?.version) &&
  entry.version < LATEST_SCRIPT_VERSION &&
  !(entry.dismissedFor >= LATEST_SCRIPT_VERSION)
