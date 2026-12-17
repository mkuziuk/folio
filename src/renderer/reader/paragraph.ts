type Line = {
  start: HTMLElement
  end: HTMLElement
  left: number
  right: number
  top: number
  height: number
}

// PDF.js and Vision expose positioned text runs. Group adjacent runs into
// lines in their native (unrotated) layer, then grow a paragraph around the
// clicked line. A column change, heading or larger gap stops the expansion.
function adjacent(a: Line, b: Line) {
  const larger = Math.max(a.height, b.height),
    smaller = Math.min(a.height, b.height)
  const step = b.top - a.top
  if (smaller < larger * 0.78 || step < smaller * 0.72 || step > larger * 1.58) return false
  const aligned = Math.min(Math.abs(a.left - b.left), Math.abs(a.right - b.right)) < larger * 1.65
  return aligned && Math.max(a.left, b.left) < Math.min(a.right, b.right)
}

export function paragraphRange(target: HTMLElement) {
  const range = document.createRange()
  range.selectNodeContents(target)
  const layer = target.closest('.textLayer')
  if (!layer) return range
  const runs = Array.from(layer.querySelectorAll<HTMLElement>('span:not(.markedContent)')).filter(
    (el) => !!el.textContent?.trim() && !el.querySelector('span'),
  )
  const index = runs.indexOf(target)
  if (index < 0) return range
  const lines: Line[] = []
  let clicked = -1
  // Bound layout work even when a PDF positions every glyph separately.
  for (let i = Math.max(0, index - 400); i < Math.min(index + 401, runs.length); i++) {
    const run = runs[i]
    const height = run.offsetHeight,
      top = run.offsetTop,
      left = run.offsetLeft
    if (!height) continue
    const width =
      run.offsetWidth * Math.abs(new DOMMatrixReadOnly(getComputedStyle(run).transform).a)
    const right = left + width
    const prev = lines.at(-1)
    if (
      prev &&
      Math.abs(prev.top - top) < Math.max(prev.height, height) * 0.38 &&
      Math.max(prev.left - right, left - prev.right) < height * 1.65
    ) {
      prev.left = Math.min(left, prev.left)
      prev.right = Math.max(right, prev.right)
      prev.end = run
    } else lines.push({ start: run, end: run, left, right, top, height })
    if (i === index) clicked = lines.length - 1
  }
  if (clicked < 0) return range
  let first = clicked,
    last = clicked
  while (first > 0 && clicked - first < 40 && adjacent(lines[first - 1], lines[first])) first--
  while (last + 1 < lines.length && last - clicked < 40 && adjacent(lines[last], lines[last + 1]))
    last++
  const start = lines[first].start,
    end = lines[last].end
  range.setStart(start, 0)
  range.setEnd(end, end.childNodes.length)
  return range
}
