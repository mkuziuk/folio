// PDF page labels are optional metadata. Keep navigation, annotations, tools
// and citations in one-based file positions even when a label is displayed.
export function distinctLabels(raw: string[] | null, pages: number) {
  if (!raw || raw.length !== pages) return
  const labels = raw.map((label) => {
    if (typeof label !== 'string' || label.length > 64) return ''
    return label
      .normalize('NFC')
      .replace(/[\p{Cc}\p{Cf}]/gu, '')
      .trim()
  })
  if (labels.some((label, index) => label && label !== String(index + 1))) return labels
}

export function labeledPage(page: number, labels?: string[]) {
  const title = 'Page ' + page
  const label = labels?.[page - 1]
  return label && label !== String(page) ? title + ' · ' + label : title
}

type LabelResult = { page: number; problem?: undefined } | { page?: undefined; problem: string }
export function lookupLabel(input: string, labels: string[], limit = labels.length): LabelResult {
  const value = input.normalize('NFC').trim()
  if (!value) return { problem: 'Enter a page label.' }
  let exact = 0,
    folded = 0
  const normalized = value.toLowerCase()
  for (let i = 0; i < Math.min(limit, labels.length); i++) {
    if (labels[i] === value) exact = exact ? -1 : i + 1
    if (labels[i].toLowerCase() === normalized) folded = folded ? -1 : i + 1
  }
  const page = exact || folded
  if (page < 0) return { problem: 'This label repeats. Use the PDF page number.' }
  return page ? { page } : { problem: 'No matching page label.' }
}

export function labelRange(input: string, labels: string[], limit: number) {
  // Try a single label first. Prefixes like "A-12" may include dashes.
  const single = lookupLabel(input, labels, limit)
  if (single.page) return { first: single.page, last: single.page }
  const value = input.trim()
  for (const match of value.matchAll(/[-–—]/g)) {
    const left = lookupLabel(value.slice(0, match.index), labels, limit)
    const right = lookupLabel(value.slice(match.index + 1), labels, limit)
    if (left.page && right.page) return { first: left.page, last: right.page }
  }
  return { problem: single.problem }
}

export function formatLabelRange(first: number, last: number, labels?: string[]) {
  const left = labels ? labels[first - 1] : String(first)
  const right = labels ? labels[last - 1] : String(last)
  if (!left || !right) return ''
  return first === last ? left : left + '–' + right
}

// Compact the usual roman front matter + long run of Arabic numbers. Never
// supply metadata past the spoiler boundary, including the end of a run.
export function labelMap(labels: string[] | undefined, limit: number) {
  if (!labels) return ''
  const parts: string[] = []
  let size = 0
  for (let i = 0; i < Math.min(labels.length, limit); i++) {
    const label = labels[i]
    if (!label) continue
    const start = i
    const numeric = label.match(/^(.*?)([1-9]\d{0,7})$/)
    if (numeric) {
      const prefix = numeric[1],
        number = Number(numeric[2])
      while (i + 1 < limit && labels[i + 1] === prefix + (number + i + 1 - start)) i++
    }
    const entry =
      formatLabelRange(start + 1, i + 1) +
      ' = ' +
      JSON.stringify(formatLabelRange(start + 1, i + 1, labels))
    if (size + entry.length > 2100) {
      parts.push('…')
      break
    }
    size += entry.length + 2
    parts.push(entry)
  }
  return parts.length ? 'PDF pages = printed labels: ' + parts.join(', ') : ''
}
