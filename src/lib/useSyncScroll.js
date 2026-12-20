import { useEffect, useRef } from 'react'
import { buildAnchors, mapScroll } from './syncScroll'

// Where each source line starts inside a textarea, measured on a hidden copy
// that wraps lines exactly as the textarea does.
function lineTops(textarea) {
  const style = getComputedStyle(textarea)
  const mirror = document.createElement("div")
  for (const prop of ["fontFamily", "fontSize", "fontWeight", "fontStyle", "letterSpacing", "lineHeight",
    "textTransform", "wordSpacing", "tabSize", "textIndent", "paddingLeft", "paddingRight", "wordBreak"]) {
    mirror.style[prop] = style[prop]
  }
  Object.assign(mirror.style, {
    position: "absolute", top: "0", left: "-10000px", visibility: "hidden",
    boxSizing: "border-box", width: `${textarea.clientWidth}px`, padding: `0 ${style.paddingRight} 0 ${style.paddingLeft}`,
    border: "0", whiteSpace: "pre-wrap", overflowWrap: "break-word",
  })
  for (const line of String(textarea.value).split("\n")) {
    const row = document.createElement("div")
    row.textContent = line || "\u200b"
    mirror.appendChild(row)
  }
  document.body.appendChild(mirror)
  const tops = Array.from(mirror.children, (row) => row.offsetTop)
  mirror.remove()
  return tops
}

// Keeps a Markdown textarea and its preview scrolled to the same place. The
// preview's blocks carry the source line they start on (data-line), which
// MarkdownContent adds with `sourceLines`. Scrolling either side moves the
// other; the side being moved doesn't echo back.
export default function useSyncScroll(editorRef, previewRef, text, enabled) {
  const cache = useRef({ key: "", anchors: null })
  const lock = useRef({ side: null, until: 0 })
  const syncFromEditor = useRef(() => {})

  useEffect(() => {
    if (!enabled) return undefined
    const editor = editorRef.current
    const preview = previewRef.current
    if (!editor || !preview) return undefined

    const anchors = () => {
      // Images and diagrams load late and change the preview's height, so the
      // anchors are measured again whenever either side's size changes.
      const key = [editor.value.length, editor.scrollHeight, editor.clientWidth, preview.scrollHeight, preview.clientWidth].join("|")
      if (cache.current.key === key && cache.current.anchors) return cache.current.anchors
      const tops = lineTops(editor)
      const box = preview.getBoundingClientRect()
      const previewPad = parseFloat(getComputedStyle(preview).paddingTop) || 0
      const pairs = []
      preview.querySelectorAll("[data-line]").forEach((el) => {
        const line = Number(el.getAttribute("data-line"))
        if (!line || line > tops.length) return
        pairs.push({ e: tops[line - 1], p: el.getBoundingClientRect().top - box.top + preview.scrollTop - previewPad })
      })
      const result = buildAnchors(pairs, editor.scrollHeight - editor.clientHeight, preview.scrollHeight - preview.clientHeight)
      cache.current = { key, anchors: result }
      return result
    }

    const follow = (from, to, fromKey, toKey, side) => () => {
      const now = performance.now()
      if (lock.current.side && lock.current.side !== side && now < lock.current.until) return
      lock.current = { side, until: now + 120 }
      const target = Math.round(mapScroll(anchors(), from.scrollTop, fromKey, toKey))
      if (Math.abs(to.scrollTop - target) > 1) to.scrollTop = target
    }
    const onEditor = follow(editor, preview, "e", "p", "editor")
    const onPreview = follow(preview, editor, "p", "e", "preview")
    syncFromEditor.current = onEditor
    editor.addEventListener("scroll", onEditor, { passive: true })
    preview.addEventListener("scroll", onPreview, { passive: true })
    return () => {
      editor.removeEventListener("scroll", onEditor)
      preview.removeEventListener("scroll", onPreview)
      syncFromEditor.current = () => {}
    }
  }, [enabled, editorRef, previewRef])

  // While typing, the preview follows the editor once it has re-rendered.
  useEffect(() => {
    if (!enabled) return undefined
    cache.current.key = ""
    const frame = requestAnimationFrame(() => syncFromEditor.current())
    return () => cancelAnimationFrame(frame)
  }, [text, enabled])
}
