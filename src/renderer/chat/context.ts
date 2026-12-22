import type {
  BookLookup,
  BookTool,
  ChatOptions,
  Citation,
  Clip,
  Message,
  Model,
  ToolResult,
} from '../../shared/model'
import { clean, isBookClip } from '../../shared/model'
import { labelMap, labelRange } from '../../shared/pageLabels'
import type { ReadingState, BookPages } from '../reader/viewer'

export const maxClips = 8

export function resolveOptions(models: Model[], preferred: ChatOptions) {
  const match = models.find((m) => m.id === preferred.model)
  const model = match ?? models.find((m) => m.default) ?? models[0]
  if (!model) return
  const effort = model.efforts.includes(preferred.effort) ? preferred.effort : model.defaultEffort
  // A new or unavailable model must never silently select a paid speed tier.
  const tier =
    model.speeds.find((s) => s.id === (match ? preferred.speed : 'default')) ?? model.speeds[0]
  return { model, tier, options: { model: model.id, effort, speed: tier.id } }
}

export function clipAt(clip: Clip, page: number): Clip {
  if (!isBookClip(clip) || page === clip.page) return clip
  const label =
    clip.kind === 'page' ? 'Page ' + page : clip.label.replace(/p\.\s*\d+/, 'p. ' + page)
  return { ...clip, page, label }
}

export function pageRange(value: string, pages: number, available: number, labels?: string[]) {
  if (labels) {
    const result = labelRange(value, labels, pages)
    if (!result.first || !result.last) return { problem: result.problem || 'Enter a page label.' }
    if (result.last < result.first) return { problem: 'Enter the labels in reading order.' }
    return pageNumbers(result.first, result.last, pages, available)
  }
  const pair = value.trim().match(/^(\d+)\s*(?:[-–—]\s*(\d+))?$/)
  if (!pair) return { problem: 'Enter a page or range, such as 3–5.' }
  const first = Number(pair[1]),
    last = Number(pair[2] || first)
  return pageNumbers(first, last, pages, available)
}
function pageNumbers(first: number, last: number, pages: number, available: number) {
  if (first <= 0 || last > pages || last < first)
    return { problem: 'Choose pages between 1 and ' + pages + '.' }
  if (last - first + 1 > available)
    return {
      problem: available
        ? 'You can add ' + available + ' more ' + (available === 1 ? 'page.' : 'pages.')
        : 'Remove a reference to add another.',
    }
  return { numbers: Array.from({ length: last - first + 1 }, (_, i) => first + i) }
}

export function contentsFor(reading: ReadingState, last: number) {
  const chapters = reading.chapters
    .filter((c) => c.page <= last)
    .map(
      ({ page, label, depth }) =>
        '  '.repeat(Math.min(4, Math.max(0, depth ?? 0))) + page + ' · ' + clean(label),
    )
    .join('\n')
  return [labelMap(reading.pageLabels, last), chapters].filter(Boolean).join('\n')
}

// A pinned page can become several pages after a change of type size. A
// PDF selection can also span two pages. Check its far end as well as its start.
export function withinLimit(clip: Clip, port: BookPages, last: number) {
  if (!isBookClip(clip)) return true
  if (port.pageFor(clip) > last || clip.boxes?.some((b) => (b.page ?? clip.page) > last))
    return false
  const end = clip.endOffset ?? clip.span?.end
  if (end === undefined) return true
  const boundary = port.locationFor(last + 1).offset
  return boundary === undefined || end <= boundary
}

export function priorTurns(
  messages: Message[],
  port: BookPages,
  last: number,
  currentEdit?: string,
) {
  const history: (Pick<Message, 'role' | 'text'> & { saved?: string[] })[] = []
  let skipAnswer = false
  for (const message of messages.slice(-20)) {
    if (message.interrupted) continue
    if (message.role === 'user') {
      skipAnswer = !!message.readAt && port.pageFor(message.readAt) > last
      if (skipAnswer) continue
    } else if (
      skipAnswer ||
      message.citations?.some((loc) => port.pageFor(loc) > last) ||
      message.lookups?.some((entry) => entry.locations.some((loc) => port.pageFor(loc) > last))
    )
      continue
    const refs = message.clips?.flatMap((clip) => {
      if (!withinLimit(clip, port, last)) {
        skipAnswer = true
        return []
      }
      if (clip.kind === 'reply') return ['[Quoted Codex reply] ' + clip.text.slice(0, 1200)]
      if (clip.kind === 'file')
        return ['[Attachment: ' + clip.label + '] ' + clip.text.slice(0, 1200)]
      return ['[p. ' + port.pageFor(clip) + '] ' + (clip.text || clip.label).slice(0, 1200)]
    })
    const saved: string[] = []
    if (message.role === 'assistant') {
      if (message.revisionId) saved.push('Separate revision saved to the shelf')
      if (message.bookEditId)
        saved.push(
          message.bookEditId === currentEdit
            ? 'Open book updated in place'
            : 'An earlier in-place edit was saved and has since been replaced or undone',
        )
      if (message.noteIds?.length) saved.push('Note saved in Rillo')
    }
    history.push({
      ...(saved.length ? { saved } : {}),
      role: message.role,
      text: [
        message.text,
        ...(message.visuals?.map((visual) => '[Visual: ' + visual.title + ']') ?? []),
        ...(refs ?? []),
      ]
        .join('\n')
        .slice(0, 4000),
    })
  }
  return history.slice(-18)
}

// Bind only bracketed page references. The page prefix distinguishes a
// reference from years, note numbers, formulas and ordinary numeric lists.
const citationPattern =
  /\[(?:pp?|pages?)\.?\s*(\d{1,7}(?:\s*(?:[,;–—-]|and)\s*(?:(?:pp?|pages?)\.?\s*)?\d{1,7}){0,14})\s*\](?!\()/gi

export function* pageReferences(text: string) {
  for (const match of text.matchAll(citationPattern)) {
    const parts = match[1].split(/(\d+)/)
    const pages: { page: number; separator: string }[] = []
    for (let i = 1; i < parts.length; i += 2) {
      const separator = i === 1 ? '' : /[–—-]/.test(parts[i - 1]) ? '–' : ', '
      pages.push({ page: Number(parts[i]), separator })
    }
    yield { index: match.index, end: match.index + match[0].length, pages }
  }
}

/** Keep text offsets, so an old citation can survive a layout or font change. */
export function citationsFor(
  text: string,
  limit: number,
  anchors: Map<number, Citation>,
  port?: Pick<BookPages, 'locationFor'>,
) {
  const citations: Citation[] = []
  const seen = new Set<number>()
  for (const group of pageReferences(text)) {
    for (const { page } of group.pages) {
      if (page < 1 || page > limit || seen.has(page)) continue
      seen.add(page)
      const location = anchors.get(page) ?? port?.locationFor(page) ?? { page }
      citations.push({ ...location, page })
      if (seen.size >= 100) return citations
    }
  }
  return citations
}

type BookAccess = {
  port: BookPages
  last: number
  contents: string
  signal: AbortSignal
  images: boolean
  anchors: Map<number, Citation>
  record?: (entry: BookLookup) => void
}

export async function consultBook(tool: BookTool, ctx: BookAccess): Promise<ToolResult> {
  const { port, last, signal, anchors } = ctx
  signal.throwIfAborted()
  const check = (page: number) => Number.isSafeInteger(page) && page >= 1 && page <= last
  const outOfBounds = { text: 'This page is outside the accessible range.', error: true }
  const describe = (c: Clip) => {
    if (!anchors.has(c.page)) anchors.set(c.page, { page: c.page, offset: c.offset })
    return (
      '[p. ' +
      c.page +
      '] ' +
      (c.chapter ? c.chapter + '\n' : '') +
      (c.text || 'No text layer on this page.')
    )
  }
  if (tool.name === 'book_contents') {
    ctx.record?.({ kind: 'contents', locations: [] })
    return { text: ctx.contents || 'This book has no table of contents.' }
  }
  if (tool.name === 'search_book') {
    const matches = await port.search(tool.query, { limit: 28, lastPage: last, signal })
    signal.throwIfAborted()
    const locations = new Map<number, Citation>()
    const lines = matches
      .filter((hit) => check(hit.page))
      .map((hit) => {
        const location = { page: hit.page, offset: hit.offset, span: hit.span, query: tool.query }
        if (!anchors.has(hit.page)) anchors.set(hit.page, location)
        if (!locations.has(hit.page)) locations.set(hit.page, location)
        return '[p. ' + hit.page + '] ' + clean(hit.before + hit.match + hit.after)
      })
    ctx.record?.({ kind: 'search', query: tool.query, locations: [...locations.values()] })
    return {
      text:
        lines.join('\n') || 'No matches in the searchable text. Scans may need a visual lookup.',
    }
  }
  if (tool.name === 'view_page') {
    if (!ctx.images || !check(tool.page)) return outOfBounds
    const clip = await port.getPage(tool.page, true)
    signal.throwIfAborted()
    ctx.record?.({
      kind: clip.image ? 'visual' : 'text',
      locations: [{ page: clip.page, offset: clip.offset }],
    })
    return {
      text: describe(clip) + (clip.image ? '' : '\nThis page has no illustrations.'),
      image: clip.image,
    }
  }
  const end = tool.last ?? tool.first
  if (!check(tool.first) || !check(end) || end < tool.first || end - tool.first > 4)
    return outOfBounds
  const result: string[] = []
  const locations: Citation[] = []
  for (let page = tool.first; page <= end; page++) {
    const clip = await port.getPage(page)
    signal.throwIfAborted()
    locations.push({ page: clip.page, offset: clip.offset })
    result.push(describe(clip).slice(0, Math.floor(25500 / (end - tool.first + 1))))
  }
  ctx.record?.({ kind: 'text', locations })
  return { text: result.join('\n\n') }
}
