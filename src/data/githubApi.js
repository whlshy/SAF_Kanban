import { DataError } from './errors.js'

// GitHub REST API v3 client with per-URL ETag/If-None-Match caching (304 Not
// Modified), RFC 8288 cursor Link pagination, same-origin guard, and rich
// DataError classification. Uses strictly relative `.js` imports for Node ESM.

export const DEFAULT_GITHUB_API_BASE = "https://api.github.com"
export const GITHUB_API_VERSION = "2022-11-28"
export const GITHUB_ACCEPT = "application/vnd.github+json"

export const GITHUB_ERROR_MESSAGES = Object.freeze({
  GITHUB_OFFLINE: "You are offline. Reconnect to sync with GitHub.",
  GITHUB_READ_ONLY: "This GitHub board is read-only. Add a Personal Access Token in board settings to make changes.",
  GITHUB_NETWORK: "Could not reach GitHub. Check your internet connection and try again.",
  GITHUB_UNAUTHORIZED: "GitHub token is invalid or expired. Update your Personal Access Token in board settings.",
  GITHUB_RATE_LIMIT: "GitHub API rate limit exceeded. Try again after {reset}.",
  GITHUB_RATE_LIMIT_GENERIC: "GitHub API rate limit exceeded. Try again later or add a Personal Access Token.",
  GITHUB_FORBIDDEN: "GitHub denied access to this repository ({message}). Check your token permissions (Issues: Read and write).",
  GITHUB_NOT_FOUND: "GitHub repository or issue not found. If this is a private repository, add a Personal Access Token with access.",
  GITHUB_ISSUES_DISABLED: "Issues are disabled for this GitHub repository.",
  GITHUB_VALIDATION: "GitHub rejected the request: {message}",
  GITHUB_PR_NOT_ISSUE: "Item #{number} is a Pull Request, not an Issue.",
  GITHUB_STATUS_LABEL_COLLISION: "Label \"{label}\" is reserved for a board column status and cannot be managed as a regular label.",
  GITHUB_UNKNOWN_COLUMN: "Column \"{column}\" does not exist on this GitHub board.",
  GITHUB_API_ERROR: "GitHub API error (HTTP {status}): {message}",
})

function interpolate(template, params = {}) {
  return String(template || "").replace(/\{(\w+)\}/g, (_, key) => String(params[key] ?? ""))
}

export function makeGitHubError(code, { status, params = {}, translate } = {}) {
  const fallback = interpolate(GITHUB_ERROR_MESSAGES[code] || GITHUB_ERROR_MESSAGES.GITHUB_API_ERROR, {
    status: status ?? "",
    ...params,
  })
  const i18nKey = `githubError.${code}`
  const translated = typeof translate === "function" ? translate(i18nKey, params, fallback) : ""
  const message = translated && translated !== i18nKey ? translated : fallback
  return Object.assign(new DataError(message), {
    code,
    ...(status !== undefined ? { status } : {}),
    params,
  })
}

// Parses RFC 8288 `Link` header and returns the exact `rel="next"` URL or null.
export function parseNextLink(linkHeader) {
  if (!linkHeader || typeof linkHeader !== "string") return null
  const parts = linkHeader.split(",")
  for (const part of parts) {
    const match = part.match(/<([^>]+)>/)
    if (!match) continue
    if (/;\s*rel\s*=\s*(?:"next"|next)(?:\s*;|\s*$)/i.test(part)) {
      return match[1].trim()
    }
  }
  return null
}

function getHeader(headers, name) {
  if (!headers) return null
  if (typeof headers.get === "function") {
    return headers.get(name)
  }
  const target = name.toLowerCase()
  for (const [key, value] of Object.entries(headers)) {
    if (key.toLowerCase() === target) return value
  }
  return null
}

function formatResetTime(resetHeader, retryAfterHeader) {
  if (resetHeader) {
    const epochSeconds = Number(resetHeader)
    if (Number.isFinite(epochSeconds) && epochSeconds > 0) {
      const date = new Date(epochSeconds * 1000)
      const hh = String(date.getHours()).padStart(2, "0")
      const mm = String(date.getMinutes()).padStart(2, "0")
      return `${hh}:${mm}`
    }
  }
  if (retryAfterHeader) {
    const seconds = Number(retryAfterHeader)
    if (Number.isFinite(seconds) && seconds > 0) {
      return `${Math.ceil(seconds)}s`
    }
    const trimmed = String(retryAfterHeader).trim()
    if (trimmed) return trimmed
  }
  return ""
}

function formatValidationMessage(body, fallbackStatusText) {
  const details = []
  if (Array.isArray(body?.errors)) {
    for (const err of body.errors) {
      if (typeof err === "string" && err.trim()) {
        details.push(err.trim())
      } else if (err && typeof err === "object") {
        const piece = err.message || [err.resource, err.field, err.code].filter(Boolean).join(" ")
        if (piece) details.push(piece)
      }
    }
  }
  const base = String(body?.message || fallbackStatusText || "Validation Failed").trim()
  return details.length ? `${base} (${details.join("; ")})` : base
}

function classifyHttpError(status, headers, body, statusText, translate) {
  const serverMsg = String(body?.message || statusText || `HTTP ${status}`).trim()

  if (status === 401) {
    return makeGitHubError("GITHUB_UNAUTHORIZED", { status, translate })
  }

  const remaining = getHeader(headers, "x-ratelimit-remaining")
  const resetHeader = getHeader(headers, "x-ratelimit-reset")
  const retryAfter = getHeader(headers, "retry-after")
  const isRateLimit = status === 429
    || (status === 403 && (remaining === "0" || Boolean(retryAfter) || /rate limit/i.test(serverMsg)))

  if (isRateLimit) {
    const reset = formatResetTime(resetHeader, retryAfter)
    if (reset) {
      return makeGitHubError("GITHUB_RATE_LIMIT", { status, params: { reset }, translate })
    }
    return makeGitHubError("GITHUB_RATE_LIMIT_GENERIC", { status, translate })
  }

  if (status === 403) {
    return makeGitHubError("GITHUB_FORBIDDEN", { status, params: { message: serverMsg }, translate })
  }

  if (status === 404) {
    return makeGitHubError("GITHUB_NOT_FOUND", { status, params: { message: serverMsg }, translate })
  }

  if (status === 410) {
    return makeGitHubError("GITHUB_ISSUES_DISABLED", { status, translate })
  }

  if (status === 422) {
    return makeGitHubError("GITHUB_VALIDATION", {
      status,
      params: { message: formatValidationMessage(body, statusText) },
      translate,
    })
  }

  return makeGitHubError("GITHUB_API_ERROR", {
    status,
    params: { status, message: serverMsg },
    translate,
  })
}

export function createGitHubApi({
  token = "",
  apiBase = DEFAULT_GITHUB_API_BASE,
  fetch: fetchOpt,
  fetchImpl,
  translate,
} = {}) {
  const doFetch = fetchOpt || fetchImpl || globalThis.fetch
  const cleanToken = String(token ?? "").trim()
  const base = String(apiBase || DEFAULT_GITHUB_API_BASE).replace(/\/+$/, "")
  const baseOrigin = new URL(base).origin
  const etagCache = new Map()

  const resolveUrl = (pathOrUrl) => {
    const target = String(pathOrUrl ?? "").trim()
    if (/^https?:\/\//i.test(target)) {
      let parsed
      try {
        parsed = new URL(target)
      } catch {
        throw makeGitHubError("GITHUB_NETWORK", { translate })
      }
      // Same-origin guard prevents cursor `Link` headers from ever leaking PATs.
      if (parsed.origin !== baseOrigin) {
        throw makeGitHubError("GITHUB_NETWORK", { translate })
      }
      return parsed.toString()
    }
    return `${base}${target.startsWith("/") ? "" : "/"}${target}`
  }

  const request = async (method, pathOrUrl, { body, skipCache = false } = {}) => {
    const upperMethod = String(method || "GET").toUpperCase()
    const url = resolveUrl(pathOrUrl)

    if (upperMethod !== "GET" && globalThis.navigator?.onLine === false) {
      throw makeGitHubError("GITHUB_OFFLINE", { translate })
    }

    const headers = {
      Accept: GITHUB_ACCEPT,
      "X-GitHub-Api-Version": GITHUB_API_VERSION,
    }
    if (cleanToken) {
      headers.Authorization = `Bearer ${cleanToken}`
    }
    if (body !== undefined) {
      headers["Content-Type"] = "application/json"
    }

    const cached = upperMethod === "GET" && !skipCache ? etagCache.get(url) : undefined
    if (cached?.etag) {
      headers["If-None-Match"] = cached.etag
    }

    let response
    try {
      response = await doFetch(url, {
        method: upperMethod,
        headers,
        ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
      })
    } catch {
      const code = globalThis.navigator?.onLine === false ? "GITHUB_OFFLINE" : "GITHUB_NETWORK"
      throw makeGitHubError(code, { translate })
    }

    if (response.status === 304) {
      if (cached) {
        return {
          status: 304,
          data: cached.data,
          nextUrl: cached.nextUrl,
          fromCache: true,
        }
      }
      return request(upperMethod, url, { body, skipCache: true })
    }

    if (!response.ok) {
      const errBody = await response.json().catch(() => null)
      throw classifyHttpError(response.status, response.headers, errBody, response.statusText, translate)
    }

    if (response.status === 204) {
      return { status: 204, data: null, nextUrl: null, fromCache: false }
    }

    const data = await response.json().catch(() => null)
    const etag = getHeader(response.headers, "etag")
    const nextUrl = parseNextLink(getHeader(response.headers, "link"))

    if (upperMethod === "GET" && etag) {
      etagCache.set(url, { etag, data, nextUrl })
    }

    return {
      status: response.status,
      data,
      nextUrl,
      fromCache: false,
    }
  }

  const paginate = async (path, { maxPages = 20, filterItem, limit } = {}) => {
    const items = []
    let url = path
    let pages = 0

    while (url && pages < maxPages) {
      const res = await request("GET", url)
      pages += 1
      const list = Array.isArray(res.data) ? res.data : []
      for (const item of list) {
        if (filterItem && !filterItem(item)) continue
        items.push(item)
        if (limit && items.length >= limit) {
          return items.slice(0, limit)
        }
      }
      url = res.nextUrl
    }

    return items
  }

  const invalidate = (match) => {
    if (!match) {
      etagCache.clear()
      return
    }
    for (const url of etagCache.keys()) {
      if (url.includes(match)) etagCache.delete(url)
    }
  }

  return {
    request,
    paginate,
    invalidate,
    clearCache: () => etagCache.clear(),
    cacheSize: () => etagCache.size,
  }
}
