import type { Mark } from '../../shared/model'
import {
  canvasOnly,
  sameNote,
  pageSize,
  TabletDrawing,
  type CanvasChoice,
  type CanvasList,
  type DrawingEdit,
  type NoteSnapshot,
  type Scene,
  type TabletHandoff,
} from '../../shared/tablet'
import type { CanvasItem } from '../../shared/canvas'
import type { Pictures } from '../canvas/paint'
import { loadImage } from '../books/media'

export type BookCanvases = {
  marks: Mark[]
  pageFor: (mark: Mark) => number
  blank?: { page: number; pdf: boolean; create: () => Mark }
  reflect: (id: string, mark?: Mark) => void
}

type Write = { scene: Scene } & (
  { seq: number; actions?: never } | { actions: DrawingEdit[]; seq?: never }
)

// Keep the stored position for conflict checks. The page the reader shows
// can be different after resizing or reflowing a book.
export function tabletNote(
  mark: Mark,
  page: number,
  pdf: boolean,
  original?: Mark,
  changed = false,
): TabletHandoff {
  return {
    mark,
    page,
    pdf,
    save: changed || (!original && !!(mark.note || mark.image || mark.canvas)),
    original: original && {
      note: original.note,
      color: original.color,
      page: original.page,
      offset: original.offset,
      revision: original.canvas?.key,
    },
  }
}

export async function prepareTablet(target: TabletHandoff) {
  const { mark } = target
  if (mark.canvas) {
    const { readCanvas } = await import('../canvas/document')
    return { target, items: await readCanvas(mark) }
  }
  if (mark.image && !target.original?.revision) {
    const { pictureFrom, canvasNote } = await import('../canvas/document')
    const { center } = await import('../canvas/geometry')
    const clipping = await pictureFrom(mark.image, center)
    const items = [clipping]
    // Keep a saved clipping as an image until it gains ink, even if its
    // private text was edited just before sharing.
    if (target.original) return { target: { ...target, clipping }, items }
    const canvas = await canvasNote(items)
    return { target: { ...target, mark: { ...mark, canvas } }, items }
  }
  return { target, items: [] }
}

function noteKind(mark: Mark, draft: boolean): CanvasChoice['kind'] {
  if (mark.canvas) return 'Drawing'
  if (mark.answerId) return 'Saved answer'
  if (mark.image) return 'Clipping'
  if (mark.quote || mark.span || mark.boxes?.length)
    return mark.note || draft ? 'Passage note' : 'Highlight'
  return mark.note ? 'Page note' : 'Blank canvas'
}

// Keep the picker small even on a book with hundreds of illustrated notes.
// Only reduced copies of canvas previews travel to the other screen.
async function thumbnail(preview: string) {
  const image = await loadImage(preview)
  const k = Math.min(1, 150 / image.naturalWidth, 110 / image.naturalHeight)
  const canvas = document.createElement('canvas')
  canvas.width = Math.max(1, Math.round(image.naturalWidth * k))
  canvas.height = Math.max(1, Math.round(image.naturalHeight * k))
  const context = canvas.getContext('2d')!
  context.imageSmoothingQuality = 'high'
  context.drawImage(image, 0, 0, canvas.width, canvas.height)
  return canvas.toDataURL('image/webp', 0.8)
}

export class SharedNote {
  drawing: TabletDrawing
  mark: Mark
  page: number
  readonly pdf: boolean
  private readonly keys = new Map<string, string>()
  private readonly anchors = new Map<string, Mark>()
  // Empty canvases belong only to this session until their first stroke.
  private readonly drafts = new Map<string, Mark>()
  private readonly previews = new Map<string, string>()
  private readonly pictures: Pictures = new Map()
  private readonly queue: Write[] = []
  private idle?: () => void
  private saving?: Promise<void>
  private closed = false
  writing = false
  changing = false
  offline = false

  constructor(
    readonly id: string,
    target: TabletHandoff,
    items: CanvasItem[],
    private book: () => BookCanvases,
    private changed: () => void,
    private error: (error: unknown) => void,
  ) {
    const { mark, page, pdf } = target
    this.mark = mark
    this.page = page
    this.pdf = pdf
    this.drawing = new TabletDrawing(items, !!mark.canvas && canvasOnly(mark))
    if (!target.original && !target.save) this.drafts.set(mark.id, mark)
  }

  get pending() {
    return !!this.saving
  }

  close() {
    this.closed = true
    this.idle?.()
  }

  private key(mark: Mark) {
    if (!this.keys.has(mark.id)) this.keys.set(mark.id, crypto.randomUUID())
    return this.keys.get(mark.id)!
  }

  async list(offset = 0): Promise<CanvasList> {
    const { marks, blank, pageFor } = this.book()
    const notes = new Map(this.drafts)
    for (const mark of marks) {
      if (mark.bookId === this.mark.bookId && mark.type !== 'bookmark') notes.set(mark.id, mark)
    }
    notes.delete(this.mark.id)
    const all = [this.mark, ...[...notes.values()].sort((a, b) => b.created - a.created)]
    // Use the reflowed page, but measure only the visible rows. Number
    // otherwise identical notes without exposing their text or quotes.
    const rows = all.slice(offset, offset + pageSize).map((mark) => ({
      mark,
      page: mark === this.mark ? this.page : pageFor(mark),
      kind: noteKind(mark, this.drafts.has(mark.id)),
    }))
    const numbers = new Map<Mark, number>()
    const groups = Map.groupBy(rows, ({ page, kind }) => page + ':' + kind)
    for (const group of groups.values()) {
      if (group.length > 1 && group[0].kind !== 'Drawing')
        group
          .sort((a, b) => a.mark.created - b.mark.created)
          .forEach(({ mark }, i) => numbers.set(mark, i + 1))
    }
    // Bind New to the position printed on the button, even if the reader
    // turns a page while the tablet's picker stays open.
    const add = blank && { key: crypto.randomUUID(), page: blank.page }
    if (blank && add) {
      if (this.anchors.size >= 8) this.anchors.delete(this.anchors.keys().next().value!)
      this.anchors.set(add.key, blank.create())
    }
    const choices: CanvasChoice[] = []
    for (const { mark, page, kind } of rows) {
      const { canvas } = mark
      let preview = canvas && this.previews.get(canvas.key)
      if (canvas && !preview) {
        preview = await thumbnail(canvas.preview).catch(() => undefined)
        if (preview) {
          if (this.previews.size >= pageSize * 2)
            this.previews.delete(this.previews.keys().next().value!)
          this.previews.set(canvas.key, preview)
        }
      }
      choices.push({
        key: this.key(mark),
        page,
        active: mark.id === this.mark.id,
        kind,
        number: numbers.get(mark),
        label: canvas?.label
          ?.split(/ · |\n/, 1)[0]
          .trim()
          .slice(0, 90),
        preview,
      })
    }
    return { choices, offset, more: offset + pageSize < all.length, blank: add }
  }

  async select(key: string) {
    const anchor = this.anchors.get(key)
    if (anchor) return this.switchTo(undefined, anchor)
    const { marks, pageFor } = this.book()
    const found = marks.find(
      (m) => m.bookId === this.mark.bookId && m.type !== 'bookmark' && this.keys.get(m.id) === key,
    )
    if (found) return this.switchTo(found)
    const draft = Array.from(this.drafts.values()).find((m) => this.keys.get(m.id) === key)
    if (!draft) throw new Error('This note is no longer available.')
    return this.handoff(tabletNote(draft, pageFor(draft), this.pdf))
  }

  setWriting(active: boolean) {
    this.writing = active
    if (!active) this.idle?.()
  }

  // The reader is the sole sequencer. An incoming tablet batch and a local
  // gesture each capture their own immutable frame before the async render.
  // Never send a patch, or acknowledge tablet ink, until that frame is saved.
  edit(actions: DrawingEdit[], seq?: number) {
    if (this.closed) throw new Error('This session has ended.')
    for (const action of actions) this.drawing.apply(action)
    const { scene } = this.drawing
    const tail = this.queue.at(-1)
    if (seq !== undefined) this.queue.push({ seq, scene })
    else if (tail?.actions) {
      tail.actions.push(...actions)
      tail.scene = scene
    } else this.queue.push({ actions, scene })
    this.saving ??= this.flush()
    this.changed()
    return scene
  }

  private async flush() {
    try {
      const { canvasNote } = await import('../canvas/document')
      while (this.queue.length && !this.closed) {
        const { scene, ...changes } = this.queue.shift()!
        const canvas = await canvasNote(scene.items, this.pictures)
        if (this.closed) return
        const saved = await window.rillo.saveTablet(this.id, {
          mark: this.mark.id,
          canvas,
          ids: scene.ids,
          ...changes,
        })
        if (this.closed) return
        this.book().reflect(this.mark.id, saved)
        this.mark = saved ?? { ...this.mark, canvas: undefined }
        if (saved) this.drafts.delete(saved.id)
        else this.drafts.set(this.mark.id, this.mark)
      }
    } catch (e) {
      if (!this.closed) {
        this.error(e)
        this.close()
        await window.rillo.endTablet(this.id, true)
      }
    } finally {
      this.saving = undefined
      if (!this.closed) this.changed()
    }
  }

  async transition(change: () => Promise<void>) {
    if (this.closed || this.changing) throw new Error('A canvas change is already in progress.')
    this.changing = true
    this.changed()
    try {
      if (this.writing)
        await new Promise<void>((resolve, reject) => {
          const timeout = setTimeout(
            () => reject(new Error('Finish editing on the computer and try again.')),
            9000,
          )
          this.idle = () => {
            clearTimeout(timeout)
            resolve()
          }
        })
      await this.saving
      if (this.closed) throw new Error('This tablet session has ended.')
      await change()
    } finally {
      this.changing = false
      this.idle = undefined
      if (!this.closed) this.changed()
    }
  }

  async switchTo(existing?: Mark, anchor?: Mark) {
    const { pageFor, blank } = this.book()
    const mark = existing ?? anchor ?? blank?.create()
    if (!mark) throw new Error('Choose a note in this book.')
    if (mark.id === this.mark.id) return
    return this.handoff(tabletNote(mark, existing ? pageFor(mark) : mark.page, this.pdf, existing))
  }

  async handoff(draft: TabletHandoff) {
    if (this.offline) throw new Error('Reconnect the tablet to switch notes.')
    await this.transition(async () => {
      const { target, items } = await prepareTablet(draft)
      const next = await window.rillo.changeTablet(this.id, { type: 'handoff', ...target })
      this.anchors.clear()
      this.page = target.page
      this.mark = next
      this.drawing = new TabletDrawing(items, !!next.canvas && canvasOnly(next))
      this.pictures.clear()
      if (target.save) this.book().reflect(next.id, next)
      else if (!target.original) this.drafts.set(next.id, next)
    })
  }

  // Keep the tablet's viewport and undo history when only the private
  // text changes. A move, a replacement drawing or removing the last
  // bit of text changes the shared page or its blank-canvas rules.
  async revise(mark: Mark, revision: string | null, original?: NoteSnapshot) {
    await this.transition(async () => {
      // The tablet may have picked an open editor's note in the meantime.
      // New ink is independent of private text, color and placement.
      if (original && !sameNote(this.mark, original))
        throw new Error('This note changed. Reopen it before saving.')
      const textOnly = !!original && !mark.canvas?.items && (mark.canvas?.key ?? null) === revision
      if (
        textOnly &&
        !canvasOnly(this.mark) &&
        !canvasOnly(mark) &&
        // In a reflowed book the same text offset can appear on another page.
        // Keep the live clipping and undo history when its anchor has not moved.
        this.mark.offset === mark.offset &&
        (mark.offset !== undefined || this.mark.page === mark.page)
      ) {
        const { id, note, color } = mark
        this.mark = await window.rillo.changeTablet(this.id, { type: 'text', id, note, color })
        this.drafts.delete(id)
        this.book().reflect(id, this.mark)
        return
      }
      const page = this.book().pageFor(mark)
      const next = await window.rillo.changeTablet(this.id, {
        type: 'revise',
        mark,
        revision,
        page,
        pdf: this.pdf,
        textOnly,
      })
      const items = next.canvas ? (mark.canvas?.items ?? this.drawing.items) : []
      this.mark = next
      this.page = page
      this.drafts.delete(next.id)
      this.drawing = new TabletDrawing(items, !!next.canvas && canvasOnly(next))
      this.book().reflect(mark.id, next)
    })
  }

  async clip(source: string) {
    await this.transition(async () => {
      const { pictureFrom } = await import('../canvas/document')
      const { center, extent, rounded } = await import('../canvas/geometry')
      const picture = await pictureFrom(source, center)
      await window.rillo.pauseTablet(this.id, true)
      try {
        const { drawing } = this
        if (drawing.items.length) {
          const b = extent(drawing.items)
          picture.x = rounded(b.x)
          picture.y = rounded(b.y + b.height + 28)
        }
        this.edit([drawing.edit(drawing.scene, [...drawing.items, picture], false)])
        await this.saving
      } finally {
        if (!this.closed) await window.rillo.pauseTablet(this.id, false)
      }
    })
  }

  async end(fromTablet = false) {
    await this.transition(async () => {
      if (!fromTablet && !this.offline) await window.rillo.pauseTablet(this.id, true)
      await window.rillo.endTablet(this.id)
    })
  }
}
