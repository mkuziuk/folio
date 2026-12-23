import type { Book, Clip, Mark, WritingTool } from '../../shared/model'
import { isBookClip } from '../../shared/model'
import { markFromClip } from '../reader/marks'
import { chapterAt, type BookPages, type ReadingState } from '../reader/viewer'
import type { AppState } from '../state'

export type PutNote = (
  mark: Mark,
  expectedCanvas?: string | null,
  original?: Mark,
) => Promise<boolean>

// Reuse the normal note editor's store and the regular, sandboxed import path.
// Tool output alone cannot claim an edit in the conversation.
export async function saveNote(
  tool: Extract<WritingTool, { name: 'add_note' }>,
  app: AppState,
  port: BookPages,
  chapters: ReadingState['chapters'],
  put: PutNote,
  clips: Clip[],
  marks: Mark[],
  signal: AbortSignal,
) {
  const {
    opened,
    library: { settings },
  } = app
  if (!opened) throw new Error('The book has closed.')
  const previous = marks.find((m) => m.id === tool.moveId && m.bookId === opened.id)
  if (tool.moveId && !previous) throw new Error('This note is no longer available.')
  const text = tool.text ?? previous?.note ?? ''
  if (tool.canvas && tool.canvasKey !== previous?.canvas?.key)
    throw new Error('The canvas changed since this question was sent. Reattach the current note.')
  const color = tool.color ?? previous?.color ?? settings.highlightColor
  let mark: Mark
  if (tool.keepAnchor && previous) mark = { ...previous, note: text, color }
  else {
    const location = port.locationFor(tool.page)
    const pageClip: Clip = {
      ...location,
      kind: 'page',
      label: '',
      text: '',
      chapter: chapterAt(chapters, location),
    }
    let clip = pageClip
    if (tool.reference) {
      const attached = clips[tool.reference - 1]
      if (!attached || !isBookClip(attached)) throw new Error('This book reference is unavailable.')
      if (attached.kind !== 'page') {
        clip = attached
        if (attached.markId) {
          const source = marks.find((m) => m.id === attached.markId && m.bookId === opened.id)
          if (!source) throw new Error('This selection has been removed.')
          clip = {
            ...attached,
            kind: source.image ? 'image' : 'text',
            text: source.quote,
            image: source.image,
          }
        } else if (
          attached.query &&
          !attached.boxes &&
          attached.offset === undefined &&
          port.noteAnchor
        ) {
          clip = await port.noteAnchor(tool.page, attached.query, undefined, signal)
        }
      }
    } else if (tool.quote) {
      if (!port.noteAnchor) throw new Error('Select this text in the reader to attach a note.')
      clip = await port.noteAnchor(tool.page, tool.quote, tool.occurrence, signal)
    }
    const anchored = markFromClip(opened.id, clip, color, text)
    mark = previous
      ? { ...previous, ...anchored, id: previous.id, created: previous.created }
      : anchored
  }
  if (tool.canvas) {
    const { applyCanvas, readCanvas } = await import('../canvas/document')
    const initial = previous ? await readCanvas(previous) : []
    signal.throwIfAborted()
    mark.canvas = await applyCanvas(
      tool.canvas,
      initial,
      clips.map((clip) => clip.image),
    )
  }
  if (!text.trim() && !mark.canvas) throw new Error('Provide the note text or a drawing.')
  if (mark.canvas && !mark.image) mark.type = 'note'
  signal.throwIfAborted()
  // Text and color edits can merge with ink arriving from a paired tablet.
  // Moves and drawing replacements must still check the canvas revision.
  const original = tool.keepAnchor && !tool.canvas ? previous : undefined
  if (!(await put(mark, previous?.canvas?.key ?? null, original)))
    throw new Error('Rillo could not save the note.')
  return mark
}

type PreparedBook = Exclude<WritingTool, { name: 'add_note' }>

export async function saveInPlace(
  tool: PreparedBook,
  callId: string,
  app: AppState,
  signal: AbortSignal,
) {
  if (!app.opened) throw new Error('The book has closed.')
  // Open the staged bytes with the actual reader before changing the catalog.
  // A converted or password-protected file must be readable without a prompt.
  const { openSource } = await import('../books')
  const source = await openSource({ ...app.opened, ...tool.info }, async () => null, signal)
  source.dispose()
  signal.throwIfAborted()
  const library = await window.rillo.commitBookEdit(callId)
  app.replace(library)
}

export async function saveRevision(
  tool: PreparedBook,
  app: AppState,
  signal: AbortSignal,
): Promise<Book> {
  const { info } = tool
  const source = app.opened
  try {
    if (!source) throw new Error('The book has closed.')
    const { readMetadata } = await import('../books')
    const metadata = await readMetadata(info, signal)
    signal.throwIfAborted()
    const [result] = await window.rillo.finishImports(
      [
        {
          id: info.id,
          metadata: {
            ...metadata,
            title: source.title.slice(0, 575) + ' — Revised',
            author: source.author,
          },
        },
      ],
      source.folder,
    )
    if ('error' in result) throw new Error(result.error)
    app.replace(await window.rillo.library())
    return result.book
  } catch (e) {
    await window.rillo.abandon(info.id)
    throw e
  }
}
