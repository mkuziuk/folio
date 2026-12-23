import type { Mark, TabletTools } from './model'
import {
  checkCanvas,
  cropPicture,
  fullImage,
  inks,
  maxImageLength,
  maxItems,
  validCanvasBox,
  validCrop,
  validStrokePoints,
  validStrokeSize,
  validWidths,
  type Stroke,
  type CanvasItem,
  type CanvasNote,
  type Crop,
  type Picture,
} from './canvas'

export type TabletInvitation = {
  id: string
  url: string
  qr: string
  addresses: string[]
}

// Desktop IPC only. Marks never cross the network.
export type NoteSnapshot = Pick<Mark, 'note' | 'color' | 'page' | 'offset'>

export function sameNote(current: Mark, original: NoteSnapshot) {
  return (
    current.note === original.note &&
    current.color === original.color &&
    current.page === original.page &&
    current.offset === original.offset
  )
}

export type TabletHandoff = {
  mark: Mark
  page: number
  pdf: boolean
  save: boolean
  clipping?: Picture
  original?: NoteSnapshot & { revision?: string }
}

export type TabletChange =
  | { type: 'text'; id: string; note: string; color: Mark['color'] }
  | ({ type: 'handoff' } & TabletHandoff)
  | {
      type: 'revise'
      mark: Mark
      revision: string | null
      textOnly: boolean
      page: number
      pdf: boolean
    }
export type TabletSave = { mark: string; canvas?: CanvasNote; ids: number[] } & (
  { seq: number; actions?: never } | { actions: DrawingEdit[]; seq?: never }
)

export const canvasOnly = (mark: Mark) =>
  !mark.note && !mark.image && !mark.quote && !mark.span && !mark.boxes?.length

export type Scene = { items: CanvasItem[]; ids: number[] }
export type TabletPage = {
  page: number
  pdf: boolean
  items: CanvasItem[]
  keepInk: boolean
  tools?: TabletTools
}

// A picker key is meaningful only in this pairing. Send neither the book nor
// the enclosing mark (which may also contain a quote, Markdown or a clipping).
export type CanvasChoice = {
  key: string
  page: number
  kind:
    | 'Drawing'
    | 'Saved answer'
    | 'Clipping'
    | 'Passage note'
    | 'Highlight'
    | 'Page note'
    | 'Blank canvas'
  label?: string
  number?: number
  preview?: string
  active: boolean
}
export type CanvasList = {
  choices: CanvasChoice[]
  blank?: { key: string; page: number }
  more: boolean
  offset: number
}
export type PickerRequest = { type: 'list'; offset: number } | { type: 'choose'; key: string }
export type PickerReply =
  | ({ type: 'list' } & CanvasList)
  | { type: 'notesChanged' }
  | { type: 'unavailable'; message: string }

export type TabletEvent = { id: string } & (
  | { type: 'request'; code: string }
  | { type: 'connected' | 'disconnected' }
  | { type: 'done' | 'checkpoint' }
  | { type: 'edit'; seq: number; actions: DrawingEdit[] }
  | { type: 'tools'; tools: TabletTools }
  | PickerRequest
  | { type: 'ended'; reason: 'closed' | 'expired' | 'failed' }
)

export type TabletPatch = { type: 'patch'; revision: number; seq: number; actions: DrawingEdit[] }

export type TabletReply =
  | { type: 'request'; code: string }
  | ({ type: 'page'; version: number; ids?: number[]; revision?: number } & TabletPage)
  | { type: 'restore'; revision: number; seq: number; scene: Scene }
  | TabletPatch
  | PickerReply
  | { type: 'pause'; request: string }
  | { type: 'resume' }
  | { type: 'saved'; seq: number }

export const maxActions = 16
export const maxPacket = maxImageLength + 8192
export const pageSize = 24

export function readTools(value: unknown): TabletTools {
  const { pen, highlighter, touch, widths } = (value ?? {}) as TabletTools
  if (
    !inks.includes(pen) ||
    !inks.includes(highlighter) ||
    typeof touch !== 'boolean' ||
    (widths !== undefined && !validWidths(widths)) ||
    Object.keys(value as object).length !== (widths === undefined ? 3 : 4)
  )
    throw new Error('Invalid tablet tools.')
  return widths ? { pen, highlighter, touch, widths } : { pen, highlighter, touch }
}

// Both devices can finish a gesture against an older frame. Array indices
// would then target the wrong object. Session-local IDs stay with each item
// when other items are inserted, removed or moved. Never store these in a book.
type StrokeChanges = Partial<Pick<Stroke, 'points' | 'size' | 'color'>>
export type DrawingEdit =
  | { type: 'stroke'; id: number; target: number; changes: StrokeChanges }
  | { type: 'crop'; id: number; target: number; crop: Crop }
  | { type: 'add'; id: number; item: CanvasItem }
  | { type: 'replace'; id: number; target: number; item: CanvasItem; fields?: string[] }
  | { type: 'remove'; id: number; targets: number[] }
  | { type: 'undo' | 'redo'; target: number }

function invalid(): never {
  throw new Error('Invalid tablet edit.')
}

const validId = (id: unknown): id is number =>
  typeof id === 'number' && Number.isSafeInteger(id) && id !== 0

// Allow only the editor's value types on the wire. In particular, images
// must be embedded raster data, and plots must pass the local math parser.
function readItem(raw: unknown): CanvasItem {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return invalid()
  const item = raw as CanvasItem
  const fields =
    item.type === 'image'
      ? ['type', 'src', 'x', 'y', 'width', 'height']
      : item.type === 'plot'
        ? ['type', 'expression', 'color', 'from', 'to', 'x', 'y', 'width', 'height']
        : item.type === 'text'
          ? ['type', 'text', 'color', 'size', 'x', 'y']
          : ['type', 'points', 'color', 'size']
  if (item.type === 'image' && item.crop !== undefined) fields.push('crop')
  if (Object.keys(item).length !== fields.length || !fields.every((k) => Object.hasOwn(item, k)))
    return invalid()
  checkCanvas([item])
  return item
}

export function readEdits(value: unknown): DrawingEdit[] {
  if (!Array.isArray(value) || !value.length || value.length > maxActions) return invalid()
  return value.map((raw): DrawingEdit => {
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return invalid()
    const { type, id, item, target, targets, changes } = raw
    const keys = Object.keys(raw).length
    if ((type === 'undo' || type === 'redo') && keys === 2 && validId(target))
      return { type, target }
    if (!validId(id) || id > 0) return invalid()
    if (type === 'add' && keys === 3) return { type, id, item: readItem(item) }
    if (type === 'crop' && keys === 4 && validId(target) && validCrop(raw.crop))
      return { type, id, target, crop: raw.crop }
    if (type === 'stroke' && keys === 4 && validId(target)) {
      if (!changes || typeof changes !== 'object' || Array.isArray(changes)) return invalid()
      const fields = Object.keys(changes)
      if (
        !fields.length ||
        !fields.every(
          (field) =>
            (field === 'size' && validStrokeSize(changes.size)) ||
            (field === 'color' && inks.includes(changes.color)) ||
            (field === 'points' && validStrokePoints(changes.points)),
        )
      )
        return invalid()
      return { type, id, target, changes }
    }
    if (type === 'replace' && validId(target)) {
      const replacement = readItem(item)
      if (keys === 4) return { type, id, target, item: replacement }
      const { fields } = raw
      if (
        keys !== 5 ||
        !Array.isArray(fields) ||
        fields.length >= Object.keys(replacement).length ||
        new Set(fields).size !== fields.length ||
        !fields.every(
          (key) => typeof key === 'string' && key !== 'type' && Object.hasOwn(replacement, key),
        )
      )
        return invalid()
      return { type, id, target, item: replacement, fields }
    }
    if (
      type === 'remove' &&
      keys === 3 &&
      Array.isArray(targets) &&
      targets.length &&
      targets.length <= maxItems &&
      targets.every(validId)
    )
      return { type, id, targets }
    return invalid()
  })
}

type Step = { id: number; scene: Scene }

export class TabletDrawing {
  readonly undo: Step[] = []
  readonly redo: Step[] = []
  scene: Scene
  private next: number
  constructor(
    items: CanvasItem[],
    readonly keepInk: boolean,
    ids = items.map((_, i) => i + 1),
  ) {
    this.scene = { items, ids }
    this.next = Math.max(0, ...ids.map(Math.abs)) + 1
  }

  get items() {
    return this.scene.items
  }

  // The tablet rebases still-unacknowledged edits on the last durable scene.
  // Scenes and history entries are immutable, so the common case is cheap.
  fork() {
    const copy = new TabletDrawing(this.items, this.keepInk, this.scene.ids)
    copy.undo.push(...this.undo)
    copy.redo.push(...this.redo)
    copy.next = this.next
    return copy
  }

  edit(base: Scene, next: CanvasItem[], tablet: boolean): DrawingEdit {
    const { items, ids } = base
    const id = tablet ? -this.next : this.next
    if (next.length === items.length + 1) return { type: 'add', id, item: next[next.length - 1] }
    if (next.length < items.length) {
      const kept = new Set(next)
      return { type: 'remove', id, targets: ids.filter((_, i) => !kept.has(items[i])) }
    }
    const i = next.findIndex((item, i) => item !== items[i])
    if (i < 0) return invalid()
    const before = items[i],
      after = next[i]
    // Send only the source edges. Reapply them at the current position and
    // scale if the other screen moved or resized the image during the drag.
    if (
      before.type === 'image' &&
      after.type === 'image' &&
      before.src === after.src &&
      before.crop !== after.crop
    )
      return { type: 'crop', id, target: ids[i], crop: after.crop ?? fullImage }
    // A stroke can move on one screen while its width changes on the other.
    // Send only changed fields so the later edit preserves the earlier one.
    if ('points' in before && 'points' in after && before.type === after.type) {
      const changes: StrokeChanges = {}
      if (before.points !== after.points) changes.points = after.points
      if (before.size !== after.size) changes.size = after.size
      if (before.color !== after.color) changes.color = after.color
      if (Object.keys(changes).length) return { type: 'stroke', id, target: ids[i], changes }
    }
    // A tablet can move a label while the reader is still typing. Preserve
    // unrelated edits made since the gesture's starting frame on either side.
    if (before.type !== after.type) return { type: 'replace', id, target: ids[i], item: after }
    const fields = Object.keys(after).filter(
      (key) => Reflect.get(before, key) !== Reflect.get(after, key),
    )
    // A formula and its domain have to remain a valid combination.
    if (after.type === 'plot') {
      const formula = ['expression', 'from', 'to']
      if (formula.some((key) => fields.includes(key)))
        fields.push(...formula.filter((key) => !fields.includes(key)))
    }
    return { type: 'replace', id, target: ids[i], item: after, fields }
  }

  checkpoint() {
    this.undo.length = 0
    this.redo.length = 0
  }

  history(forward: boolean): DrawingEdit | undefined {
    const type = forward ? 'redo' : 'undo'
    const step = this[type].at(-1)
    if (step) return { type, target: step.id }
  }

  apply(edit: DrawingEdit) {
    const { items, ids } = this.scene
    if (edit.type === 'undo' || edit.type === 'redo') {
      // A late Undo must never undo a different, newly arrived gesture.
      const previous = this[edit.type].at(-1)
      if (!previous || previous.id !== edit.target) return
      this[edit.type].pop()
      this[edit.type === 'undo' ? 'redo' : 'undo'].push({ id: previous.id, scene: this.scene })
      this.scene = previous.scene
      return
    }
    let next: Scene
    if (edit.type === 'add') {
      if (ids.includes(edit.id)) return invalid()
      next = { items: [...items, edit.item], ids: [...ids, edit.id] }
    } else if (edit.type === 'replace' || edit.type === 'stroke' || edit.type === 'crop') {
      const index = ids.indexOf(edit.target)
      if (index === -1) return
      const changed = items.slice()
      const current = items[index]
      if (edit.type === 'replace' && edit.item.type === 'image' && !validCanvasBox(edit.item))
        return invalid()
      if (edit.type === 'crop') {
        if (current.type !== 'image') return invalid()
        changed[index] = cropPicture(current, edit.crop)
      } else if (edit.type === 'stroke') {
        if (!('points' in current)) return invalid()
        changed[index] = { ...current, ...edit.changes }
      } else if (edit.fields) {
        if (current.type !== edit.item.type) return invalid()
        if (!edit.fields.length) return
        const { item, fields } = edit
        const update = <T extends CanvasItem>(copy: T) => {
          for (const key of fields) Reflect.set(copy, key, Reflect.get(item, key))
          return copy
        }
        // A delayed move or resize describes the box before the other screen
        // cropped it. Apply the gesture there, then restore the current edges.
        if (
          current.type === 'image' &&
          item.type === 'image' &&
          (current.crop || item.crop) &&
          fields.every((key) => ['x', 'y', 'width', 'height'].includes(key))
        ) {
          const box = cropPicture(current, item.crop ?? fullImage)
          changed[index] = cropPicture(update(box), current.crop ?? fullImage)
        } else changed[index] = update({ ...current })
      } else changed[index] = edit.item
      // Two valid gestures can combine into an impossible size. Ignore the
      // stale edit without dropping the session or adding an undo step.
      const result = changed[index]
      if (result.type === 'image' && !validCanvasBox(result)) return
      next = { items: changed, ids }
    } else if (edit.type === 'remove') {
      const removed = new Set(edit.targets)
      const keep = (id: number) => !removed.has(id)
      next = { items: items.filter((_, i) => keep(ids[i])), ids: ids.filter(keep) }
      if (next.items.length === items.length) return
      if (this.keepInk && !next.items.length)
        throw new Error(
          'Keep at least one item on an existing canvas. To delete the note, use the book’s Notes panel.',
        )
    } else return invalid()
    checkCanvas(next.items)
    this.next = Math.max(this.next, Math.abs(edit.id) + 1)
    this.undo.push({ id: edit.id, scene: this.scene })
    if (this.undo.length > 60) this.undo.shift()
    this.redo.length = 0
    this.scene = next
  }
}
