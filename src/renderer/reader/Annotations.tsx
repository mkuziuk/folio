import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import type { CSSProperties, PointerEvent } from 'react'
import {
  ArrowUpRight,
  BookA,
  BookmarkPlus,
  Check,
  Copy,
  Maximize2,
  NotebookPen,
  Pencil,
  Scan,
  Sparkles,
  Trash2,
  X,
} from 'lucide-react'
import { clamp, highlightColors } from '../../shared/model'
import type { Book, Clip, HighlightColor, Location, Mark, Position } from '../../shared/model'
import { loadImage } from '../books/media'
import { cx, IconButton, Modal, Tip, useCurrent } from '../components/UI'
import { useApp } from '../state'
import type { SelectionInfo, ViewPort } from './viewer'
import { emptySelection } from './viewer'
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
    window.folio
      .getMarks(book.id)
      .then((result) => {
        if (live) setMarks(result)
      })
      .catch(error)
    return () => {
      live = false
    }
  }, [book.id, error])
  const put = async (mark: Mark) => {
    try {
      await window.folio.putMark(mark)
      setMarks((existing) => [mark, ...existing.filter((m) => m.id !== mark.id)])
    } catch (e) {
      error(e)
    }
  }
  const remove = async (mark: Mark, undo = true) => {
    try {
      await window.folio.removeMark(mark.id)
      setMarks((existing) => existing.filter((m) => m.id !== mark.id))
      if (undo)
        alert({
          message:
            (mark.type === 'bookmark'
              ? 'Bookmark'
              : mark.image
                ? 'Clip'
                : mark.note
                  ? 'Note'
                  : 'Highlight') + ' removed',
          action: 'Undo',
          onAction: () => void put(mark),
        })
    } catch (e) {
      error(e)
    }
  }
  const create = (
    clip: Clip,
    color: HighlightColor = settings.highlightColor,
    note = '',
  ): Mark => ({
    bookId: book.id,
    id: crypto.randomUUID(),
    type: clip.kind === 'area' || clip.kind === 'image' ? 'clip' : note ? 'note' : 'highlight',
    quote: clip.text,
    chapter: clip.chapter ?? '',
    page: clip.page,
    offset: clip.offset,
    span: clip.span,
    boxes: clip.boxes,
    image: clip.image,
    note,
    color,
    created: Date.now(),
  })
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
  return { marks, put, remove, create, toggleBookmark }
}
export type Annotations = ReturnType<typeof useMarks>

export function markClip(mark: Mark, page: number): Clip {
  return {
    kind: mark.image ? 'image' : 'text',
    label: (mark.image ? 'Image' : mark.note ? 'Note' : 'Highlight') + ' · p. ' + page,
    page,
    offset: mark.offset,
    span: mark.span,
    boxes: mark.boxes,
    chapter: mark.chapter,
    text: mark.note
      ? [
          mark.question || mark.quote,
          (mark.answerId ? 'Saved answer — ' : 'My note — ') + mark.note,
        ]
          .filter(Boolean)
          .join('\n')
      : mark.quote,
    image: mark.image,
  }
}

function Colors({
  current,
  choose,
}: {
  current?: HighlightColor
  choose: (color: HighlightColor) => void
}) {
  return (
    <div className="highlight-options" role="group" aria-label="Highlight color">
      {highlightColors.map((c) => (
        <Tip label={'Highlight ' + c} key={c}>
          <button
            type="button"
            className="highlighter"
            aria-label={'Highlight ' + c}
            aria-pressed={current === c}
            style={{ '--swatch': 'var(--mark-' + c + ')' } as CSSProperties}
            onClick={() => choose(c)}
          >
            {current === c && <Check size={14} />}
          </button>
        </Tip>
      ))}
    </div>
  )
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
  zoom,
  go,
}: {
  selection: SelectionInfo
  annotations: Annotations
  close: () => void
  ask: (clip: Clip) => void
  note: (mark: Mark) => void
  zoom: (clip: Clip) => void
  go: (location: Location) => void
}) {
  const { alert, error, configure } = useApp()
  const { rect, clip, mark, footnote } = selection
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
  }, [rect, mark])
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
    void annotations.put(mark ? { ...mark, color } : annotations.create(clip, color))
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
      {mark?.note && (
        <button type="button" className="note-preview" onClick={() => note(mark)}>
          {mark.note}
        </button>
      )}
      <div className="selection-tools">
        {clip.image ? (
          <>
            <IconButton label="Enlarge image" onClick={() => zoom(clip)}>
              <Maximize2 size={16} />
            </IconButton>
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
        {!mark && !clip.image && clip.text.length <= 80 && (
          <IconButton
            label="Look up in Dictionary"
            onClick={() => void window.folio.defineSelection().catch(error)}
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
          label={mark?.note ? 'Edit note' : 'Add note'}
          onClick={() => note(mark ?? annotations.create(clip))}
        >
          {mark?.note ? <Pencil size={16} /> : <NotebookPen size={17} />}
        </IconButton>
        {mark && (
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

export function NoteEditor({
  initial,
  existing,
  onSave,
  onRemove,
  onClose,
}: {
  initial: Mark
  existing: boolean
  onSave: (mark: Mark) => void
  onRemove: () => void
  onClose: () => void
}) {
  const [note, setNote] = useState(initial.note)
  const [color, setColor] = useState(initial.color)
  const input = useRef<HTMLTextAreaElement>(null)
  const plainNote = !initial.image && !initial.quote && !initial.boxes?.length && !initial.span
  const canSave = !plainNote || !!note.trim()
  function save() {
    if (!canSave) return
    const text = note.trim()
    onSave({
      ...initial,
      note: text,
      color,
      type: initial.image ? 'clip' : text ? 'note' : 'highlight',
    })
    onClose()
  }
  return (
    <Modal
      title={
        existing
          ? 'Edit note'
          : initial.answerId
            ? 'Save answer to Notes'
            : plainNote
              ? 'Add page note'
              : 'Add note'
      }
      onClose={onClose}
      initial={input}
      className="note-editor"
    >
      {initial.image ? (
        <img src={initial.image} alt="Selected area" />
      ) : (
        (initial.question || initial.quote) && (
          <blockquote style={{ borderColor: 'var(--mark-' + color + ')' }}>
            {initial.question || initial.quote}
          </blockquote>
        )
      )}
      <div className="note-meta">
        {initial.chapter && initial.chapter + ' · '}Page {initial.page}
      </div>
      <textarea
        ref={input}
        className="field"
        placeholder="Write a note…"
        aria-label="Note"
        value={note}
        onChange={(e) => setNote(e.target.value)}
        onKeyDown={(e) => {
          if ((e.metaKey || e.ctrlKey) && e.key === 'Enter') {
            e.preventDefault()
            save()
          }
        }}
        maxLength={30000}
      />
      <div className="actions">
        {!initial.image && !initial.answerId && <Colors choose={setColor} current={color} />}
        <span className="grow" />
        {existing && (
          <IconButton
            label={
              initial.answerId
                ? 'Delete saved answer'
                : plainNote
                  ? 'Delete note'
                  : 'Delete note and highlight'
            }
            onClick={() => {
              onRemove()
              onClose()
            }}
          >
            <Trash2 size={17} />
          </IconButton>
        )}
        <button className="btn toned" onClick={onClose}>
          Cancel
        </button>
        <button className="btn primary" disabled={!canSave} onClick={save}>
          Save
        </button>
      </div>
    </Modal>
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
        (await window.folio.capture({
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
