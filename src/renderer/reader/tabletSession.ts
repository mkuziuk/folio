import type { Mark } from '../../shared/model'
import {
  canvasOnly,
  pageSize,
  TabletDrawing,
  type CanvasChoice,
  type CanvasList,
  type DrawingEdit,
  type Scene,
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
  private readonly keys = new Map<string, string>()
  private readonly anchors = new Map<string, Mark>()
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
    public mark: Mark,
    public page: number,
    readonly pdf: boolean,
    items: CanvasItem[],
    private book: () => BookCanvases,
    private changed: () => void,
    private error: (error: unknown) => void,
  ) {
    this.drawing = new TabletDrawing(items, !!mark.canvas && canvasOnly(mark))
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
    const others = marks.filter(
      (m) => m.id !== this.mark.id && m.bookId === this.mark.bookId && m.canvas,
    )
    const all = [this.mark, ...others]
    // Bind New to the position printed on the button, even if the reader
    // turns a page while the tablet's picker stays open.
    const add = blank && { key: crypto.randomUUID(), page: blank.page }
    if (blank && add) {
      if (this.anchors.size >= 8) this.anchors.delete(this.anchors.keys().next().value!)
      this.anchors.set(add.key, blank.create())
    }
    const choices: CanvasChoice[] = []
    for (const mark of all.slice(offset, offset + pageSize)) {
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
      const active = mark.id === this.mark.id
      choices.push({
        key: this.key(mark),
        page: active ? this.page : pageFor(mark),
        active,
        label:
          canvas?.label
            ?.split(/ · |\n/, 1)[0]
            .trim()
            .slice(0, 90) || 'Blank canvas',
        preview,
      })
    }
    return { choices, offset, more: offset + pageSize < all.length, blank: add }
  }

  async select(key: string) {
    const anchor = this.anchors.get(key)
    if (anchor) return this.switchTo(undefined, anchor)
    const found = this.book().marks.find(
      (m) => m.bookId === this.mark.bookId && m.canvas && this.keys.get(m.id) === key,
    )
    if (!found) throw new Error('This canvas is no longer available.')
    return this.switchTo(found)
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
        const saved = await window.folio.saveTablet(this.id, {
          mark: this.mark.id,
          canvas,
          ids: scene.ids,
          ...changes,
        })
        if (this.closed) return
        this.book().reflect(this.mark.id, saved)
        this.mark = saved ?? { ...this.mark, canvas: undefined }
      }
    } catch (e) {
      if (!this.closed) {
        this.error(e)
        this.close()
        await window.folio.endTablet(this.id, true)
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
      if (!this.closed) await change()
    } finally {
      this.changing = false
      this.idle = undefined
      if (!this.closed) this.changed()
    }
  }

  async switchTo(existing?: Mark, anchor?: Mark) {
    if (existing?.id === this.mark.id) return
    if (this.offline) throw new Error('Reconnect the tablet to switch canvases.')
    const { pageFor, blank } = this.book()
    const mark = existing ?? anchor ?? blank?.create()
    if (!mark || mark.bookId !== this.mark.bookId || (existing && !existing.canvas))
      throw new Error('Choose a canvas in this book.')
    const page = existing ? pageFor(mark) : mark.page
    await this.transition(async () => {
      const items = mark.canvas
        ? await window.folio.getCanvas(mark.bookId, mark.id, mark.canvas.key)
        : []
      if (this.closed) return
      const next = await window.folio.changeTablet(
        this.id,
        mark.canvas
          ? { type: 'open', id: mark.id, revision: mark.canvas.key, page, pdf: this.pdf }
          : { type: 'blank', mark, page, pdf: this.pdf },
      )
      this.anchors.clear()
      this.page = page
      this.mark = next
      this.drawing = new TabletDrawing(items, !!next.canvas && canvasOnly(next))
      this.pictures.clear()
    })
  }

  // Keep the tablet's viewport and undo history when only the private
  // text changes. A move, a replacement drawing or removing the last
  // bit of text changes the shared page or its blank-canvas rules.
  async revise(mark: Mark, revision: string | null, textOnly: boolean) {
    await this.transition(async () => {
      if (
        textOnly &&
        this.mark.note &&
        mark.note &&
        this.mark.page === mark.page &&
        this.mark.offset === mark.offset
      ) {
        const { id, note, color } = mark
        this.mark = await window.folio.changeTablet(this.id, { type: 'text', id, note, color })
        this.book().reflect(id, this.mark)
        return
      }
      const page = this.book().pageFor(mark)
      const next = await window.folio.changeTablet(this.id, {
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
      this.drawing = new TabletDrawing(items, !!next.canvas && canvasOnly(next))
      this.book().reflect(mark.id, next)
    })
  }

  async clip(source: string) {
    await this.transition(async () => {
      const { pictureFrom } = await import('../canvas/document')
      const { center, extent, rounded } = await import('../canvas/geometry')
      const picture = await pictureFrom(source, center)
      await window.folio.pauseTablet(this.id, true)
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
        if (!this.closed) await window.folio.pauseTablet(this.id, false)
      }
    })
  }

  async end(fromTablet = false) {
    await this.transition(async () => {
      if (!fromTablet && !this.offline) await window.folio.pauseTablet(this.id, true)
      await window.folio.endTablet(this.id)
    })
  }
}
