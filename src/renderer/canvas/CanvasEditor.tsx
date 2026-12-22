import { useEffect, useState, type ComponentProps, type Ref } from 'react'
import {
  ChartSpline,
  Check,
  ImagePlus,
  Maximize,
  Minus,
  Plus,
  Redo2,
  Scan,
  Undo2,
} from 'lucide-react'
import type { CanvasItem } from '../../shared/canvas'
import { errorMessage, type Mark } from '../../shared/model'
import { Busy, cx, IconButton, Pop, Tip } from '../components/UI'
import { useApp } from '../state'
import { picturesFor, readCanvas } from './document'
import { inkColor, type Pictures } from './paint'
import { Thickness, ThicknessIcon } from './Thickness'
import {
  CanvasBoard,
  tools,
  type CanvasHandle,
  type CanvasControls,
  type LiveCanvas,
} from './CanvasBoard'

export type { CanvasHandle } from './CanvasBoard'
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
  return (
    <DesktopBoard
      {...props}
      image={props.initial.image}
      start={loaded.items}
      initialImages={loaded.pictures}
    />
  )
}

export function SharedCanvas({
  live,
  image,
  ref,
}: {
  live: LiveCanvas
  image?: string
  ref?: Ref<CanvasHandle>
}) {
  return <DesktopBoard live={live} image={image} ref={ref} visible start={live.drawing.items} />
}

function DesktopBoard(props: Omit<ComponentProps<typeof CanvasBoard>, 'controls'>) {
  const { opened, update } = useApp()
  return (
    <CanvasBoard
      {...props}
      controls={DesktopControls}
      initialWidths={opened?.canvasWidths}
      onWidths={(canvasWidths) => {
        if (opened) void update({ type: 'edit', ids: [opened.id], changes: { canvasWidths } })
      }}
    />
  )
}

function DesktopControls({
  importing,
  tool,
  choose,
  insertImage,
  plotOpen,
  togglePlot,
  plotForm,
  palette,
  setPalette,
  thickness,
  sizing,
  setSizing,
  color,
  dark,
  highlighting,
  paletteColors,
  setColor,
  image,
  items,
  insertClip,
  canUndo,
  canRedo,
  history,
  zoom,
  scale,
  fit,
}: CanvasControls) {
  return (
    <>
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
          onClick={() => insertImage()}
        >
          <ImagePlus size={18} />
        </IconButton>
        <Pop
          label="Plot function"
          align="center"
          className="plot-pop"
          autofocus
          open={plotOpen}
          onOpenChange={(open) => {
            togglePlot(open)
          }}
          trigger={
            <IconButton label="Plot function" shortcut="G" active={plotOpen} side="bottom">
              <ChartSpline size={19} />
            </IconButton>
          }
        >
          {plotForm}{' '}
        </Pop>
        <span className="canvas-divider" />
        <Pop
          label="Canvas thickness"
          className="width-pop"
          align="center"
          open={sizing}
          onOpenChange={setSizing}
          trigger={
            <IconButton
              label={tool === 'eraser' ? 'Eraser size' : 'Stroke thickness'}
              side="bottom"
              active={sizing}
              disabled={!thickness}
            >
              <ThicknessIcon />
            </IconButton>
          }
        >
          {thickness && <Thickness {...thickness} />}
        </Pop>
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
      {image && !items.length && (
        <button className="canvas-clip btn toned" onClick={() => insertClip()}>
          <Scan size={16} /> Draw on clipping
        </button>
      )}
      <div className="canvas-strip canvas-undo">
        <IconButton
          label="Undo drawing"
          shortcut="⌘Z"
          disabled={importing || !canUndo}
          onClick={() => history(false)}
        >
          <Undo2 size={16} />
        </IconButton>
        <IconButton
          label="Redo drawing"
          shortcut="⇧⌘Z"
          disabled={importing || !canRedo}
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
          <button type="button" aria-label="Actual size" onClick={() => zoom(1 / scale)}>
            {Math.round(scale * 100)}%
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
    </>
  )
}
