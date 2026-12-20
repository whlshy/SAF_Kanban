// Scroll sync between a Markdown source and its rendered preview.
//
// An anchor pairs a scroll offset in the editor (`e`) with one in the preview
// (`p`): where a source line starts and where the block rendered from it
// starts. Between anchors the offset is interpolated, so a tall image or
// diagram in the preview doesn't make the two sides drift apart.

// Anchors from { e, p } pairs, starting at the top of both sides and ending
// where both are scrolled to the bottom. Pairs that would run backwards on
// either side, or past the end of either side, are left out.
export function buildAnchors(pairs, editorMax, previewMax) {
  const anchors = [{ e: 0, p: 0 }]
  let last = anchors[0]
  const sorted = [...pairs].sort((a, b) => a.e - b.e)
  for (const { e, p } of sorted) {
    if (!(e > last.e && p > last.p)) continue
    if (e >= editorMax || p >= previewMax) break
    last = { e, p }
    anchors.push(last)
  }
  if (editorMax > last.e && previewMax > last.p) anchors.push({ e: editorMax, p: previewMax })
  return anchors
}

// The offset on one side (`to`) that matches `y` on the other (`from`).
export function mapScroll(anchors, y, from = "e", to = "p") {
  if (!anchors || anchors.length < 2) return 0
  if (y <= anchors[0][from]) return anchors[0][to]
  for (let i = 1; i < anchors.length; i++) {
    const a = anchors[i - 1]
    const b = anchors[i]
    if (y <= b[from]) {
      const span = b[from] - a[from]
      return span > 0 ? a[to] + ((b[to] - a[to]) * (y - a[from])) / span : b[to]
    }
  }
  return anchors[anchors.length - 1][to]
}
