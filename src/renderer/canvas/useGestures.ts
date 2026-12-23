import { useLayoutEffect, useMemo, useRef, useState, type PointerEvent } from 'react'
import {
  isSegment,
  maxStroke,
  type CanvasItem,
  type Crop,
  type Ink,
  type Picture,
  type Point,
  type Segment,
  type Stroke,
  type ToolWidths,
} from '../../shared/canvas'
import { clamp } from '../../shared/model'
import {
  boxFor,
  cropEdge,
  cropHandles,
  endpoint,
  hit,
  inset,
  moveBy,
  rounded,
  replaceAt,
  zoomAt,
  scaled,
  screenToPage,
  segmentEnd,
  type View,
} from './geometry'

export type Instrument = 'select' | Stroke['type'] | 'text' | 'eraser'
type Gesture = {
  id: number
  start: Point
  original: CanvasItem[]
  result: CanvasItem[]
} & (
  | { kind: 'draw'; stroke: Stroke }
  | { kind: 'segment'; index: number; end: 0 | 1; shape: Segment; last: Point }
  | { kind: 'erase'; last: Point; radius: number }
  | { kind: 'pan' }
  | { kind: 'crop'; index: number; shape: Picture; edge: keyof Crop }
  | { kind: 'move' | 'resize'; index: number }
)
type Input = PointerEvent<HTMLCanvasElement>
type Grip = 'corner' | keyof Crop | 0 | 1

function gripCursor(grip: Grip) {
  if (typeof grip === 'number') return 'crosshair'
  if (grip === 'corner') return 'nwse-resize'
  return grip === 'left' || grip === 'right' ? 'ew-resize' : 'ns-resize'
}

export function localPoint(element: HTMLElement, point: { clientX: number; clientY: number }) {
  const box = element.getBoundingClientRect()
  return { x: point.clientX - box.left, y: point.clientY - box.top }
}

// The eraser works in screen pixels at every zoom level. Outline its reach
// against both light paper and dark images without painting over the note.
function eraserCursor(size: number) {
  if (size < 4) return 'crosshair'
  const center = Math.ceil(size / 2) + 2
  const side = center * 2
  const ring = `cx="${center}" cy="${center}" r="${size / 2}"`
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${side}" height="${side}" fill="none">
    <circle ${ring} stroke="white" stroke-width="3"/><circle ${ring} stroke="#333"/>
  </svg>`
  return `url("data:image/svg+xml,${encodeURIComponent(svg)}") ${center} ${center}, crosshair`
}

export function useGestures({
  tool,
  widths,
  color,
  getBoard,
  selected,
  space,
  setView,
  select,
  write,
  commit,
  tablet,
}: {
  tool: Instrument
  widths: ToolWidths
  color: Ink
  getBoard: () => { view: View; items: CanvasItem[] }
  selected: number
  space: boolean
  setView: (view: View) => void
  select: (index: number) => void
  write: (point: Point) => void
  commit: (items: CanvasItem[]) => void
  tablet?: { touch: boolean; viewLocked: boolean; hint: (message: string) => void }
}) {
  const gesture = useRef<Gesture | null>(null)
  const [active, setActive] = useState(false)
  const touches = useRef(new Map<number, Point>())
  const pinch = useRef<{ mid: Point; span: number; view: View } | undefined>(undefined)
  const pendingTap = useRef<number | undefined>(undefined)
  const usedPen = useRef(false)
  const drawWithFinger = tablet?.touch && tool !== 'text'
  function fingers() {
    const [a, b] = touches.current.values()
    return {
      mid: { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 },
      span: Math.max(1, Math.hypot(a.x - b.x, a.y - b.y)),
    }
  }
  function resetPinch() {
    pinch.current = touches.current.size === 2 ? { ...fingers(), view: getBoard().view } : undefined
  }
  // A lock change during a pinch starts from the current fingers and view.
  useLayoutEffect(resetPinch, [tablet?.viewLocked])
  const [preview, setPreview] = useState<CanvasItem[]>()
  const [cursor, setCursor] = useState('')
  const eraser = useMemo(() => eraserCursor(widths.eraser), [widths.eraser])
  const handle = (point: Point): Grip | undefined => {
    const { items, view } = getBoard()
    const active = items[selected]
    if (!active) return
    if (isSegment(active)) {
      const a = endpoint(active, 0),
        b = endpoint(active, 1)
      const d1 = Math.hypot(point.x - a.x, point.y - a.y)
      const d2 = Math.hypot(point.x - b.x, point.y - b.y)
      // Leave the middle of even a short line available for moving it.
      const radius = Math.min((tablet ? 17 : 11) / view.zoom, Math.hypot(b.x - a.x, b.y - a.y) / 3)
      if (Math.min(d1, d2) <= radius) return d1 < d2 ? 0 : 1
      return
    }
    const { x, y, width, height } = boxFor(active)
    const offset = inset / view.zoom
    const radius = (tablet ? 17 : 11) / view.zoom
    const corner = Math.hypot(point.x - x - width - offset, point.y - y - height - offset)
    if (active.type !== 'image') return corner < radius ? 'corner' : undefined
    // On a small picture the targets can overlap. Keep the centre available
    // for moving, and let the nearest handle win around the edges.
    let distance = Math.min(radius, Math.hypot(point.x - x - width / 2, point.y - y - height / 2))
    let grip: Grip | undefined
    if (corner < distance) {
      grip = 'corner'
      distance = corner
    }
    for (const handle of cropHandles(active, view.zoom)) {
      const d = Math.hypot(point.x - handle.x, point.y - handle.y)
      if (d < distance) {
        grip = handle.edge
        distance = d
      }
    }
    return grip
  }
  function pointerDown(e: Input) {
    const canvas = e.currentTarget
    const erasing = e.pointerType === 'pen' && e.button === 5
    if (tablet) {
      e.preventDefault()
      tablet.hint('')
      if (e.pointerType === 'touch') {
        // Ignore the palm entirely while a stylus owns the gesture.
        if (gesture.current && !touches.current.has(gesture.current.id)) return
        canvas.setPointerCapture(e.pointerId)
        touches.current.set(e.pointerId, localPoint(canvas, e))
        if (touches.current.size > 1) {
          pendingTap.current = undefined
          cancel()
          resetPinch()
          return
        }
        // A second finger can still turn a text tap into a scroll, even
        // when finger drawing is enabled.
        if (!drawWithFinger && tool !== 'select') {
          pendingTap.current = e.pointerId
          return
        }
      } else if (e.pointerType === 'pen') {
        usedPen.current = true
        if (touches.current.size) cancelAll()
      }
    }
    if (gesture.current || !e.isPrimary || (e.button !== 0 && e.button !== 1 && !erasing)) return
    e.preventDefault()
    canvas.focus({ preventScroll: true })
    // Another stroke can finish before React renders again. Start from its
    // committed items so a new stroke cannot look like a replacement.
    const { items, view } = getBoard()
    const screen = localPoint(canvas, e)
    const start = screenToPage(screen, view)
    const base = { id: e.pointerId, start, original: items, result: items }
    if (e.button === 1 || space) {
      gesture.current = { ...base, kind: 'pan', start: screen }
      setCursor('grabbing')
    } else if (erasing || tool === 'eraser') {
      gesture.current = {
        ...base,
        kind: 'erase',
        last: start,
        radius: widths.eraser / (2 * view.zoom),
      }
      pointerMove(e)
    } else if (tool === 'text') {
      write(start)
      return
    } else if (tool === 'line' || tool === 'arrow') {
      const x = rounded(start.x),
        y = rounded(start.y)
      const shape: Segment = { type: tool, size: widths[tool], color, points: [x, y, x, y] }
      gesture.current = {
        ...base,
        kind: 'segment',
        index: items.length,
        end: 1,
        shape,
        last: start,
      }
    } else if (tool === 'pen' || tool === 'highlighter') {
      const stroke: Stroke = {
        type: tool,
        points: [rounded(start.x), rounded(start.y)],
        size: widths[tool],
        color,
      }
      gesture.current = { ...base, kind: 'draw', stroke, result: [...items, stroke] }
      setPreview(gesture.current.result)
    } else {
      const grip = handle(start)
      const index =
        grip === undefined
          ? items.findLastIndex((i) => hit(i, start, (tablet ? 9 : 5) / view.zoom))
          : selected
      select(index)
      if (index < 0) return
      const shape = items[index]
      if (typeof grip === 'number' && isSegment(shape)) {
        gesture.current = { ...base, kind: 'segment', index, end: grip, shape, last: start }
      } else if (typeof grip === 'string' && grip !== 'corner' && shape.type === 'image') {
        gesture.current = { ...base, kind: 'crop', index, shape, edge: grip }
      } else {
        gesture.current = { ...base, kind: grip === 'corner' ? 'resize' : 'move', index }
      }
      setCursor(grip === undefined ? 'grabbing' : gripCursor(grip))
    }
    setActive(true)
    canvas.setPointerCapture(e.pointerId)
  }

  function previewSegment(snap: boolean) {
    const g = gesture.current
    if (g?.kind !== 'segment') return
    const { view } = getBoard()
    const { shape, index, end, last, start, original } = g
    const adding = index === original.length
    const fixed = endpoint(shape, end === 0 ? 1 : 0)
    const moving = endpoint(shape, end)
    // Keep the grab offset when dragging a handle from its edge.
    const dx = last.x - start.x,
      dy = last.y - start.y
    const next = segmentEnd(fixed, adding ? last : { x: moving.x + dx, y: moving.y + dy }, snap)
    if (
      Math.hypot(dx, dy) * view.zoom < 2 ||
      Math.hypot(next.x - fixed.x, next.y - fixed.y) * view.zoom < 3 ||
      (next.x === moving.x && next.y === moving.y)
    ) {
      g.result = original
      setPreview(undefined)
      return
    }
    const points = shape.points.slice()
    points[end * 2] = next.x
    points[end * 2 + 1] = next.y
    const item = { ...shape, points }
    g.result = adding ? [...original, item] : replaceAt(original, index, item)
    setPreview(g.result)
  }

  // Translate in screen pixels at any scale. A locked pinch follows only
  // the vertical motion of the midpoint, without zooming about either finger.
  function pan(view: View, from: Point, to: Point, factor = 1) {
    const locked = tablet?.viewLocked
    const base = locked || factor === 1 ? view : zoomAt(view, from, factor)
    const x = locked ? base.x : base.x + (to.x - from.x)
    const y = base.y + (to.y - from.y)
    const current = getBoard().view
    if (x !== current.x || y !== current.y || base.zoom !== current.zoom)
      setView({ x, y, zoom: base.zoom })
  }

  function panWithFinger(e: Input) {
    if (!tablet || drawWithFinger || gesture.current || touches.current.size !== 1) return false
    const previous = touches.current.get(e.pointerId)
    if (!previous) return false
    const point = localPoint(e.currentTarget, e)
    const dx = point.x - previous.x
    const dy = point.y - previous.y
    if (pendingTap.current === e.pointerId && Math.hypot(dx, dy) < 4) return true
    pendingTap.current = undefined
    touches.current.set(e.pointerId, point)
    pan(getBoard().view, previous, point)
    return true
  }

  function pointerMove(e: Input) {
    if (touches.current.has(e.pointerId)) {
      if (panWithFinger(e)) return
      touches.current.set(e.pointerId, localPoint(e.currentTarget, e))
      const start = pinch.current
      if (start) {
        const { mid, span } = fingers()
        if (tablet?.viewLocked) {
          // Follow the current viewport if it resized during the scroll.
          pan(getBoard().view, start.mid, mid)
          start.mid = mid
        } else pan(start.view, start.mid, mid, span / start.span)
        return
      }
    }
    const g = gesture.current
    if (g && g.id !== e.pointerId) return
    const { view, items } = getBoard()
    const screen = localPoint(e.currentTarget, e)
    const at = screenToPage(screen, view)
    if (!g) {
      if (tool === 'select') {
        const grip = handle(at)
        setCursor(
          grip !== undefined
            ? gripCursor(grip)
            : items.some((item) => hit(item, at, 4 / view.zoom))
              ? 'grab'
              : '',
        )
      }
      return
    }
    if (g.kind === 'pan') {
      pan(view, g.start, screen)
      g.start = screen
      return
    }
    if (g.kind === 'segment') {
      g.last = at
      previewSegment(e.shiftKey)
      return
    }
    const dx = at.x - g.start.x,
      dy = at.y - g.start.y
    if (g.kind === 'crop') {
      const delta = g.edge === 'left' || g.edge === 'right' ? dx : dy
      const next = Math.abs(delta) * view.zoom < 2 ? g.shape : cropEdge(g.shape, g.edge, delta)
      g.result = next === g.shape ? g.original : replaceAt(g.original, g.index, next)
    } else if (g.kind === 'draw') {
      const path = g.stroke.points
      const x = rounded(at.x),
        y = rounded(at.y)
      if (e.shiftKey) {
        const snapX = Math.abs(dx) < Math.abs(dy) * 0.14,
          snapY = Math.abs(dy) < Math.abs(dx) * 0.14
        g.stroke.points = [path[0], path[1], snapX ? path[0] : x, snapY ? path[1] : y]
      } else {
        // A pen or trackpad can sample a curve several times between frames.
        // Take those points too, but redraw only once for this pointer event.
        let changed = false
        const append = (px: number, py: number) => {
          const points = g.stroke.points
          if (Math.hypot(px - points.at(-2)!, py - points.at(-1)!) * view.zoom < 0.7) return
          if (points.length >= maxStroke) g.stroke.points = points.filter((_, i) => i % 4 < 2)
          g.stroke.points.push(px, py)
          changed = true
        }
        for (const sample of e.nativeEvent.getCoalescedEvents?.() ?? []) {
          append(
            rounded(at.x + (sample.clientX - e.clientX) / view.zoom),
            rounded(at.y + (sample.clientY - e.clientY) / view.zoom),
          )
        }
        append(x, y)
        if (!changed) return
      }
      g.result = [...g.original, { ...g.stroke }]
    } else if (g.kind === 'erase') {
      const distance = Math.hypot(at.x - g.last.x, at.y - g.last.y)
      const count = clamp(Math.ceil(distance / g.radius), 1, 200)
      for (let i = 1; i <= count; i++) {
        const p = {
          x: g.last.x + ((at.x - g.last.x) * i) / count,
          y: g.last.y + ((at.y - g.last.y) * i) / count,
        }
        // A sweep over a diagram should remove ink without lifting the picture
        // or the labels underneath it. Other objects use Select + Delete.
        const index = g.result.findLastIndex((item) => 'points' in item && hit(item, p, g.radius))
        if (index < 0) continue
        g.result = g.result.filter((_, i) => i !== index)
      }
      g.last = at
    } else {
      const original = g.original[g.index]
      if (Math.hypot(dx, dy) * view.zoom < 2 && g.result === g.original) return
      const b = boxFor(original)
      const k = clamp(
        1 + (dx * b.width + dy * b.height) / (b.width * b.width + b.height * b.height),
        0.025,
        50,
      )
      const next = g.kind === 'resize' ? scaled(original, k) : moveBy(original, dx, dy)
      g.result = replaceAt(g.original, g.index, next)
    }
    setPreview(g.result)
  }

  function cancel() {
    if (!gesture.current) return false
    gesture.current = null
    setActive(false)
    setCursor('')
    setPreview(undefined)
    return true
  }
  function cancelAll() {
    // On blur or pen takeover the browser may never send the finger's up event.
    const touching = touches.current.size > 0
    touches.current.clear()
    pendingTap.current = undefined
    pinch.current = undefined
    return cancel() || touching
  }
  function endTouch(e: Input) {
    if (touches.current.delete(e.pointerId)) resetPinch()
    if (pendingTap.current === e.pointerId) pendingTap.current = undefined
  }
  function release(e: Input) {
    endTouch(e)
    if (gesture.current?.id === e.pointerId) cancel()
  }
  function pointerUp(e: Input) {
    if (panWithFinger(e) && pendingTap.current === e.pointerId) {
      if (tool === 'text') write(screenToPage(localPoint(e.currentTarget, e), getBoard().view))
      else if (!usedPen.current) tablet?.hint('Tap the hand to draw with a finger.')
    }
    endTouch(e)
    const g = gesture.current
    if (!g || g.id !== e.pointerId) return
    if (g.kind !== 'erase') pointerMove(e)
    cancel()
    if (g.result !== g.original) commit(g.result)
  }
  return {
    active,
    gesture,
    preview,
    previewSegment,
    cancel: cancelAll,
    cursor:
      gesture.current?.kind === 'pan'
        ? 'grabbing'
        : space
          ? 'grab'
          : tool === 'eraser' || gesture.current?.kind === 'erase'
            ? eraser
            : tool === 'select'
              ? cursor
              : tool === 'text'
                ? 'text'
                : 'crosshair',
    handlers: {
      onPointerDown: pointerDown,
      onPointerMove: pointerMove,
      onPointerUp: pointerUp,
      onLostPointerCapture: release,
      onPointerCancel: release,
      onPointerLeave: () => {
        if (!gesture.current) setCursor('')
      },
    },
  }
}
