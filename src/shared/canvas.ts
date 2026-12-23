import { samplePlot } from './plot'

export const inks = [
  'ink',
  'black',
  'white',
  'orange',
  'yellow',
  'green',
  'blue',
  'violet',
  'rose',
] as const
export type Ink = (typeof inks)[number]
export type Point = { x: number; y: number }
export type Rect = Point & { width: number; height: number }
export const strokeTypes = ['pen', 'highlighter', 'line', 'arrow'] as const
export type WidthTool = (typeof strokeTypes)[number] | 'eraser'
export type ToolWidths = Record<WidthTool, number>
export const defaultWidths: ToolWidths = {
  pen: 3.2,
  highlighter: 24,
  line: 3,
  arrow: 3,
  eraser: 12,
}

export type Stroke = {
  type: (typeof strokeTypes)[number]
  points: number[]
  color: Ink
  size: number
}
export type Label = Point & { type: 'text'; text: string; color: Ink; size: number }
export type Plot = Rect & { type: 'plot'; expression: string; color: Ink; from: number; to: number }
// The item's box is always the visible part on the page. Store the source
// edges as fractions of the original bitmap so resizing never bakes in a crop.
export type Crop = { left: number; top: number; right: number; bottom: number }
export const fullImage: Crop = { left: 0, top: 0, right: 1, bottom: 1 }
export type Picture = Rect & { type: 'image'; src: string; crop?: Crop }
export type CanvasItem = Stroke | Label | Plot | Picture

// Keep the two endpoints in drawing order. The arrowhead is derived from the
// second endpoint, so reversing or resizing the shaft never leaves it behind.
export type Segment = Stroke & { type: 'line' | 'arrow' }
export const isSegment = (item: CanvasItem | undefined): item is Segment =>
  item?.type === 'line' || item?.type === 'arrow'

/** Marks carry a small rendered copy. Load editable objects only when editing.
 * items is present on a write or undo, never on a shelf or reader listing. */
export type CanvasNote = {
  key: string
  preview: string
  label: string
  description: string
  items?: CanvasItem[]
}

export const maxItems = 1000
export const maxImages = 16
export const maxStroke = 8192
export const maxImageLength = 3_000_000
export const maxText = 2000
export const maxCoordinate = 100_000
export const maxObjectSize = 8192
export const minCropSpan = 1 / maxObjectSize
export const rounded = (n: number) => Math.round(n * 10) / 10

const between = (value: unknown, min: number, max: number): value is number =>
  typeof value === 'number' && Number.isFinite(value) && value >= min && value <= max
const coordinate = (value: unknown) => between(value, -maxCoordinate, maxCoordinate)
export const validCanvasBox = (box: Rect) =>
  coordinate(box.x) &&
  coordinate(box.y) &&
  between(box.width, 16, maxObjectSize) &&
  between(box.height, 16, maxObjectSize)
export const validStrokeSize = (value: unknown): value is number => between(value, 1, 100)
export const validStrokePoints = (points: unknown): points is number[] =>
  Array.isArray(points) &&
  points.length >= 2 &&
  points.length <= maxStroke &&
  points.length % 2 === 0 &&
  points.every(coordinate)

export function validWidths(value: unknown): value is ToolWidths {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return false
  const keys = Object.keys(defaultWidths) as WidthTool[]
  return (
    Object.keys(value).length === keys.length &&
    keys.every((key) => Object.hasOwn(value, key) && validStrokeSize((value as ToolWidths)[key]))
  )
}

export const rasterImage = (value: unknown): value is string =>
  typeof value === 'string' &&
  value.length <= maxImageLength &&
  /^data:image\/(?:jpeg|png|webp);base64,[A-Za-z0-9+/=]+$/.test(value)

export function validCrop(value: unknown): value is Crop {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return false
  const { left, top, right, bottom } = value as Crop
  return (
    Object.keys(value).length === 4 &&
    [left, top, right, bottom].every((n) => between(n, 0, 1)) &&
    // Subtracting fractional edges can round just below the limit.
    right - left >= minCropSpan - Number.EPSILON &&
    bottom - top >= minCropSpan - Number.EPSILON
  )
}

// Keep the remaining pixels under any ink already drawn on the picture.
export function cropPicture(picture: Picture, crop: Crop): Picture {
  const { crop: old = fullImage, ...box } = picture
  const w = box.width / (old.right - old.left)
  const h = box.height / (old.bottom - old.top)
  return {
    ...box,
    x: rounded(box.x + (crop.left - old.left) * w),
    y: rounded(box.y + (crop.top - old.top) * h),
    width: rounded((crop.right - crop.left) * w),
    height: rounded((crop.bottom - crop.top) * h),
    ...(crop.left || crop.top || crop.right < 1 || crop.bottom < 1 ? { crop } : {}),
  }
}

export function checkCanvas(items: CanvasItem[]) {
  if (!Array.isArray(items) || items.length > maxItems)
    throw new Error('This canvas is full. Start another note or remove a few items.')
  let points = 0,
    bytes = 0,
    images = 0,
    plots = 0
  for (const item of items) {
    if (!item || (item.type !== 'image' && !inks.includes(item.color)))
      throw new Error('Choose a canvas color.')
    if ('points' in item) {
      if (
        !strokeTypes.includes(item.type) ||
        !validStrokePoints(item.points) ||
        !validStrokeSize(item.size)
      )
        throw new Error('Use pairs of x and y coordinates for a stroke.')
      if (isSegment(item)) {
        const [x1, y1, x2, y2] = item.points
        if (item.points.length !== 4 || (x1 === x2 && y1 === y2))
          throw new Error('Use two distinct endpoints [x1,y1,x2,y2] for a line or arrow.')
      }
      points += item.points.length / 2
      if (points > 150_000)
        throw new Error('This drawing is full. Start another note or erase a few strokes.')
      continue
    }
    if (!coordinate(item.x) || !coordinate(item.y)) throw new Error('Place the item on the canvas.')
    if (item.type === 'text') {
      if (
        !between(item.size, 10, 160) ||
        typeof item.text !== 'string' ||
        !item.text.trim() ||
        item.text.length > maxText
      )
        throw new Error('Use 1 to 2,000 characters in a text box.')
      continue
    }
    if (!validCanvasBox(item)) throw new Error('Choose a smaller image or plot.')
    if (item.type === 'plot') {
      if (++plots > 16) throw new Error('Use up to 16 plots on one canvas.')
      samplePlot(item.expression, item.from, item.to)
    } else if (item.type === 'image' && rasterImage(item.src)) {
      if (item.crop !== undefined && !validCrop(item.crop))
        throw new Error('Choose a crop inside the original image.')
      if (++images > maxImages) throw new Error('Use up to 16 images on one canvas.')
      bytes += item.src.length
      if (bytes > 12_000_000) throw new Error('There are too many large images on this canvas.')
    } else throw new Error('Use a PNG, JPEG or WebP image.')
  }
}

// The agent can insert a shared image by its number, never by URL, path or bytes.
export type CanvasEdit = { item?: number } & (
  | Stroke
  | Label
  | Plot
  | (Point & { type: 'image'; reference: number; width: number; crop?: Crop })
  | { type: 'crop'; item: number; crop: Crop }
  | (Point & { type: 'move' })
  | { type: 'remove' }
)

export function canvasEdits(value: unknown, update: boolean, images: boolean[]): CanvasEdit[] {
  if (!Array.isArray(value) || !value.length || value.length > 64)
    throw new Error('Send 1 to 64 canvas items.')
  const changed = new Set<number>()
  const edits: CanvasEdit[] = []
  const objects: CanvasItem[] = []
  let pictures = 0
  for (const raw of value) {
    if (!raw || typeof raw !== 'object' || Array.isArray(raw))
      throw new Error('Specify a canvas item.')
    const { type, x, y, item, expression, text, reference, points, crop } = raw
    if (item !== undefined) {
      if (!update || !Number.isInteger(item) || item < 1 || item > maxItems || changed.has(item))
        throw new Error('Use each existing canvas item number at most once in update_note.')
      changed.add(item)
    }
    if (type === 'crop' || crop !== undefined) {
      if (!validCrop(crop) || (type !== 'image' && type !== 'crop'))
        throw new Error('Supply image crop edges between 0 and 1.')
      if (type === 'crop') {
        if (!item) throw new Error('Choose an existing image to crop in update_note.')
        edits.push({ type, item, crop })
        continue
      }
    }
    if (type === 'remove' && item) {
      edits.push({ type, item })
      continue
    }
    if (!strokeTypes.includes(type) && (!coordinate(x) || !coordinate(y)))
      throw new Error('Supply x and y for this canvas item.')
    if (type === 'move' && item) {
      edits.push({ type, x, y, item })
      continue
    }
    const width = raw.width ?? 420
    if (type === 'image') {
      if (++pictures > maxImages) throw new Error('Use up to 16 images on one canvas.')
      if (!Number.isInteger(reference) || !images[reference - 1] || !between(width, 32, 4096))
        throw new Error('Choose the number of a supplied image and a width of 32 to 4,096.')
      edits.push({ type, x, y, width, reference, item, crop })
      continue
    }
    let object: CanvasItem
    const color =
      raw.color ?? (type === 'highlighter' ? 'yellow' : type === 'plot' ? 'blue' : 'ink')
    if (strokeTypes.includes(type))
      object = { type, color, size: raw.size ?? (type === 'highlighter' ? 24 : 3), points }
    else if (type === 'text') object = { type, text, color, x, y, size: raw.size ?? 24 }
    else if (type === 'plot')
      object = {
        type,
        color,
        x,
        y,
        expression,
        width,
        height: raw.height ?? 270,
        from: raw.from ?? -5,
        to: raw.to ?? 5,
      }
    else
      throw new Error(
        'Choose pen, highlighter, line, arrow, text, plot or image. You can also crop, move or remove an existing item.',
      )
    objects.push(object)
    edits.push({ ...object, item })
  }
  checkCanvas(objects)
  return edits
}
