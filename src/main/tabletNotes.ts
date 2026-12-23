import { isDeepStrictEqual } from 'node:util'
import type { Mark } from '../shared/model'
import { checkCanvas, type Picture } from '../shared/canvas'
import {
  canvasOnly,
  readTools,
  sameNote,
  type TabletChange,
  type TabletEvent,
  type TabletHandoff,
  type TabletSave,
  type PickerReply,
} from '../shared/tablet'
import type { Storage } from './storage'
import { TabletSession, tabletAssets } from './tablet'

// Resolve every selection within the approved book. The network listener
// never receives storage, a book path or a full mark.
export class TabletNotes {
  private session?: TabletSession
  private target?: { mark: Mark; createdOnTablet: boolean; clipping?: Picture }
  constructor(
    private storage: Storage,
    private folder: string,
    private notify: (event: TabletEvent) => void,
    private testPeer?: string,
  ) {}

  async start(address?: string) {
    if (this.storage.library.settings.tabletWriting !== true)
      throw new Error('Turn on tablet writing in Settings first.')
    if (this.session) throw new Error('End the current tablet session first.')
    const session = new TabletSession((event) => {
      if (event.type === 'ended' && event.id === this.session?.id) {
        this.session = undefined
        this.target = undefined
      }
      this.notify(event)
    })
    this.session = session
    try {
      return await session.start(tabletAssets(this.folder), this.testPeer, address)
    } catch (e) {
      session.end('failed')
      throw e
    }
  }

  private current(id: string) {
    if (this.session?.id !== id) throw new Error('This tablet session has ended.')
    return this.session
  }

  // Pairing and switching must check the same snapshot. Defer the write until
  // the code matches or the previous canvas has finished saving its last stroke.
  private handoff({ mark, page, pdf, original, save, clipping }: TabletHandoff) {
    mark = this.storage.resolveMarkImage(mark)
    const stored = this.storage.mark(mark.bookId, mark.id)
    // The editor can stay open while a pending Codex change completes.
    // Check text and placement too, even for notes with no canvas revision.
    if (
      original
        ? !stored ||
          stored.canvas?.key !== original.revision ||
          !sameNote(stored, original) ||
          stored.quote !== mark.quote ||
          stored.image !== mark.image ||
          !isDeepStrictEqual(stored.span, mark.span) ||
          !isDeepStrictEqual(stored.boxes, mark.boxes)
        : stored
    )
      throw new Error('This note changed or was removed. Reopen it before sharing.')
    if (stored && !save) mark = stored
    if (mark.type === 'bookmark' || (!stored && !save && (mark.note || mark.image || mark.canvas)))
      throw new Error('Choose a note or start a blank canvas.')
    const items = mark.canvas
      ? (mark.canvas.items ?? this.storage.canvas(mark.bookId, mark.id, mark.canvas.key))
      : mark.image && clipping
        ? [clipping]
        : []
    if (clipping) checkCanvas(items)
    const keepInk = !!mark.canvas && canvasOnly(mark)
    return {
      content: { page, pdf, items, keepInk },
      commit: () => {
        if (save) this.storage.putMark(mark, original?.revision ?? null)
        this.target = { mark: withoutItems(mark), createdOnTablet: !save && !stored, clipping }
      },
    }
  }

  approve(id: string, code: string, target: TabletHandoff) {
    const session = this.current(id)
    const { content, commit } = this.handoff(target)
    const savedTools = this.storage.library.books.find(
      (b) => b.id === target.mark.bookId,
    )?.tabletTools
    const tools = savedTools && readTools(savedTools)
    session.approve(code, target.mark.id, { ...content, tools }, commit)
    return this.target!.mark
  }

  pause(id: string, pause: boolean) {
    const session = this.current(id)
    return pause ? session.pause() : session.resume()
  }

  picker(id: string, reply: PickerReply) {
    this.current(id).picker(reply)
  }

  save(id: string, edit: TabletSave) {
    const { canvas, ids } = edit
    const session = this.current(id)
    const target = this.target
    if (!target) throw new Error('Allow the tablet first.')
    const original = target.mark
    // Undo back to an untouched clipping restores its original note. Keep
    // the image in the live scene so Redo and reconnection still work.
    const items = canvas?.items ?? []
    const untouched =
      target.clipping && items.length === 1 && isDeepStrictEqual(items[0], target.clipping)
    const mark = withNoteType({ ...original, canvas: untouched ? undefined : canvas })
    const empty = !canvas && target.createdOnTablet
    if (edit.mark !== mark.id) throw new Error('This canvas has changed.')
    session.commit(mark.id, { items, ids }, edit, () => {
      // Undoing the first stroke should leave no new note. Never delete
      // an existing one, and keep the original anchor available for Redo.
      if (empty) {
        if (original.canvas) this.storage.removeMark(mark.id)
      } else {
        if (!canvas && canvasOnly(mark)) throw new Error('Cannot save a blank canvas.')
        this.storage.putMark(mark, original.canvas?.key ?? null)
      }
    })
    target.mark = withoutItems(mark)
    return empty ? undefined : target.mark
  }

  async change(id: string, change: TabletChange) {
    const session = this.current(id)
    const target = this.target
    if (!target) throw new Error('Allow the tablet first.')
    const book = target.mark.bookId
    if (change.type === 'text') {
      // Merge into the most recently committed mark. Neither the old
      // drawing from the editor nor the private text reaches the tablet.
      const next = withNoteType({ ...target.mark, note: change.note, color: change.color })
      if (change.id !== target.mark.id || canvasOnly(target.mark) || canvasOnly(next))
        throw new Error('Choose the active note to edit its text.')
      this.storage.putMark(next, target.mark.canvas?.key ?? null)
      target.mark = next
      target.createdOnTablet = false
      return next
    }
    const { mark, pdf, page } = change
    await session.change(mark.id, () => {
      if (change.type === 'handoff') {
        if (mark.bookId !== book || mark.id === target.mark.id)
          throw new Error('Choose another note in this book.')
        const { content, commit } = this.handoff(change)
        commit()
        return content
      }
      const { revision, textOnly } = change
      const latest = target.mark
      if (mark.id !== latest.id || mark.bookId !== book)
        throw new Error('Choose the active canvas.')
      // A private text edit may have been open while the tablet drew.
      // Keep the new drawing. A replacement drawing must match exactly.
      if (!textOnly && (latest.canvas?.key ?? null) !== revision)
        throw new Error('The canvas changed. Reopen the note before replacing its drawing.')
      const next = textOnly
        ? withNoteType({
            ...latest,
            note: mark.note,
            color: mark.color,
            page: mark.page,
            offset: mark.offset,
            chapter: mark.chapter,
          })
        : mark
      if (!next.note && !next.canvas && canvasOnly(next))
        throw new Error('Keep some text or a drawing in this note.')
      const items = next.canvas
        ? (next.canvas.items ?? this.storage.canvas(book, mark.id, next.canvas.key))
        : []
      this.storage.putMark(next, latest.canvas?.key ?? null)
      this.target = { mark: withoutItems(next), createdOnTablet: false }
      return { page, pdf, items, keepInk: canvasOnly(next) }
    })
    return this.target!.mark
  }

  checkWriter(mark: string) {
    this.session?.checkWriter(mark)
  }

  libraryChanged() {
    const { settings, books } = this.storage.library
    const bookId = this.target?.mark.bookId
    if (!settings.tabletWriting || (bookId && !books.some((b) => b.id === bookId))) this.end()
  }

  end(id?: string, failed = false) {
    if (id === undefined || this.session?.id === id) this.session?.end(failed ? 'failed' : 'closed')
  }
}

function withNoteType(mark: Mark): Mark {
  return {
    ...mark,
    type: mark.image ? 'clip' : mark.note || mark.canvas ? 'note' : 'highlight',
  }
}

function withoutItems(mark: Mark): Mark {
  return { ...mark, canvas: mark.canvas && { ...mark.canvas, items: undefined } }
}
