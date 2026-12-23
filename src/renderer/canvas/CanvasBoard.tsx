import {
  useEffect,
  useImperativeHandle,
  useLayoutEffect,
  useRef,
  useState,
  type KeyboardEvent,
  type Ref,
  type ComponentType,
  type ReactNode,
} from 'react'
import { Eraser, Highlighter, MousePointer2, MoveUpRight, Pencil, Slash, Type } from 'lucide-react'
import {
  checkCanvas,
  defaultWidths,
  inks,
  isSegment,
  maxText,
  validWidths,
  type CanvasItem,
  type Ink,
  type Label,
  type Point,
  type Plot,
  type ToolWidths,
} from '../../shared/canvas'
import { errorMessage, type TabletTools } from '../../shared/model'
import type { TabletDrawing, DrawingEdit, Scene } from '../../shared/tablet'
import { cx, isTyping, useCurrent } from '../components/interactions'
import { pictureFrom, picturesFor, trimPictures } from './document'
import {
  fitView,
  font,
  hit,
  lineHeight,
  moveBy,
  objectOverflow,
  overlaps,
  placeObject,
  replaceAt,
  rounded,
  screenToPage,
  textBox,
  zoomAt,
  type View,
} from './geometry'
import { darkPaper, inkColor, paintBoard, paperInk, type Pictures } from './paint'
import type { ThicknessControl } from './Thickness'
import { PlotForm } from './PlotForm'
import { localPoint, useGestures, type Instrument } from './useGestures'
import './canvas.css'

export type CanvasHandle = {
  escape: () => boolean
  focus: () => void
}

export type LiveCanvas = {
  drawing: TabletDrawing
  paused: boolean
  edit: (edit: DrawingEdit) => Scene
  writing: (active: boolean) => void
  // Only the tablet uses the touch-specific controls and preferences.
  tablet?: TabletTools
  settings?: (tools: TabletTools) => void
}

export type CanvasControls = {
  importing: boolean
  tool: Instrument
  choose: (tool: Instrument) => void
  insertImage: () => void
  plotOpen: boolean
  togglePlot: (open: boolean) => void
  plotForm: ReactNode
  palette: boolean
  setPalette: (open: boolean) => void
  thickness?: ThicknessControl
  sizing: boolean
  setSizing: (open: boolean) => void
  color: Ink
  dark: boolean
  highlighting: boolean
  paletteColors: Ink[]
  setColor: (color: Ink) => void
  image?: string
  items: CanvasItem[]
  insertClip: () => void
  canUndo: boolean
  canRedo: boolean
  history: (forward: boolean) => void
  zoom: (factor: number) => void
  scale: number
  fit: () => void
  active?: CanvasItem
  editSelected: () => void
  removeSelected: () => void
  touch: boolean
  toggleTouch: () => void
  navigationHint: string
  typing: boolean
  finish: () => void
  hint: string
}
export const tools = [
  { id: 'select', icon: MousePointer2, label: 'Select and move', key: 'V' },
  { id: 'pen', icon: Pencil, label: 'Pen', key: 'P' },
  { id: 'highlighter', icon: Highlighter, label: 'Highlighter', key: 'H' },
  { id: 'eraser', icon: Eraser, label: 'Eraser', key: 'E' },
  { id: 'line', icon: Slash, label: 'Line', key: 'L' },
  { id: 'arrow', icon: MoveUpRight, label: 'Arrow', key: 'A' },
  { id: 'text', icon: Type, label: 'Text box', key: 'T' },
] as const

function hint(tool: Instrument, active: CanvasItem | undefined, empty: boolean) {
  if (isSegment(active)) return 'Drag either end · Shift to snap'
  if (active?.type === 'image') return 'Drag an edge to crop · Drag the corner to resize'
  if (active?.type === 'plot' || active?.type === 'text')
    return 'Double-click to edit · Drag the corner to resize'
  if (active) return 'Drag the corner to resize · Delete to remove'
  if (tool === 'line' || tool === 'arrow') return 'Shift for 45° steps · V to edit ends'
  if (tool === 'eraser') return 'Erase ink · Select other objects and press Delete'
  if (tool === 'text') return 'Click to place text'
  if (!empty) return ''
  return tool === 'pen' || tool === 'highlighter'
    ? 'Shift for a straight line · Space to pan'
    : 'Space to pan · Drop or paste an image'
}

export function CanvasBoard({
  visible,
  viewLocked = false,
  ref,
  onChange,
  onBusy,
  start,
  initialImages,
  image,
  live,
  initialWidths,
  onWidths,
  controls: Controls,
}: {
  visible: boolean
  viewLocked?: boolean
  ref?: Ref<CanvasHandle>
  onChange?: (draft: CanvasItem[] | undefined) => void
  onBusy?: (busy: boolean) => void
  start: CanvasItem[]
  initialImages?: Pictures
  image?: string
  live?: LiveCanvas
  initialWidths?: ToolWidths
  onWidths?: (widths: ToolWidths) => void
  controls: ComponentType<CanvasControls>
}) {
  const canvas = useRef<HTMLCanvasElement>(null)
  const viewport = useRef({ width: 0, height: 0 })
  const file = useRef<HTMLInputElement>(null)
  const textInput = useRef<HTMLTextAreaElement>(null)
  const cancelTyping = useRef(false)
  const pictures = useRef<Pictures>(initialImages ?? new Map())
  const [imagesReady, redrawImages] = useState(0)
  const base = useRef(live?.drawing.scene)
  const [touch, setTouch] = useState(live?.tablet?.touch ?? false)
  const [touchHint, setHint] = useState('')
  useEffect(() => {
    if (!touchHint) return
    const id = setTimeout(() => setHint(''), 2600)
    return () => clearTimeout(id)
  }, [touchHint])
  const undo = useRef<CanvasItem[][]>([])
  const redo = useRef<CanvasItem[][]>([])
  const [items, setItems] = useState(start)
  const [tool, setTool] = useState<Instrument>(items.length && !live?.tablet ? 'select' : 'pen')
  const [selected, select] = useState(-1)
  const [space, setSpace] = useState(false)
  const [view, setView] = useState<View>({ x: 0, y: 0, zoom: 1 })
  const [pen, setPen] = useState<Ink>(live?.tablet?.pen ?? 'ink')
  const [marker, setMarker] = useState<Ink>(live?.tablet?.highlighter ?? 'yellow')
  const [widths, setWidths] = useState(() => {
    const saved = live?.tablet?.widths ?? initialWidths
    return validWidths(saved) ? saved : defaultWidths
  })
  const [previewWidth, setPreviewWidth] = useState<number>()
  const [popup, setPopup] = useState<'colors' | 'width'>()
  function closePopup() {
    setPopup(undefined)
    setPreviewWidth(undefined)
  }
  function setPalette(open: boolean) {
    if (open) setPreviewWidth(undefined)
    setPopup((current) => (open ? 'colors' : current === 'colors' ? undefined : current))
  }
  function setSizing(open: boolean) {
    setPopup((current) => (open ? 'width' : current === 'width' ? undefined : current))
    if (!open) setPreviewWidth(undefined)
  }
  const [plot, setPlot] = useState<number>()
  const [typing, setTyping] = useState<{ index: number; label: Label }>()
  const [error, setError] = useState('')
  const [dragging, setDragging] = useState(false)
  const [importing, setImporting] = useState(false)
  const [dark, setDark] = useState(darkPaper)
  const active = items[selected]
  const selectedStroke = active && 'points' in active ? active : undefined
  const previewSize = selectedStroke ? previewWidth : undefined
  const guidance = hint(tool, active, !items.length)
  useEffect(() => {
    if (live?.tablet && active?.type === 'image') setHint(guidance)
  }, [selected, active?.type])
  const navigationHint = viewLocked
    ? `Scroll with ${touch ? 'two fingers' : 'one finger'}. Unlock to pan and zoom.`
    : touch
      ? 'Use two fingers to move and zoom.'
      : 'Drag with one finger to move. Pinch to zoom.'
  const highlighting = tool === 'highlighter' || active?.type === 'highlighter'
  const ink = active && 'color' in active ? active.color : highlighting ? marker : pen
  // Keep the black/white contrast of ink on a photo when switching themes.
  const fixedInk =
    !highlighting && active?.type !== 'plot' && items.some((item) => item.type === 'image')
  const color: Ink =
    fixedInk && ink === 'ink'
      ? dark
        ? 'white'
        : 'black'
      : !fixedInk && (ink === 'black' || ink === 'white')
        ? 'ink'
        : ink
  const paletteColors = inks.filter((c) =>
    fixedInk ? c !== 'ink' : c !== 'white' && c !== 'black',
  )
  const editingPlot = plot === undefined ? undefined : items[plot]
  const focus = () => canvas.current?.focus({ preventScroll: true })
  const now = useCurrent({ items, view, viewLocked })
  useEffect(() => {
    live?.settings?.({
      pen,
      highlighter: marker,
      touch,
      widths: widths === defaultWidths ? undefined : widths,
    })
  }, [pen, marker, touch, widths])
  const result = (next: CanvasItem[]) => onChange?.(next === start ? undefined : next)
  function change(next: CanvasItem[]) {
    now.current.items = next
    setItems(next)
    result(next)
    setError('')
  }
  function commit(next: CanvasItem[]) {
    try {
      if (live && base.current) {
        const edit = live.drawing.edit(base.current, next, !!live.tablet)
        const selection = base.current.ids[selected]
        const scene = live.edit(edit)
        if (selection !== undefined) select(scene.ids.indexOf(selection))
        base.current = scene
        change(scene.items)
        return true
      }
      checkCanvas(next)
    } catch (e) {
      setError(errorMessage(e))
      result(now.current.items)
      return false
    }
    undo.current.push(now.current.items)
    if (undo.current.length > 60) undo.current.shift()
    redo.current = []
    trimPictures(next, undo.current, pictures.current)
    change(next)
    return true
  }
  function history(forward: boolean) {
    if (previewWidth !== undefined) return
    if (popup) closePopup()
    if (live) {
      const edit = live.drawing.history(forward)
      if (!edit || live.paused) return
      try {
        const scene = live.edit(edit)
        base.current = scene
        change(scene.items)
        select(-1)
        focus()
      } catch (e) {
        setError(errorMessage(e))
      }
      return
    }
    const from = forward ? redo : undo,
      to = forward ? undo : redo
    const next = from.current.pop()
    if (!next) return
    to.current.push(items)
    change(next)
    select(-1)
    focus()
  }
  function choose(next: Instrument) {
    closePopup()
    setTool(next)
    select(-1)
    setError('')
    focus()
  }
  function write(at: Point, index = -1) {
    cancelTyping.current = false
    const item = items[index]
    const label: Label =
      item?.type === 'text'
        ? item
        : { type: 'text', x: rounded(at.x), y: rounded(at.y), text: '', color, size: 24 }
    setTyping({ index, label })
    select(-1)
    setTool('select')
  }
  function editText(label: Label, index: number) {
    if (!label.text.trim()) return index < 0 ? items : items.filter((_, i) => i !== index)
    return index < 0 ? [...items, label] : replaceAt(items, index, label)
  }
  function finishText(cancel = false) {
    if (!typing) return
    const { index, label } = typing
    const source = items[index]
    setTyping(undefined)
    if (cancel || (source?.type === 'text' && label.text === source.text)) {
      result(items)
      return
    }
    const next = editText(label, index)
    if (next !== items && commit(next) && label.text.trim())
      select(index < 0 ? items.length : index)
  }
  const pointer = useGestures({
    tool,
    widths,
    color,
    getBoard: () => now.current,
    selected,
    space,
    setView: (next) => {
      // Another finger or the pen can arrive before React paints this move.
      now.current.view = next
      setView(next)
    },
    select,
    write,
    commit,
    tablet: live?.tablet ? { touch, viewLocked, hint: setHint } : undefined,
  })

  const interacting =
    pointer.active || !!typing || importing || plot !== undefined || previewWidth !== undefined
  const channel = useCurrent(live)
  useLayoutEffect(() => {
    channel.current?.writing(interacting)
  }, [interacting])
  useLayoutEffect(() => () => channel.current?.writing(false), [])

  // A move, a text box or a plot editor owns its starting frame until it
  // finishes. Incoming changes are applied to the model immediately. Refresh
  // the board without stealing the current selection or resetting the camera.
  const incoming = live?.drawing.scene
  useLayoutEffect(() => {
    if (!incoming || interacting || base.current === incoming) return
    const id = base.current?.ids[selected]
    const before = base.current?.items
    base.current = incoming
    select(id === undefined ? -1 : incoming.ids.indexOf(id))
    now.current.items = incoming.items
    setItems(incoming.items)
    // Keep a locked tablet steady unless the new clipping needs to be
    // brought into view.
    const node = canvas.current
    if (!node || !before || incoming.items.length <= before.length) return
    const added = incoming.items.slice(before.length)
    const needsFit = added.some(
      (i) =>
        i.type === 'image' &&
        (!viewLocked || objectOverflow(i, view, node.clientWidth, node.clientHeight)),
    )
    if (needsFit) setView(fitView(incoming.items, node.clientWidth, node.clientHeight))
  }, [incoming, interacting])
  useEffect(() => {
    if (!live || (!pictures.current.size && !items.some((i) => i.type === 'image'))) return
    const sources = items.filter((i) => i.type === 'image')
    if (
      sources.length === pictures.current.size &&
      sources.every((i) => pictures.current.has(i.src))
    )
      return
    let cancelled = false
    void picturesFor(items, pictures.current)
      .then((images) => {
        if (cancelled) return
        pictures.current = images
        redrawImages((n) => n + 1)
      })
      .catch((e) => {
        if (!cancelled) setError(errorMessage(e))
      })
    return () => {
      cancelled = true
    }
  }, [items])

  useImperativeHandle(ref, () => ({
    focus,
    escape() {
      if (typing) {
        // Moving focus invokes blur synchronously. Finish exactly once.
        cancelTyping.current = true
        focus()
        return true
      }
      if (pointer.cancel()) return true
      if (selected >= 0 || tool !== 'select') {
        choose('select')
        return true
      }
      return false
    },
  }))
  useLayoutEffect(() => {
    if (typing && textInput.current && document.activeElement !== textInput.current) {
      textInput.current.focus({ preventScroll: true })
      textInput.current.select()
    }
  }, [!!typing])
  function midpoint() {
    const node = canvas.current!
    return { x: node.clientWidth / 2, y: node.clientHeight / 2 }
  }
  function fit() {
    if (viewLocked) return
    const node = canvas.current!
    setView(fitView(now.current.items, node.clientWidth, node.clientHeight))
    focus()
  }
  function zoom(factor: number) {
    if (viewLocked) return
    setView(zoomAt(view, midpoint(), factor))
    focus()
  }
  useLayoutEffect(() => {
    if (!visible) return
    const node = canvas.current!
    focus()
    function resize() {
      if (!node.clientWidth || !node.clientHeight) return
      // Preserve the reader's zoom and position across Read / Edit / Canvas.
      const { width, height } = viewport.current
      const dx = (node.clientWidth - width) / 2,
        dy = (node.clientHeight - height) / 2
      if (!width) setView(fitView(now.current.items, node.clientWidth, node.clientHeight))
      else if (dx || dy) setView((v) => ({ ...v, x: v.x + dx, y: v.y + dy }))
      viewport.current = { width: node.clientWidth, height: node.clientHeight }
    }
    resize()
    const observer = new ResizeObserver(resize)
    observer.observe(node)
    const theme = new MutationObserver(() => setDark(darkPaper()))
    setDark(darkPaper())
    theme.observe(document.documentElement, { attributeFilter: ['data-dark', 'data-paper'] })
    function wheel(event: WheelEvent) {
      event.preventDefault()
      if (pointer.gesture.current) return
      const { viewLocked } = now.current
      if (event.ctrlKey || event.metaKey) {
        if (viewLocked) return
        const at = localPoint(node, event)
        setView((v) => zoomAt(v, at, Math.exp(-event.deltaY * 0.01)))
      } else {
        const dx = viewLocked ? 0 : event.deltaX
        if (dx || event.deltaY) setView((v) => ({ ...v, x: v.x - dx, y: v.y - event.deltaY }))
      }
    }
    node.addEventListener('wheel', wheel, { passive: false })
    function release() {
      setSpace(false)
      pointer.cancel()
    }
    window.addEventListener('blur', release)
    return () => {
      node.removeEventListener('wheel', wheel)
      window.removeEventListener('blur', release)
      observer.disconnect()
      theme.disconnect()
    }
  }, [visible])
  useLayoutEffect(() => {
    if (!visible || !canvas.current) return
    const scene =
      previewSize !== undefined && selectedStroke
        ? replaceAt(items, selected, { ...selectedStroke, size: previewSize })
        : (pointer.preview ?? items)
    const current = typing && typing.index >= 0 ? scene.filter((_, i) => i !== typing.index) : scene
    paintBoard(
      canvas.current,
      view,
      current,
      pictures.current,
      dark,
      scene[selected],
      scene.length > items.length ? items : undefined,
    )
  }, [visible, items, view, selected, pointer.preview, previewSize, typing, dark, imagesReady])

  const widthTool = tool === 'select' || tool === 'text' ? selectedStroke?.type : tool
  function changeWidth(size: number) {
    setPreviewWidth(undefined)
    if (!widthTool) return
    if (selectedStroke) {
      // Editing an existing object leaves the next stroke's default alone.
      if (selectedStroke.size !== size)
        commit(replaceAt(items, selected, { ...selectedStroke, size }))
    } else if (widths[widthTool] !== size) {
      const next = { ...widths, [widthTool]: size }
      setWidths(next)
      onWidths?.(next)
    }
  }

  function setColor(next: Ink) {
    if (active && 'color' in active && active.color !== next)
      commit(replaceAt(items, selected, { ...active, color: next }))
    if (highlighting) setMarker(next)
    else setPen(next)
    setPalette(false)
    focus()
  }
  function placePlot(next: Plot) {
    const index = plot ?? -1
    const node = canvas.current!
    const placed =
      index >= 0
        ? { next: replaceAt(items, index, next), view }
        : placeObject(items, next, view, node.clientWidth, node.clientHeight)
    if (commit(placed.next)) {
      setView(placed.view)
      setTool('select')
      select(index >= 0 ? index : items.length)
    }
    setPlot(undefined)
    focus()
  }
  async function addImage(source: File | string, at?: Point) {
    if (importing || pointer.gesture.current) return
    // Pasting from inside a label must finish that edit before the async decode.
    focus()
    setError('')
    setImporting(true)
    onBusy?.(true)
    try {
      const picture = await pictureFrom(source, at ?? screenToPage(midpoint(), view))
      const images = await picturesFor([picture], pictures.current)
      const node = canvas.current
      if (!node) return
      const { items: base, view: currentView } = now.current
      const placed = at
        ? { next: [...base, picture], view: currentView }
        : placeObject(base, picture, currentView, node.clientWidth, node.clientHeight)
      if (commit(placed.next)) {
        setView(placed.view)
        for (const [src, img] of images) pictures.current.set(src, img)
        setTool('select')
        select(base.length)
      }
    } catch (e) {
      setError(errorMessage(e))
    } finally {
      onBusy?.(false)
      setImporting(false)
      focus()
    }
  }
  function keys(e: KeyboardEvent) {
    if (live?.paused && !interacting) return
    if (popup && e.key === 'Escape') {
      e.stopPropagation()
      e.preventDefault()
      closePopup()
      focus()
      return
    }
    if (e.key === 'Shift' && !e.repeat) pointer.previewSegment(true)
    // Saving during a pointer gesture or from the graph popover can only
    // capture the *previous* state. Finish that interaction first.
    if (
      (pointer.gesture.current || plot !== undefined || previewWidth !== undefined) &&
      (e.ctrlKey || e.metaKey) &&
      ['s', 'enter', 'e'].includes(e.key.toLowerCase())
    ) {
      e.stopPropagation()
      if (e.key !== 'Enter' || plot === undefined) e.preventDefault()
      return
    }
    if (
      e.nativeEvent.isComposing ||
      isTyping(e.target) ||
      e.altKey ||
      importing ||
      pointer.gesture.current
    )
      return
    // Let readers keep a non-Latin layout active between labels and strokes.
    const key = (
      e.key.length === 1 && e.key.charCodeAt(0) > 127 && e.code.startsWith('Key')
        ? e.code.slice(3)
        : e.key
    ).toLowerCase()
    const choice = tools.find((t) => t.key.toLowerCase() === key)
    if (e.ctrlKey || e.metaKey) {
      if (key === 'z' || key === 'y') history(e.shiftKey || key === 'y')
      else return
    } else if (key === ' ' && e.target === canvas.current) setSpace(true)
    else if (choice) choose(choice.id)
    else if (key === 'g') setPlot(-1)
    else if (key === 'i') file.current?.click()
    else if (key === '0') fit()
    else if (key === '=' || key === '+') zoom(1.2)
    else if (key === '-') zoom(1 / 1.2)
    else if (active && (key === 'backspace' || key === 'delete')) {
      commit(items.filter((_, i) => i !== selected))
      select(-1)
    } else if (active && key.startsWith('arrow')) {
      const step = e.shiftKey ? 10 : 1
      commit(
        replaceAt(
          items,
          selected,
          moveBy(
            active,
            key === 'arrowleft' ? -step : key === 'arrowright' ? step : 0,
            key === 'arrowup' ? -step : key === 'arrowdown' ? step : 0,
          ),
        ),
      )
    } else if (active && key === 'enter' && active.type === 'text') write(active, selected)
    else if (active && key === 'enter' && active.type === 'plot') setPlot(selected)
    else return
    e.preventDefault()
    e.stopPropagation()
  }
  const label = typing?.label
  const labelBox = label && textBox(label)
  const inputWidth = label && labelBox ? Math.max(labelBox.width + 5, label.size * 2.7) : 0
  // Keep the text being entered in view near the edge. Pan the camera, so the
  // label remains exactly where the reader placed it relative to the drawing.
  useLayoutEffect(() => {
    const node = canvas.current
    if (!visible || !label || !labelBox || !node) return
    const right = view.x + view.zoom * (label.x + inputWidth)
    const bottom = view.y + view.zoom * (label.y + labelBox.height)
    const dx = Math.min(0, node.clientWidth - right - 20)
    const dy = Math.min(0, node.clientHeight - bottom - 61)
    if (dx < 0 || dy < 0) setView((v) => ({ ...v, x: v.x + dx, y: v.y + dy }))
  }, [visible, label])
  const spacing = view.zoom * 22 * (view.zoom < 0.25 ? 8 : view.zoom < 0.55 ? 2 : 1)
  return (
    <div
      className={cx('canvas-workspace', dragging && 'dragging')}
      hidden={!visible}
      inert={!!live?.paused && !interacting}
      onKeyDown={keys}
      onKeyUp={(e) => {
        if (e.key === ' ') setSpace(false)
        if (e.key === 'Shift') pointer.previewSegment(false)
      }}
      onPaste={(e) => {
        if (!e.clipboardData.files.length) return
        e.preventDefault()
        e.stopPropagation()
        void addImage(e.clipboardData.files[0])
      }}
      onDragOver={(e) => {
        e.preventDefault()
        e.stopPropagation()
        e.dataTransfer.dropEffect = 'copy'
        setDragging(true)
      }}
      onDragLeave={(e) => {
        if (!(e.relatedTarget instanceof Node) || !e.currentTarget.contains(e.relatedTarget))
          setDragging(false)
      }}
      onDrop={(e) => {
        e.preventDefault()
        e.stopPropagation()
        setDragging(false)
        if (e.dataTransfer.files.length)
          void addImage(e.dataTransfer.files[0], screenToPage(localPoint(canvas.current!, e), view))
      }}
    >
      <canvas
        ref={canvas}
        className="drawing-board"
        tabIndex={0}
        role="application"
        aria-label="Drawing canvas"
        aria-description={
          live?.tablet
            ? active?.type === 'image'
              ? guidance + ' ' + navigationHint
              : navigationHint
            : 'V to select, P for pen, H for highlighter, E to erase, L for line, A for arrow, T for text, I for an image and G for a plot. Drag a selected image’s edge handles to crop or its round corner to resize. Hold Shift to snap angles and Space to pan. Press 0 to fit.'
        }
        style={{
          cursor: pointer.cursor,
          backgroundSize: spacing + 'px ' + spacing + 'px',
          backgroundPosition: view.x + 'px ' + view.y + 'px',
        }}
        {...pointer.handlers}
        onContextMenu={live?.tablet ? (e) => e.preventDefault() : undefined}
        onPointerDown={(e) => {
          if (previewWidth !== undefined) return
          if (popup) closePopup()
          if (typing) {
            focus()
            return
          }
          if (!importing && !live?.paused && plot === undefined) pointer.handlers.onPointerDown(e)
        }}
        onDoubleClick={(e) => {
          if (tool !== 'select' || live?.paused) return
          const at = screenToPage(localPoint(e.currentTarget, e), view)
          const index = items.findLastIndex(
            (i) => (!('points' in i) || isSegment(i)) && hit(i, at, 5 / view.zoom),
          )
          if (items[index]?.type === 'plot') setPlot(index)
          else if (index < 0 || items[index].type === 'text') write(at, index)
        }}
      />
      {label && labelBox && (
        <textarea
          ref={textInput}
          aria-label="Canvas text"
          className="canvas-text"
          maxLength={maxText}
          rows={1}
          placeholder="Text"
          wrap="off"
          spellCheck={false}
          value={label.text}
          style={{
            font: font(label.size),
            lineHeight,
            color: paperInk(
              label.color,
              dark,
              items.some((item) => item.type === 'image' && overlaps(item, labelBox)),
            ),
            left: view.x + label.x * view.zoom,
            top: view.y + label.y * view.zoom,
            width: inputWidth,
            height: labelBox.height + 2,
            transform: 'scale(' + view.zoom + ')',
          }}
          onChange={(e) => {
            const next = { ...label, text: e.target.value }
            setTyping({ ...typing, label: next })
            result(editText(next, typing.index))
          }}
          onKeyDown={(e) => {
            if (
              e.key === 'Enter' &&
              !e.nativeEvent.isComposing &&
              !e.shiftKey &&
              !e.ctrlKey &&
              !e.metaKey
            ) {
              e.preventDefault()
              focus()
            }
          }}
          onBlur={() => finishText(cancelTyping.current)}
        />
      )}
      <input
        type="file"
        ref={file}
        hidden
        accept="image/png,image/jpeg,image/gif,image/webp,image/avif"
        aria-label="Choose canvas image"
        onChange={(e) => {
          const image = e.target.files?.[0]
          e.target.value = ''
          if (image) void addImage(image)
        }}
      />
      <Controls
        {...{
          importing,
          tool,
          choose,
          insertImage: () => {
            closePopup()
            file.current?.click()
          },
          plotOpen: plot !== undefined,
          togglePlot: (open) => {
            if (open) closePopup()
            setPlot(open ? -1 : undefined)
            if (!open) focus()
          },
          plotForm:
            plot === undefined ? null : (
              <PlotForm
                dark={dark}
                existing={editingPlot?.type === 'plot' ? editingPlot : undefined}
                color={['ink', 'black', 'white'].includes(pen) ? 'blue' : pen}
                onPlot={placePlot}
              />
            ),
          palette: popup === 'colors',
          setPalette,
          sizing: popup === 'width' && !!widthTool,
          setSizing,
          thickness: widthTool
            ? {
                tool: widthTool,
                size: selectedStroke?.size ?? widths[widthTool],
                color: inkColor(color, dark, highlighting),
                preview: setPreviewWidth,
                draft: previewWidth,
                apply: changeWidth,
                close: () => {
                  setSizing(false)
                  focus()
                },
              }
            : undefined,
          color,
          dark,
          highlighting,
          paletteColors,
          setColor,
          image,
          items,
          insertClip: () => {
            if (image) void addImage(image)
          },
          canUndo: !!(live ? live.drawing.undo : undo.current).length,
          canRedo: !!(live ? live.drawing.redo : redo.current).length,
          history,
          zoom,
          scale: view.zoom,
          fit,
          active,
          editSelected: () => {
            if (active?.type === 'text') write(active, selected)
            else if (active?.type === 'plot') setPlot(selected)
          },
          removeSelected: () => {
            if (active && commit(items.filter((_, i) => i !== selected))) select(-1)
          },
          touch,
          navigationHint,
          toggleTouch: () => {
            setTouch(!touch)
            setHint(
              touch
                ? 'Finger drawing off · Drag to scroll.'
                : 'Finger drawing on · Scroll with two fingers.',
            )
          },
          typing: !!typing,
          finish: focus,
          hint: touchHint,
        }}
      />
      {error || dragging || importing ? (
        <div role="status" className="canvas-feedback">
          {error || (dragging ? 'Drop an image here' : 'Adding image…')}
        </div>
      ) : (
        !live?.tablet && !typing && guidance && <span className="canvas-hint">{guidance}</span>
      )}
    </div>
  )
}
