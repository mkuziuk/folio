import {
  useEffect,
  useImperativeHandle,
  useLayoutEffect,
  useRef,
  useState,
  type KeyboardEvent,
  type Ref,
} from 'react'
import {
  ChartSpline,
  Check,
  Eraser,
  Highlighter,
  ImagePlus,
  Maximize,
  Minus,
  MousePointer2,
  MoveUpRight,
  Pencil,
  Plus,
  Redo2,
  Scan,
  Slash,
  Type,
  Undo2,
} from 'lucide-react'
import {
  checkCanvas,
  inks,
  isSegment,
  maxText,
  type CanvasItem,
  type Ink,
  type Label,
  type Point,
  type Plot,
} from '../../shared/canvas'
import { errorMessage, type Mark } from '../../shared/model'
import { Busy, cx, IconButton, isTyping, Pop, Tip, useCurrent } from '../components/UI'
import { pictureFrom, picturesFor, readCanvas, trimPictures } from './document'
import {
  fitView,
  font,
  hit,
  lineHeight,
  moveBy,
  overlaps,
  placeObject,
  rounded,
  screenToPage,
  textBox,
  zoomAt,
  type View,
} from './geometry'
import { darkPaper, inkColor, paintBoard, paperInk, type Pictures } from './paint'
import { PlotForm } from './PlotForm'
import { localPoint, useGestures, type Instrument } from './useGestures'
import './canvas.css'

export type CanvasHandle = {
  escape: () => boolean
  focus: () => void
}
type CanvasProps = {
  initial: Mark
  visible: boolean
  ref: Ref<CanvasHandle>
  onChange: (draft: CanvasItem[] | undefined) => void
  onBusy: (busy: boolean) => void
}

export default function CanvasEditor(props: CanvasProps) {
  const [loaded, setLoaded] = useState<{ items: CanvasItem[]; pictures: Pictures } | undefined>(
    () => (props.initial.canvas ? undefined : { items: [], pictures: new Map() }),
  )
  const [error, setError] = useState('')
  useEffect(() => {
    if (!props.initial.canvas) return
    let live = true
    void readCanvas(props.initial)
      .then(async (items) => {
        const pictures = await picturesFor(items)
        if (live) setLoaded({ items, pictures })
      })
      .catch((e) => {
        if (live) setError(errorMessage(e))
      })
    return () => {
      live = false
    }
  }, [props.initial])
  if (!loaded)
    return (
      <div hidden={!props.visible} className="canvas-loading" role="status">
        {error || <Busy />}
      </div>
    )
  return <Board {...props} start={loaded.items} initialImages={loaded.pictures} />
}

const tools = [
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

function Board({
  initial,
  visible,
  ref,
  onChange,
  onBusy,
  start,
  initialImages,
}: CanvasProps & { start: CanvasItem[]; initialImages: Pictures }) {
  const canvas = useRef<HTMLCanvasElement>(null)
  const viewport = useRef({ width: 0, height: 0 })
  const file = useRef<HTMLInputElement>(null)
  const textInput = useRef<HTMLTextAreaElement>(null)
  const cancelTyping = useRef(false)
  const pictures = useRef(initialImages)
  const undo = useRef<CanvasItem[][]>([])
  const redo = useRef<CanvasItem[][]>([])
  const [items, setItems] = useState(start)
  const [tool, setTool] = useState<Instrument>(items.length ? 'select' : 'pen')
  const [selected, select] = useState(-1)
  const [space, setSpace] = useState(false)
  const [view, setView] = useState<View>({ x: 0, y: 0, zoom: 1 })
  const [pen, setPen] = useState<Ink>('ink')
  const [marker, setMarker] = useState<Ink>('yellow')
  const [palette, setPalette] = useState(false)
  const [plot, setPlot] = useState<number>()
  const [typing, setTyping] = useState<{ index: number; label: Label }>()
  const [error, setError] = useState('')
  const [dragging, setDragging] = useState(false)
  const [importing, setImporting] = useState(false)
  const [dark, setDark] = useState(darkPaper)
  const active = items[selected]
  const guidance = hint(tool, active, !items.length)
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
  const now = useCurrent({ items, view })
  const result = (next: CanvasItem[]) => onChange(next === start ? undefined : next)
  function change(next: CanvasItem[]) {
    now.current.items = next
    setItems(next)
    result(next)
    setError('')
  }
  function commit(next: CanvasItem[]) {
    try {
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
    if (!label.text.trim()) return index < 0 ? items : items.toSpliced(index, 1)
    return index < 0 ? [...items, label] : items.with(index, label)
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
    color,
    view,
    items,
    selected,
    space,
    setView,
    select,
    write,
    commit,
  })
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
    const node = canvas.current!
    setView(fitView(now.current.items, node.clientWidth, node.clientHeight))
    focus()
  }
  function zoom(factor: number) {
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
      if (event.ctrlKey || event.metaKey) {
        const at = localPoint(node, event)
        setView((v) => zoomAt(v, at, Math.exp(-event.deltaY * 0.01)))
      } else {
        setView((v) => ({ ...v, x: v.x - event.deltaX, y: v.y - event.deltaY }))
      }
    }
    node.addEventListener('wheel', wheel, { passive: false })
    function release() {
      setSpace(false)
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
    const scene = pointer.preview ?? items
    const current = typing && typing.index >= 0 ? scene.toSpliced(typing.index, 1) : scene
    paintBoard(
      canvas.current,
      view,
      current,
      pictures.current,
      dark,
      scene[selected],
      scene.length > items.length ? items : undefined,
    )
  }, [visible, items, view, selected, pointer.preview, typing, dark])

  function setColor(next: Ink) {
    if (active && 'color' in active) commit(items.with(selected, { ...active, color: next }))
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
        ? { next: items.with(index, next), view }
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
    onBusy(true)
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
      onBusy(false)
      setImporting(false)
      focus()
    }
  }
  function keys(e: KeyboardEvent) {
    if (e.key === 'Shift' && !e.repeat) pointer.previewSegment(true)
    // Saving during a pointer gesture or from the graph popover can only
    // capture the *previous* state. Finish that interaction first.
    if (
      (pointer.gesture.current || plot !== undefined) &&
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
      commit(items.toSpliced(selected, 1))
      select(-1)
    } else if (active && key.startsWith('arrow')) {
      const step = e.shiftKey ? 10 : 1
      commit(
        items.with(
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
        aria-description="V to select, P for pen, H for highlighter, E to erase, L for line, A for arrow, T for text, I for an image and G for a plot. Hold Shift to snap angles and Space to pan. Press 0 to fit."
        style={{
          cursor: pointer.cursor,
          backgroundSize: spacing + 'px ' + spacing + 'px',
          backgroundPosition: view.x + 'px ' + view.y + 'px',
        }}
        {...pointer.handlers}
        onPointerDown={(e) => {
          if (typing) {
            focus()
            return
          }
          if (!importing) pointer.handlers.onPointerDown(e)
        }}
        onDoubleClick={(e) => {
          if (tool !== 'select') return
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
      <div
        className="canvas-strip canvas-tools"
        role="group"
        aria-label="Canvas tools"
        inert={importing}
      >
        {tools.map(({ id, icon: Icon, label, key }) => (
          <IconButton
            key={id}
            label={label}
            className={cx((id === 'line' || id === 'text') && 'canvas-break')}
            shortcut={key}
            active={tool === id}
            aria-pressed={tool === id}
            side="bottom"
            onClick={() => choose(id)}
          >
            <Icon size={id === 'line' ? 16 : id === 'arrow' ? 21 : 18} />
          </IconButton>
        ))}
        <IconButton
          label="Insert image"
          shortcut="I"
          side="bottom"
          disabled={importing}
          onClick={() => file.current?.click()}
        >
          <ImagePlus size={18} />
        </IconButton>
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
        <Pop
          label="Plot function"
          align="center"
          className="plot-pop"
          autofocus
          open={plot !== undefined}
          onOpenChange={(open) => {
            setPlot(open ? -1 : undefined)
            if (!open) focus()
          }}
          trigger={
            <IconButton
              label="Plot function"
              shortcut="G"
              active={plot !== undefined}
              side="bottom"
            >
              <ChartSpline size={19} />
            </IconButton>
          }
        >
          <PlotForm
            dark={dark}
            existing={editingPlot?.type === 'plot' ? editingPlot : undefined}
            color={['ink', 'black', 'white'].includes(pen) ? 'blue' : pen}
            onPlot={placePlot}
          />
        </Pop>
        <span className="canvas-divider" />
        <Pop
          label="Canvas colors"
          className="canvas-colors"
          align="center"
          open={palette}
          onOpenChange={setPalette}
          trigger={
            <IconButton label="Ink color" side="bottom">
              <span
                className="ink-disc"
                style={{ background: inkColor(color, dark, highlighting) }}
              />
            </IconButton>
          }
        >
          {paletteColors.map((c) => (
            <button
              key={c}
              data-ink={c}
              aria-label={'Use ' + c}
              aria-pressed={c === color}
              onClick={() => setColor(c)}
              style={{ background: inkColor(c, dark, highlighting) }}
            >
              {c === color && <Check size={14} strokeWidth={2.7} />}
            </button>
          ))}
        </Pop>
      </div>
      {initial.image && !items.length && (
        <button className="canvas-clip btn toned" onClick={() => void addImage(initial.image!)}>
          <Scan size={16} /> Draw on clipping
        </button>
      )}
      <div className="canvas-strip canvas-undo">
        <IconButton
          label="Undo drawing"
          shortcut="⌘Z"
          disabled={importing || !undo.current.length}
          onClick={() => history(false)}
        >
          <Undo2 size={16} />
        </IconButton>
        <IconButton
          label="Redo drawing"
          shortcut="⇧⌘Z"
          disabled={importing || !redo.current.length}
          onClick={() => history(true)}
        >
          <Redo2 size={16} />
        </IconButton>
      </div>
      <div className="canvas-strip canvas-zoom">
        <IconButton label="Zoom canvas out" onClick={() => zoom(1 / 1.2)}>
          <Minus size={14} />
        </IconButton>
        <Tip label="Actual size">
          <button type="button" onClick={() => zoom(1 / view.zoom)}>
            {Math.round(view.zoom * 100)}%
          </button>
        </Tip>
        <IconButton label="Zoom canvas in" onClick={() => zoom(1.2)}>
          <Plus size={14} />
        </IconButton>
        <span className="canvas-divider" />
        <IconButton label="Fit drawing" shortcut="0" onClick={fit}>
          <Maximize size={15} />
        </IconButton>
      </div>
      {error || dragging || importing ? (
        <div role="status" className="canvas-feedback">
          {error || (dragging ? 'Drop an image here' : 'Adding image…')}
        </div>
      ) : (
        !typing && guidance && <span className="canvas-hint">{guidance}</span>
      )}
    </div>
  )
}
