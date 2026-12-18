import type { Book, Mark, WritingTool } from '../../shared/model'
import { chapterAt, type BookPages, type ReadingState } from '../reader/viewer'
import type { AppState } from '../state'

// Reuse the normal note editor's store and the regular, sandboxed import path.
// Tool output alone cannot claim an edit in the conversation.
export async function saveNote(
  tool: Extract<WritingTool, { name: 'add_note' }>,
  app: AppState,
  port: BookPages,
  chapters: ReadingState['chapters'],
  put: (mark: Mark) => Promise<boolean>,
) {
  const {
    opened,
    library: { settings },
  } = app
  if (!opened) throw new Error('The book has closed.')
  const location = port.locationFor(tool.page)
  const mark: Mark = {
    ...location,
    id: crypto.randomUUID(),
    bookId: opened.id,
    type: 'note',
    color: settings.highlightColor,
    quote: '',
    chapter: chapterAt(chapters, location),
    note: tool.text,
    created: Date.now(),
  }
  if (!(await put(mark))) throw new Error('Folio could not save the note.')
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
  const library = await window.folio.commitBookEdit(callId)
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
    const [result] = await window.folio.finishImports(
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
    app.replace(await window.folio.library())
    return result.book
  } catch (e) {
    await window.folio.abandon(info.id)
    throw e
  }
}
