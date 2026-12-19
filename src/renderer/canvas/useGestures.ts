import { useRef, useState, type PointerEvent } from 'react'
import {
  isSegment,
  maxStroke,
  type CanvasItem,
  type Ink,
  type Point,
  type Segment,
  type Stroke,
} from '../../shared/canvas'
import { clamp } from '../../shared/model'
import {
  boxFor,
  endpoint,
  hit,
  moveBy,
  rounded,
  scaled,
  screenToPage,
  segmentEnd,
  type View,
} from './geometry'
import { inset } from './paint'

export type Instrument = 'select' | Stroke['type'] | 'text' | 'eraser'
type Gesture = {
  id: number
  start: Point
  original: CanvasItem[]
  result: CanvasItem[]
} & (
  | { kind: 'draw'; stroke: Stroke }
  | { kind: 'segment'; index: number; end: 0 | 1; shape: Segment; last: Point }
  | { kind: 'erase'; last: Point }
  | { kind: 'pan'; view: View }
  | { kind: 'move' | 'resize'; index: number }
)
type Input = PointerEvent<HTMLCanvasElement>

export function localPoint(element: HTMLElement, point: { clientX: number; clientY: number }) {
  const box = element.getBoundingClientRect()
  return { x: point.clientX - box.left, y: point.clientY - box.top }
}

export function useGestures({
  tool,
  color,
  view,
  items,
  selected,
  space,
  setView,
  select,
  write,
  commit,
}: {
  tool: Instrument
  color: Ink
  view: View
  items: CanvasItem[]
  selected: number
  space: boolean
  setView: (view: View) => void
  select: (index: number) => void
  write: (point: Point) => void
  commit: (items: CanvasItem[]) => void
}) {
  const gesture = useRef<Gesture | null>(null)
  const [preview, setPreview] = useState<CanvasItem[]>()
  const [cursor, setCursor] = useState('')
  const handle = (point: Point): 'corner' | 0 | 1 | undefined => {
    const active = items[selected]
    if (!active) return
    if (isSegment(active)) {
      const a = endpoint(active, 0),
        b = endpoint(active, 1)
      const d1 = Math.hypot(point.x - a.x, point.y - a.y)
      const d2 = Math.hypot(point.x - b.x, point.y - b.y)
      // Leave the middle of even a short line available for moving it.
      const radius = Math.min(11 / view.zoom, Math.hypot(b.x - a.x, b.y - a.y) / 3)
      if (Math.min(d1, d2) <= radius) return d1 < d2 ? 0 : 1
      return
    }
    const box = boxFor(active)
    const offset = inset / view.zoom
    if (
      Math.hypot(point.x - box.x - box.width - offset, point.y - box.y - box.height - offset) <
      11 / view.zoom
    )
      return 'corner'
  }
  function pointerDown(e: Input) {
    if (gesture.current || !e.isPrimary || (e.button !== 0 && e.button !== 1)) return
    e.preventDefault()
    const canvas = e.currentTarget
    canvas.focus({ preventScroll: true })
    const screen = localPoint(canvas, e)
    const start = screenToPage(screen, view)
    const base = { id: e.pointerId, start, original: items, result: items }
    if (e.button === 1 || space) {
      gesture.current = { ...base, kind: 'pan', view, start: screen }
      setCursor('grabbing')
    } else if (tool === 'text') {
      write(start)
      return
    } else if (tool === 'line' || tool === 'arrow') {
      const x = rounded(start.x),
        y = rounded(start.y)
      const shape: Segment = { type: tool, size: 3, color, points: [x, y, x, y] }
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
        size: tool === 'pen' ? 3.2 : 24,
        color,
      }
      gesture.current = { ...base, kind: 'draw', stroke, result: [...items, stroke] }
      setPreview(gesture.current.result)
    } else if (tool === 'eraser') {
      gesture.current = { ...base, kind: 'erase', last: start }
      pointerMove(e)
    } else {
      const grip = handle(start)
      const index =
        grip === undefined ? items.findLastIndex((i) => hit(i, start, 5 / view.zoom)) : selected
      select(index)
      if (index < 0) return
      const shape = items[index]
      if (typeof grip === 'number' && isSegment(shape)) {
        gesture.current = { ...base, kind: 'segment', index, end: grip, shape, last: start }
        setCursor('crosshair')
      } else {
        gesture.current = { ...base, kind: grip === 'corner' ? 'resize' : 'move', index }
        setCursor(grip === 'corner' ? 'nwse-resize' : 'grabbing')
      }
    }
    canvas.setPointerCapture(e.pointerId)
  }

  function previewSegment(snap: boolean) {
    const g = gesture.current
    if (g?.kind !== 'segment') return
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
    const points = shape.points.with(end * 2, next.x).with(end * 2 + 1, next.y)
    const item = { ...shape, points }
    g.result = adding ? [...original, item] : original.with(index, item)
    setPreview(g.result)
  }

  function pointerMove(e: Input) {
    const g = gesture.current
    if (g && g.id !== e.pointerId) return
    const screen = localPoint(e.currentTarget, e)
    const at = screenToPage(screen, view)
    if (!g) {
      if (tool === 'select') {
        const grip = handle(at)
        setCursor(
          typeof grip === 'number'
            ? 'crosshair'
            : grip === 'corner'
              ? 'nwse-resize'
              : items.some((item) => hit(item, at, 4 / view.zoom))
                ? 'grab'
                : '',
        )
      }
      return
    }
    if (g.kind === 'pan') {
      setView({ ...g.view, x: g.view.x + screen.x - g.start.x, y: g.view.y + screen.y - g.start.y })
      return
    }
    if (g.kind === 'segment') {
      g.last = at
      previewSegment(e.shiftKey)
      return
    }
    const dx = at.x - g.start.x,
      dy = at.y - g.start.y
    if (g.kind === 'draw') {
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
      const count =
        Math.ceil(Math.min(100, (Math.hypot(at.x - g.last.x, at.y - g.last.y) * view.zoom) / 5)) ||
        1
      for (let i = 1; i <= count; i++) {
        const p = {
          x: g.last.x + ((at.x - g.last.x) * i) / count,
          y: g.last.y + ((at.y - g.last.y) * i) / count,
        }
        // A sweep over a diagram should remove ink without lifting the picture
        // or the labels underneath it. Other objects use Select + Delete.
        const index = g.result.findLastIndex(
          (item) => 'points' in item && hit(item, p, 6 / view.zoom),
        )
        if (index < 0) continue
        g.result = g.result.toSpliced(index, 1)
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
      g.result = g.original.with(g.index, next)
    }
    setPreview(g.result)
  }

  function cancel() {
    if (!gesture.current) return false
    gesture.current = null
    setCursor('')
    setPreview(undefined)
    return true
  }
  function pointerUp(e: Input) {
    const g = gesture.current
    if (!g || g.id !== e.pointerId) return
    if (g.kind !== 'erase') pointerMove(e)
    cancel()
    if (g.result !== g.original) commit(g.result)
  }
  return {
    gesture,
    preview,
    previewSegment,
    cancel,
    cursor:
      gesture.current?.kind === 'pan'
        ? 'grabbing'
        : space
          ? 'grab'
          : tool === 'select'
            ? cursor
            : tool === 'text'
              ? 'text'
              : 'crosshair',
    handlers: {
      onPointerDown: pointerDown,
      onPointerMove: pointerMove,
      onPointerUp: pointerUp,
      onLostPointerCapture: (e: Input) => {
        if (gesture.current?.id === e.pointerId) cancel()
      },
      onPointerCancel: cancel,
      onPointerLeave: () => {
        if (!gesture.current) setCursor('')
      },
    },
  }
}
