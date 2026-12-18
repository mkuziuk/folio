import { randomUUID } from 'node:crypto'
import { copyFile, lstat, mkdir, rm } from 'node:fs/promises'
import { join } from 'node:path'
import type { Ask, FullAccess, WritingTool } from '../shared/model'
import type { Storage } from './storage'

/** One confirmed chat in one book. A renderer-provided flag never grants access.
 * The CLI gets a disposable working copy only on a request to edit the book.
 * The shelf identity, annotations and chats stay together across edits. */
export class WritingSession {
  readonly grant: FullAccess
  private draft?: Promise<string>
  private turn?: string
  private sourceEdit?: string
  private fromRevision = false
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

  private async copy(previous: Promise<string> | undefined, fromRevision: boolean) {
    if (previous) {
      await previous.catch(() => {})
      await rm(this.directory, { recursive: true, force: true, maxRetries: 3 })
    }
    this.abort.signal.throwIfAborted()
    const book = this.storage.book(this.bookId)
    let source = book
    if (fromRevision) {
      const saved = this.storage
        .history(this.grant.chatId)
        .findLast((m) => m.role === 'assistant' && m.bookId === book.id && m.revisionId)
      if (!saved?.revisionId) throw new Error('No saved separate revision in this chat.')
      source = this.storage.book(saved.revisionId)
      if (source.extension !== book.extension)
        throw new Error('The saved revision is in a different format.')
    }
    this.sourceEdit = book.editId
    const file = join(this.directory, 'Revision.' + book.extension)
    await mkdir(this.directory, { mode: 0o700 })
    await copyFile(this.storage.file(source.id, 'original'), file)
    return file
  }

  async prepare(turn = '', fromRevision = false) {
    this.abort.signal.throwIfAborted()
    // A follow-up must start with the actual current book. In particular a
    // rejected draft or a previous Save a Copy must never silently become it.
    if (this.turn !== turn || !this.draft) {
      this.turn = turn
      this.fromRevision = fromRevision
      this.draft = this.copy(this.draft, fromRevision)
    } else if (this.fromRevision !== fromRevision) {
      throw new Error('An edit with a different source is already in progress.')
    }
    const draft = this.draft
    try {
      const file = await draft
      this.abort.signal.throwIfAborted()
      return file
    } catch (e) {
      // Allow another prepare call after a missing or deleted saved revision.
      if (this.draft === draft) this.turn = undefined
      throw e
    }
  }

  async stage(inPlace = false, turn = ''): Promise<WritingTool> {
    if (!this.draft || this.turn !== turn) throw new Error('Prepare an editable copy first.')
    const file = await this.draft
    const data = await lstat(file)
    if (!data.isFile() || data.nlink !== 1 || !data.size)
      throw new Error('Expected an edited, regular book file.')
    const signal = this.abort.signal
    signal.throwIfAborted()
    if (this.storage.book(this.bookId).editId !== this.sourceEdit)
      throw new Error('The open book has changed. Prepare a fresh edit.')
    const result = await this.storage.stageRevision(this.bookId, file, signal, inPlace)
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
    return {
      name: inPlace ? 'save_book_in_place' : 'save_book_revision',
      accessId: this.grant.id,
      info: result.info,
    }
  }

  commit(id: string) {
    this.abort.signal.throwIfAborted()
    const result = this.storage.commitBookEdit(this.bookId, id)
    this.sourceEdit = id
    return result
  }

  abandon(id: string) {
    return this.storage.abandon(id)
  }

  async revoke() {
    this.abort.abort()
    // An interrupted copy may still hold the file open on Windows. The
    // normal startup cleanup of Imports also removes abandoned drafts.
    if (!this.draft) return
    await this.draft.catch(() => {})
    await rm(this.directory, { recursive: true, force: true, maxRetries: 3 }).catch(() => {})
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
  return { name: 'add_note', accessId: ask.fullAccess.id, page, text: args.text }
}
