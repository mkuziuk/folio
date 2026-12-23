import { markFromClip } from './marks'
import { isMac } from '../platform'
import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import type { PointerEvent } from 'react'
import {
  ArrowUpRight,
  BookA,
  BookmarkPlus,
  Copy,
  NotebookPen,
  Pencil,
  Plus,
  Scan,
  Sparkles,
  Tablet,
  Trash2,
  X,
  ZoomIn,
} from 'lucide-react'
import { clamp } from '../../shared/model'
import type { Book, Clip, HighlightColor, Location, Mark, Position } from '../../shared/model'
import { loadImage } from '../books/media'
import { cx, IconButton, useCurrent } from '../components/UI'
import { useApp } from '../state'
import type { SelectionInfo, ViewPort } from './viewer'
import { emptySelection } from './viewer'
import { Colors, NotePreview, type NoteMode } from './NoteEditor'
import './annotations.css'

export function useMarks(book: Book) {
  const {
    error,
    alert,
    library: { settings },
  } = useApp()
  const [marks, setMarks] = useState<Mark[]>([])
  useEffect(() => {
    let live = true
    window.rillo
      .getMarks(book.id)
      .then((result) => {
        if (live) setMarks(result)
      })
      .catch(error)
    return () => {
      live = false
    }
  }, [book.id, error])
  const reflect = (id: string, mark?: Mark) => {
    setMarks((existing) => {
      const rest = existing.filter((m) => m.id !== id)
      return mark ? [mark, ...rest] : rest
    })
  }
  const put = async (mark: Mark, expectedCanvas?: string | null) => {
    try {
      await window.rillo.putMark(mark, expectedCanvas)
      if (mark.canvas?.items) mark = { ...mark, canvas: { ...mark.canvas, items: undefined } }
      reflect(mark.id, mark)
      return true
    } catch (e) {
      error(e)
      return false
    }
  }
  const remove = async (mark: Mark, undo = true) => {
    try {
      if (undo && mark.canvas) {
        const items = await window.rillo.getCanvas(mark.bookId, mark.id, mark.canvas.key)
        mark = { ...mark, canvas: { ...mark.canvas, items } }
      }
      await window.rillo.removeMark(mark.id)
      reflect(mark.id)
      if (undo)
        alert({
          message:
            (mark.type === 'bookmark'
              ? 'Bookmark'
              : mark.image
                ? 'Clip'
                : mark.note || mark.canvas
                  ? 'Note'
                  : 'Highlight') + ' removed',
          action: 'Undo',
          onAction: () => void put(mark),
        })
    } catch (e) {
      error(e)
    }
  }
  const create = (clip: Clip, color: HighlightColor = settings.highlightColor, note = ''): Mark =>
    markFromClip(book.id, clip, color, note)
  const toggleBookmark = (position: Position, existing?: Mark) => {
    if (existing) {
      void remove(existing)
      return
    }
    const bookmark: Mark = {
      id: crypto.randomUUID(),
      bookId: book.id,
      quote: '',
      note: '',
      color: settings.highlightColor,
      type: 'bookmark',
      created: Date.now(),
      offset: position.offset,
      page: position.page,
      chapter: position.chapter,
    }
    void put(bookmark)
  }
  return { marks, put, remove, create, toggleBookmark, reflect }
}
export type Annotations = ReturnType<typeof useMarks>

export function markClip(mark: Mark, page: number): Clip {
  return {
    markId: mark.id,
    kind: mark.image || mark.canvas ? 'image' : 'text',
    label:
      (mark.canvas ? 'Canvas' : mark.image ? 'Image' : mark.note ? 'Note' : 'Highlight') +
      ' · p. ' +
      page,
    page,
    offset: mark.offset,
    span: mark.span,
    boxes: mark.boxes,
    chapter: mark.chapter,
    text:
      mark.note || mark.canvas
        ? [
            mark.question || mark.quote,
            mark.note && (mark.answerId ? 'Saved answer — ' : 'My note — ') + mark.note,
            mark.canvas?.description,
          ]
            .filter(Boolean)
            .join('\n')
        : mark.quote,
    image: mark.canvas?.preview ?? mark.image,
  }
}

async function copyClip(clip: Clip) {
  if (!clip.image) {
    await navigator.clipboard.writeText(clip.text)
    return
  }
  const image = await loadImage(clip.image)
  const canvas = document.createElement('canvas')
  canvas.width = image.naturalWidth
  canvas.height = image.naturalHeight
  canvas.getContext('2d')!.drawImage(image, 0, 0)
  const data = await new Promise<Blob>((resolve, reject) =>
    canvas.toBlob((blob) =>
      blob ? resolve(blob) : reject(new Error('Couldn’t copy this image.')),
    ),
  )
  await navigator.clipboard.write([new ClipboardItem({ 'image/png': data })])
}

export function SelectionMenu({
  selection,
  annotations,
  close,
  ask,
  note,
  tablet,
  addToCanvas,
  recolorShared,
  zoom,
  go,
}: {
  selection: SelectionInfo
  annotations: Annotations
  close: () => void
  ask: (clip: Clip) => void
  note: (mark: Mark, mode?: NoteMode) => void
  tablet?: (mark: Mark) => void
  addToCanvas?: { label: string; send: (mark: Mark) => void }
  recolorShared?: (color: HighlightColor) => void
  zoom: (clip: Clip, illustration?: HTMLImageElement) => void
  go: (location: Location) => void
}) {
  const { alert, error, configure } = useApp()
  const { rect, clip, mark, footnote } = selection
  const link = selection.illustration?.closest<HTMLAnchorElement>('a[href]')
  const ref = useRef<HTMLDivElement>(null)
  const dismiss = useCurrent(close)
  const [placement, setPlacement] = useState({ top: 0, left: 0, below: false })
  useLayoutEffect(() => {
    const node = ref.current!
    const { offsetWidth: w, offsetHeight: h } = node
    const below = rect.top < h + 66 && innerHeight - rect.bottom > rect.top
    const top = clamp(below ? rect.bottom + 10 : rect.top - h - 10, 9, innerHeight - h - 9)
    const paneWidth = node.closest('.reading-pane')?.clientWidth ?? innerWidth
    const left = clamp(
      rect.left + rect.width / 2 - w / 2,
      10,
      Math.min(innerWidth, Math.max(w + 20, paneWidth)) - w - 10,
    )
    setPlacement({ top, left, below })
  }, [rect, mark, !!tablet, addToCanvas?.label, !!recolorShared])
  useEffect(() => {
    const onOutside = (e: PointerEvent | globalThis.PointerEvent) => {
      if (e.target instanceof Element && e.target.closest('.ask-toggle')) return
      if (e.target instanceof Node && !ref.current?.contains(e.target)) dismiss.current()
    }
    const onResize = () => dismiss.current()
    document.addEventListener('pointerdown', onOutside)
    window.addEventListener('resize', onResize)
    return () => {
      document.removeEventListener('pointerdown', onOutside)
      window.removeEventListener('resize', onResize)
    }
  }, [dismiss])
  function save(color: HighlightColor) {
    configure({ highlightColor: color })
    if (recolorShared) recolorShared(color)
    else void annotations.put(mark ? { ...mark, color } : annotations.create(clip, color))
    close()
  }
  if (footnote)
    return (
      <div
        ref={ref}
        className="panel selection-menu footnote-preview"
        role="dialog"
        aria-label={footnote.title}
        style={{ left: placement.left, top: placement.top }}
      >
        <div className="footnote-heading">
          <strong>{footnote.title}</strong>
          <span className="grow" />
          <IconButton
            className="small"
            label="Copy footnote"
            onClick={() =>
              void copyClip(clip)
                .then(() => alert('Footnote copied'))
                .catch(error)
            }
          >
            <Copy size={14} />
          </IconButton>
          <IconButton className="small" label="Close footnote" onClick={close}>
            <X size={15} />
          </IconButton>
        </div>
        <div
          className="footnote-text"
          tabIndex={0}
          onKeyDown={(e) => {
            if (e.key !== 'Escape') e.stopPropagation()
          }}
        >
          {clip.text}
        </div>
        <div className="footnote-actions">
          <button className="text-btn" onClick={() => go(footnote.destination)}>
            Open footnote <ArrowUpRight size={14} />
          </button>
          <span className="grow" />
          <button className="ask-selection" onClick={() => ask(clip)}>
            <Sparkles size={15} />
            Ask Codex
          </button>
        </div>
      </div>
    )
  return (
    <div
      ref={ref}
      className={cx('panel selection-menu', placement.below && 'below')}
      role="toolbar"
      aria-label="Selection tools"
      onMouseDown={(e) => e.preventDefault()}
      style={{ left: placement.left, top: placement.top }}
    >
      {(mark?.note || mark?.canvas) && (
        <NotePreview
          className="note-preview"
          mark={mark}
          page={clip.page}
          onRead={() => note(mark, 'read')}
        />
      )}
      <div className="selection-tools">
        {clip.image ? (
          <>
            <IconButton
              className="image-zoom"
              label="Zoom image"
              onClick={() => zoom(clip, selection.illustration)}
            >
              <ZoomIn size={16} />
              Zoom
            </IconButton>
            {link && (
              <IconButton
                label="Open link"
                onClick={() => {
                  close()
                  link.click()
                }}
              >
                <ArrowUpRight size={16} />
              </IconButton>
            )}
            <IconButton
              label="Save clip"
              onClick={() => {
                void annotations.put(annotations.create(clip))
                alert('Clip saved to Notes')
                close()
              }}
            >
              <BookmarkPlus size={17} />
            </IconButton>
          </>
        ) : (
          <Colors choose={save} current={mark?.color} />
        )}
        <span className="tool-rule" />
        {isMac && !mark && !clip.image && clip.text.length <= 80 && (
          <IconButton
            label="Look up in Dictionary"
            onClick={() => void window.rillo.defineSelection().catch(error)}
          >
            <BookA size={16} />
          </IconButton>
        )}
        <IconButton
          label={clip.image ? 'Copy image' : 'Copy text'}
          onClick={() => {
            void copyClip(clip)
              .then(() => alert('Copied'))
              .catch(error)
            close()
          }}
        >
          <Copy size={16} />
        </IconButton>
        <IconButton
          label={mark?.note || mark?.canvas ? 'Edit note' : 'Add note'}
          onClick={() => note(mark ?? annotations.create(clip))}
        >
          {mark?.note || mark?.canvas ? <Pencil size={16} /> : <NotebookPen size={17} />}
        </IconButton>
        {tablet && (
          <IconButton
            label="Write on tablet"
            onClick={() => tablet(mark ?? annotations.create(clip))}
          >
            <Tablet size={16} />
          </IconButton>
        )}
        {addToCanvas && !mark && clip.image && (
          <IconButton
            className="image-zoom"
            label={addToCanvas.label}
            onClick={() => {
              close()
              addToCanvas.send(annotations.create(clip))
            }}
          >
            <Plus size={15} /> {addToCanvas.label}
          </IconButton>
        )}
        {mark && !recolorShared && (
          <IconButton
            label="Remove highlight"
            onClick={() => {
              void annotations.remove(mark)
              close()
            }}
          >
            <Trash2 size={16} />
          </IconButton>
        )}
        <button
          className="ask-selection"
          onClick={() => ask(mark ? markClip(mark, clip.page) : clip)}
        >
          <Sparkles size={15} />
          Ask Codex
        </button>
      </div>
    </div>
  )
}

export function AreaPicker({
  port,
  position,
  done,
  close,
}: {
  port: ViewPort
  position: Position
  done: (s: SelectionInfo) => void
  close: () => void
}) {
  const { error } = useApp()
  const origin = useRef<{ x: number; y: number } | undefined>(undefined)
  const root = useRef<HTMLDivElement>(null)
  const [box, setBox] = useState<DOMRect>()
  const [busy, setBusy] = useState(false)
  const clampPoint = (e: PointerEvent) => {
    const r = root.current!.getBoundingClientRect()
    return { x: clamp(e.clientX - r.left, 0, r.width), y: clamp(e.clientY - r.top, 0, r.height) }
  }
  function selection(e: PointerEvent) {
    const from = origin.current!,
      point = clampPoint(e)
    return new DOMRect(
      Math.min(from.x, point.x),
      Math.min(from.y, point.y),
      Math.abs(from.x - point.x),
      Math.abs(from.y - point.y),
    )
  }
  async function finish(e: PointerEvent) {
    if (!origin.current || busy) return
    const rect = selection(e)
    origin.current = undefined
    if (rect.width < 8 || rect.height < 8) {
      setBox(undefined)
      return
    }
    const rootRect = root.current!.getBoundingClientRect()
    const absolute = new DOMRect(
      rootRect.left + rect.left,
      rootRect.top + rect.top,
      rect.width,
      rect.height,
    )
    const { page, offset } = port.pageAt(
      absolute.left + rect.width / 2,
      absolute.top + rect.height / 2,
    )
    setBusy(true)
    try {
      await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)))
      if (!root.current) return
      const original = await port.captureArea?.(absolute).catch(() => undefined)
      if (!root.current) return
      const image =
        original?.image ??
        (await window.rillo.capture({
          x: absolute.left,
          y: absolute.top,
          width: absolute.width,
          height: absolute.height,
        }))
      if (root.current)
        done({
          rect: absolute,
          clip: {
            kind: 'area',
            image,
            page,
            offset,
            boxes: original?.boxes,
            chapter: position.chapter,
            label: 'Area · p. ' + page,
            text: '',
          },
        })
    } catch (e) {
      error(e)
      close()
    }
  }
  return (
    <div
      ref={root}
      className={cx('area-picker', busy && 'busy', !!box && 'selecting')}
      data-testid="select-area"
      onPointerDown={(e) => {
        if (e.button !== 0 || busy) return
        e.currentTarget.setPointerCapture(e.pointerId)
        emptySelection()
        origin.current = clampPoint(e)
        setBox(undefined)
      }}
      onPointerMove={(e) => {
        if (origin.current) setBox(selection(e))
      }}
      onPointerUp={finish}
      onPointerCancel={close}
    >
      {!box && (
        <div className="area-instruction" onPointerDown={(e) => e.stopPropagation()}>
          <Scan size={17} />
          Drag to select part of the page
          <button onClick={close} aria-label="Cancel area selection">
            <X size={15} />
          </button>
        </div>
      )}
      {box && (
        <div
          className="area-box"
          style={{ left: box.left, top: box.top, width: box.width, height: box.height }}
        />
      )}
    </div>
  )
}
