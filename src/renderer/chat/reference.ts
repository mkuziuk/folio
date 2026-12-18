import type { ReferenceSource, ReferenceTool, ToolResult } from '../../shared/model'
import type { FixedSource } from '../books/types'
import { fixedImage } from '../books/media'

export const sectionLength = 4500
const fold = (s: string) => s.normalize('NFKC').toLowerCase().replaceAll('ё', 'е')
const fail = (text: string): ToolResult => ({ error: true, text })

/** Decode one explicitly requested file in the sandboxed renderer. Return only
 * selected excerpts (or a single rendered page) to the Codex process. */
export async function consultReference(
  { file, action }: ReferenceTool,
  abort: AbortSignal,
  record: (source: ReferenceSource) => void,
): Promise<ToolResult> {
  const signal = AbortSignal.any([abort, AbortSignal.timeout(50_000)])
  let pdf: FixedSource | undefined
  try {
    signal.throwIfAborted()
    let content = ''
    if (/\.pdf$/i.test(file.name)) {
      const { pdfSource } = await import('../books/pdf')
      signal.throwIfAborted()
      pdf = await pdfSource(file, undefined, true, signal)
    } else {
      content = new TextDecoder('utf-8', { fatal: true }).decode(file.bytes)
      if (content.includes('\0')) return fail('This is not a plain text file.')
    }
    const total = pdf?.pages ?? Math.ceil(content.length / sectionLength)
    const unit = pdf ? 'PDF page' : 'text section'
    const first = action.name === 'view_reference' ? action.page : action.first
    const last = action.name === 'read_reference' ? action.last : first
    if (first < 1 || last < first || last > total || last - first >= 5)
      return fail('Choose up to five consecutive ' + unit + 's between 1 and ' + total + '.')
    const excerpts: { number: number; text: string }[] = []
    let image: string | undefined
    let next: number | undefined
    if (action.name === 'view_reference') {
      if (!pdf) return fail('Only PDF pages can be viewed as images.')
      image = await fixedImage(pdf, action.page)
      excerpts.push({ number: action.page, text: 'Page image attached.' })
    } else {
      const query = action.name === 'search_reference' ? fold(action.query) : undefined
      const end = query ? Math.min(first + 79, total) : last
      for (let n = first; n <= end; n++) {
        signal.throwIfAborted()
        const text = pdf
          ? await pdf.text(n)
          : content.slice((n - 1) * sectionLength, n * sectionLength)
        if (query) {
          const line = text.replace(/\s+/gu, ' ')
          const match = fold(line).indexOf(query)
          if (match >= 0)
            excerpts.push({
              number: n,
              text: line.slice(Math.max(0, match - 160), match + query.length + 240),
            })
          next = n < total ? n + 1 : undefined
          if (excerpts.length >= 12) break
        } else {
          excerpts.push({
            number: n,
            text:
              text.trim().slice(0, Math.floor(19000 / (end - first + 1))) ||
              'No searchable text on this page. Use the PDF image tool if available.',
          })
        }
      }
    }
    signal.throwIfAborted()
    if (excerpts.length) record({ name: file.name, pages: excerpts.map((e) => e.number) })
    return { text: JSON.stringify({ filename: file.name, unit, total, excerpts, next }), image }
  } catch {
    return fail(
      signal.aborted
        ? 'Document lookup stopped.'
        : 'Unable to read this file. Choose an unlocked PDF or UTF-8 text file.',
    )
  } finally {
    pdf?.dispose()
  }
}
