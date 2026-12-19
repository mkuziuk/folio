import type { CanvasItem, Point, Rect, Label } from '../../shared/canvas'
import { clamp } from '../../shared/model'

export const center = { x: 480, y: 270 }
export const rounded = (n: number) => Math.round(n * 10) / 10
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
    let x = Infinity,
      y = Infinity,
      right = -Infinity,
      bottom = -Infinity
    for (let i = 0; i < item.points.length; i += 2) {
      x = Math.min(x, item.points[i])
      y = Math.min(y, item.points[i + 1])
      right = Math.max(right, item.points[i])
      bottom = Math.max(bottom, item.points[i + 1])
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
    8192 / Math.max(item.width, item.height),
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
  const { points, size } = item
  for (let i = 0; i < points.length; i += 2) {
    const x = points[i],
      y = points[i + 1]
    const dx = (points[i + 2] ?? x) - x,
      dy = (points[i + 3] ?? y) - y
    const t = clamp(((at.x - x) * dx + (at.y - y) * dy) / (dx * dx + dy * dy || 1), 0, 1)
    if (Math.hypot(at.x - x - t * dx, at.y - y - t * dy) <= size / 2 + tolerance) return true
  }
  return false
}
export type View = { x: number; y: number; zoom: number }
export const screenToPage = (p: Point, view: View): Point => ({
  x: (p.x - view.x) / view.zoom,
  y: (p.y - view.y) / view.zoom,
})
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
    const left = p.x * view.zoom + view.x,
      top = p.y * view.zoom + view.y
    const overflow = Math.max(
      0,
      28 - left,
      left + object.width * view.zoom - width + 28,
      72 - top,
      top + object.height * view.zoom - height + 60,
    )
    return { overflow, score: overflow * 10 + Math.hypot(p.x - x, p.y - y) * view.zoom }
  }
  const best = candidates.sort((a, b) => cost(a).score - cost(b).score)[0]
  const next = [...items, { ...object, x: rounded(best.x), y: rounded(best.y) }]
  return { next, view: cost(best).overflow ? fitView(next, width, height) : view }
}
