import {
  cropPicture,
  fullImage,
  maxCoordinate,
  maxObjectSize,
  minCropSpan,
  rounded,
  type CanvasItem,
  type Crop,
  type Label,
  type Picture,
  type Point,
  type Rect,
  type Segment,
  type Stroke,
} from '../../shared/canvas'
import { clamp } from '../../shared/model'

export { rounded }
export const center = { x: 480, y: 270 }
export const inset = 6

// Draw and hit-test in the same place at every magnification.
export function cropHandles({ x, y, width, height }: Picture, zoom: number) {
  const gap = inset / zoom
  return [
    { edge: 'left', x: x - gap, y: y + height / 2 },
    { edge: 'right', x: x + width + gap, y: y + height / 2 },
    { edge: 'top', x: x + width / 2, y: y - gap },
    { edge: 'bottom', x: x + width / 2, y: y + height + gap },
  ] as const
}

export function cropEdge(picture: Picture, edge: keyof Crop, delta: number): Picture {
  const crop = picture.crop ?? fullImage
  const horizontal = edge === 'left' || edge === 'right'
  const start = horizontal ? 'left' : 'top'
  const end = horizontal ? 'right' : 'bottom'
  const size = horizontal ? picture.width : picture.height
  const scale = size / (crop[end] - crop[start])
  const min = Math.max(Math.min(24, size) / scale, minCropSpan)
  const max = maxObjectSize / scale
  const origin = horizontal ? picture.x : picture.y
  const shift =
    edge === start ? clamp(delta, -maxCoordinate - origin, maxCoordinate - origin) : delta
  const next = crop[edge] + rounded(shift) / scale
  const value =
    edge === start
      ? clamp(next, Math.max(0, crop[end] - max), crop[end] - min)
      : clamp(next, crop[start] + min, Math.min(1, crop[start] + max))
  if (!rounded((value - crop[edge]) * scale)) return picture
  return cropPicture(picture, { ...crop, [edge]: value })
}

// Project onto the nearest multiple of 45° about the fixed endpoint.
export function segmentEnd(start: Point, end: Point, snap: boolean): Point {
  const x = rounded(end.x),
    y = rounded(end.y)
  if (!snap) return { x, y }
  const dx = end.x - start.x,
    dy = end.y - start.y
  const slope = Math.SQRT2 - 1 // tan(22.5°)
  if (Math.abs(dy) <= Math.abs(dx) * slope) return { x, y: start.y }
  if (Math.abs(dx) <= Math.abs(dy) * slope) return { x: start.x, y }
  // Round the shared distance once so opposite signs agree at half steps.
  const distance = rounded((Math.abs(dx) + Math.abs(dy)) / 2)
  return {
    x: rounded(start.x + Math.sign(dx) * distance),
    y: rounded(start.y + Math.sign(dy) * distance),
  }
}

export function endpoint(item: Segment, end: 0 | 1): Point {
  return { x: item.points[end * 2], y: item.points[end * 2 + 1] }
}

// Painting, hit testing and exported bounds all use the same arrowhead.
// Trace back through the tip to keep the entire shape a single open path.
export function strokePath(item: Stroke): number[] {
  if (item.type !== 'arrow') return item.points
  const [x1, y1, x2, y2] = item.points
  const dx = x2 - x1,
    dy = y2 - y1
  const length = Math.hypot(dx, dy)
  if (!length) return item.points
  const scale = Math.min(0.48, Math.max(10, item.size * 5.25) / length)
  const x = dx * scale,
    y = dy * scale
  return [x1, y1, x2, y2, x2 - x - y / 2, y2 - y + x / 2, x2, y2, x2 - x + y / 2, y2 - y - x / 2]
}

export const lineHeight = 1.32
export const font = (size: number) => '500 ' + size + 'px system-ui, sans-serif'
const bounds = new WeakMap<CanvasItem, Rect>()
let measure: CanvasRenderingContext2D | null
export function textBox(item: Label): Rect {
  measure ??= document.createElement('canvas').getContext('2d')!
  measure.font = font(item.size)
  const lines = item.text.split('\n')
  let width = 16
  for (const line of lines) width = Math.max(width, measure.measureText(line).width)
  return {
    x: item.x,
    y: item.y,
    width: Math.ceil(width) + 2,
    height: lines.length * item.size * lineHeight,
  }
}
export function boxFor(item: CanvasItem): Rect {
  if (item.type === 'image' || item.type === 'plot') return item
  const cached = bounds.get(item)
  if (cached) return cached
  let box: Rect
  if (item.type === 'text') box = textBox(item)
  else {
    const points = strokePath(item)
    let x = Infinity,
      y = Infinity,
      right = -Infinity,
      bottom = -Infinity
    for (let i = 0; i < points.length; i += 2) {
      x = Math.min(x, points[i])
      y = Math.min(y, points[i + 1])
      right = Math.max(right, points[i])
      bottom = Math.max(bottom, points[i + 1])
    }
    const pad = item.size / 2
    box = { x: x - pad, y: y - pad, width: right - x + item.size, height: bottom - y + item.size }
  }
  bounds.set(item, box)
  return box
}
export function extent(items: CanvasItem[]): Rect {
  if (!items.length) return { x: 0, y: 0, width: 960, height: 540 }
  const boxes = items.map(boxFor)
  const x = Math.min(...boxes.map((b) => b.x)),
    y = Math.min(...boxes.map((b) => b.y))
  return {
    x,
    y,
    width: Math.max(...boxes.map((b) => b.x + b.width)) - x,
    height: Math.max(...boxes.map((b) => b.y + b.height)) - y,
  }
}
export function moveBy(item: CanvasItem, dx: number, dy: number): CanvasItem {
  if ('points' in item)
    return { ...item, points: item.points.map((n, i) => rounded(n + (i % 2 ? dy : dx))) }
  return { ...item, x: rounded(item.x + dx), y: rounded(item.y + dy) }
}
export function scaled(item: CanvasItem, factor: number): CanvasItem {
  if (item.type === 'text') return { ...item, size: clamp(rounded(item.size * factor), 10, 160) }
  const b = boxFor(item)
  if ('points' in item) {
    const size = clamp(rounded(item.size * factor), 1, 100)
    return {
      ...item,
      size,
      points: item.points.map((n, i) => {
        const origin = i % 2 ? b.y : b.x
        return rounded(origin + (n - origin) * factor)
      }),
    }
  }
  const min = item.type === 'plot' ? 140 : 24
  const scale = clamp(
    factor,
    min / Math.min(item.width, item.height),
    maxObjectSize / Math.max(item.width, item.height),
  )
  return { ...item, width: rounded(item.width * scale), height: rounded(item.height * scale) }
}
export function hit(item: CanvasItem, at: Point, tolerance: number) {
  const box = boxFor(item)
  if (
    at.x < box.x - tolerance ||
    at.y < box.y - tolerance ||
    at.x > box.x + box.width + tolerance ||
    at.y > box.y + box.height + tolerance
  )
    return false
  if (!('points' in item)) return true
  const points = strokePath(item)
  for (let i = 0; i < points.length; i += 2) {
    const x = points[i],
      y = points[i + 1]
    const dx = (points[i + 2] ?? x) - x,
      dy = (points[i + 3] ?? y) - y
    const t = clamp(((at.x - x) * dx + (at.y - y) * dy) / (dx * dx + dy * dy || 1), 0, 1)
    if (Math.hypot(at.x - x - t * dx, at.y - y - t * dy) <= item.size / 2 + tolerance) return true
  }
  return false
}
export type View = { x: number; y: number; zoom: number }
export const screenToPage = (p: Point, view: View): Point => ({
  x: (p.x - view.x) / view.zoom,
  y: (p.y - view.y) / view.zoom,
})
export function replaceAt<T>(items: T[], index: number, value: T) {
  const next = items.slice()
  next[index] = value
  return next
}

export function zoomAt(view: View, at: Point, factor: number): View {
  const zoom = clamp(view.zoom * factor, 0.02, 6)
  const point = screenToPage(at, view)
  return { x: at.x - point.x * zoom, y: at.y - point.y * zoom, zoom }
}
export function fitView(items: CanvasItem[], width: number, height: number): View {
  if (!items.length) {
    const zoom = Math.min(1, (width - 72) / 480, Math.max(200, height - 140) / 300)
    return { zoom, x: width / 2 - center.x * zoom, y: height / 2 - center.y * zoom }
  }
  const b = extent(items)
  const zoom = Math.min(
    1,
    (width - 72) / Math.max(100, b.width),
    Math.max(80, height - 156) / Math.max(100, b.height),
  )
  return {
    zoom,
    x: width / 2 - (b.x + b.width / 2) * zoom,
    y: height / 2 + 8 - (b.y + b.height / 2) * zoom,
  }
}

export function overlaps(a: Rect, b: Rect, pad = 0) {
  return (
    a.x + a.width + pad > b.x &&
    a.x < b.x + b.width + pad &&
    a.y + a.height + pad > b.y &&
    a.y < b.y + b.height + pad
  )
}

// Leave room for the drawing tools and zoom controls.
export function objectOverflow(object: Rect, view: View, width: number, height: number) {
  const left = object.x * view.zoom + view.x,
    top = object.y * view.zoom + view.y
  return Math.max(
    0,
    28 - left,
    left + object.width * view.zoom - width + 28,
    72 - top,
    top + object.height * view.zoom - height + 60,
  )
}

/** Place a pasted image or a new plot close to the middle without covering a
 * previous sketch. Explicit drops and edits keep their exact coordinates. */
export function placeObject<T extends Rect & CanvasItem>(
  items: CanvasItem[],
  object: T,
  view: View,
  width: number,
  height: number,
) {
  const middle = screenToPage({ x: width / 2, y: height / 2 }, view)
  const x = middle.x - object.width / 2,
    y = middle.y - object.height / 2
  const gap = 26
  const origin = { x, y }
  const candidates = [origin]
  const target = { ...object, x, y }
  if (items.some((item) => overlaps(boxFor(item), target, gap))) {
    const b = extent(items)
    candidates.splice(
      0,
      1,
      { x: b.x + b.width + gap, y },
      { x, y: b.y + b.height + gap },
      { x: b.x - object.width - gap, y },
      { x, y: b.y - object.height - gap },
    )
  }
  const cost = (p: Point) => {
    const overflow = objectOverflow({ ...object, ...p }, view, width, height)
    return { overflow, score: overflow * 10 + Math.hypot(p.x - x, p.y - y) * view.zoom }
  }
  const best = candidates.sort((a, b) => cost(a).score - cost(b).score)[0]
  const next = [...items, { ...object, x: rounded(best.x), y: rounded(best.y) }]
  return { next, view: cost(best).overflow ? fitView(next, width, height) : view }
}
