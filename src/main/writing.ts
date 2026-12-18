import { randomUUID } from 'node:crypto'
import { copyFile, lstat, mkdir, rm } from 'node:fs/promises'
import { join } from 'node:path'
import type { Ask, FullAccess, WritingTool } from '../shared/model'
import type { Storage } from './storage'

/** One confirmed chat in one book. A renderer-provided flag never grants access.
 * The CLI gets a disposable working copy only on a request to edit the book.
 * Folio's content-addressed originals, annotations and chats stay together. */
export class WritingSession {
  readonly grant: FullAccess
  private draft?: Promise<string>
  private abort = new AbortController()

  constructor(
    private storage: Storage,
    private bookId: string,
    chatId: string,
    private directory: string,
  ) {
    this.grant = { full: true, id: randomUUID(), chatId }
  }

  matches(ask: Ask) {
    return (
      !this.abort.signal.aborted &&
      this.bookId === ask.bookId &&
      ask.fullAccess?.full === true &&
      this.grant.id === ask.fullAccess.id &&
      this.grant.chatId === ask.fullAccess.chatId &&
      this.storage.chats(this.bookId).some((chat) => chat.id === this.grant.chatId)
    )
  }

  private async copy() {
    const book = this.storage.book(this.bookId)
    if (book.packed)
      throw new Error(
        'This Markdown book includes local images. Ask for the path to the source folder to edit it with its images.',
      )
    const file = join(this.directory, 'Revision.' + book.extension)
    await mkdir(this.directory, { mode: 0o700 })
    await copyFile(this.storage.file(book.id, 'original'), file)
    return file
  }

  async prepare() {
    this.abort.signal.throwIfAborted()
    const file = await (this.draft ??= this.copy())
    this.abort.signal.throwIfAborted()
    return file
  }

  async stage(): Promise<WritingTool> {
    if (!this.draft) throw new Error('Prepare an editable copy first.')
    const file = await this.draft
    const data = await lstat(file)
    if (!data.isFile() || data.nlink !== 1 || !data.size)
      throw new Error('Expected an edited, regular book file.')
    const signal = this.abort.signal
    signal.throwIfAborted()
    const result = await this.storage.stageRevision(this.bookId, file, signal)
    if (!result.info)
      throw new Error(
        result.error ??
          (result.duplicate?.id === this.bookId
            ? 'The copy is unchanged.'
            : 'This edition is already in the library or being imported.'),
      )
    if (signal.aborted) {
      await this.storage.abandon(result.info.id)
      signal.throwIfAborted()
    }
    return { name: 'save_book_revision', accessId: this.grant.id, info: result.info }
  }

  abandon(id: string) {
    return this.storage.abandon(id)
  }

  revoke() {
    this.abort.abort()
    // An interrupted copy may still hold the file open on Windows. The
    // normal startup cleanup of Imports also removes abandoned drafts.
    if (this.draft)
      void this.draft
        .catch(() => {})
        .then(() =>
          rm(this.directory, { recursive: true, force: true, maxRetries: 3 }).catch(() => {}),
        )
  }
}

export function noteRequest(args: Record<string, unknown>, ask: Ask, limit: number): WritingTool {
  const page = args.page ?? ask.current.page
  if (
    !ask.fullAccess ||
    typeof page !== 'number' ||
    !Number.isSafeInteger(page) ||
    page < 1 ||
    page > limit ||
    typeof args.text !== 'string' ||
    !args.text.trim() ||
    args.text.length > 30000
  )
    throw new Error('Use an accessible page and a note of 1 to 30,000 characters.')
  return { name: 'add_note', accessId: ask.fullAccess.id, page, text: args.text.trim() }
}
