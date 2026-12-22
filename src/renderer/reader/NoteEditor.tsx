import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import type { CSSProperties, KeyboardEvent } from 'react'
import {
  ArrowUpRight,
  Bold,
  BookOpen,
  Check,
  Code,
  Heading2,
  Italic,
  Link2,
  List,
  ListChecks,
  Pencil,
  PenTool,
  Quote,
  Sigma,
  Tablet,
  Trash2,
} from 'lucide-react'
import { clamp, errorMessage, highlightColors } from '../../shared/model'
import { labeledPage } from '../../shared/pageLabels'
import { chapterAt, type ReadingState, type ViewPort } from './viewer'
import type { Citation, HighlightColor, Mark } from '../../shared/model'
import type { CanvasItem, CanvasNote } from '../../shared/canvas'
import type { CanvasHandle } from '../canvas/CanvasEditor'
import { useApp } from '../state'
import { MarkdownView } from '../components/MarkdownView'
import { Busy, Confirm, cx, IconButton, Modal, Segment, Tip } from '../components/UI'
import type { EditorView } from '@codemirror/view'
import { createNoteEditor, formatNote } from './liveNotes'
import type { NoteFormat } from './noteFormat'
import { PairTablet, type AllowTablet } from './Tablet'
import './notes.css'

function DraftPreview({ load }: { load: () => Promise<CanvasNote | undefined> }) {
  const [preview, setPreview] = useState('')
  const [error, setError] = useState('')
  useEffect(() => {
    let live = true
    void load()
      .then((note) => {
        if (live) setPreview(note?.preview ?? '')
      })
      .catch((e) => {
        if (live) setError(errorMessage(e))
      })
    return () => {
      live = false
    }
  }, [load])
  return preview ? (
    <img src={preview} alt="Canvas preview" />
  ) : error ? (
    <span role="alert">{error}</span>
  ) : (
    <Busy />
  )
}

export type NoteMode = 'read' | 'edit' | 'canvas'

const formats = [
  { kind: 'heading', label: 'Heading', icon: Heading2 },
  { kind: 'bold', label: 'Bold', icon: Bold, key: 'b' },
  { kind: 'italic', label: 'Italic', icon: Italic, key: 'i' },
  { kind: 'quote', label: 'Quote', icon: Quote },
  { kind: 'list', label: 'Bulleted list', icon: List },
  { kind: 'task', label: 'Checklist', icon: ListChecks },
  { kind: 'link', label: 'Link', icon: Link2, key: 'k' },
  { kind: 'code', label: 'Code', icon: Code },
  { kind: 'math', label: 'Formula', icon: Sigma },
] satisfies { kind: NoteFormat; label: string; icon: typeof Bold; key?: string }[]

export function NotePreview({
  className,
  mark,
  page,
  onRead,
}: {
  className: string
  mark: Mark
  page: number
  onRead: () => void
}) {
  return (
    <button
      type="button"
      className={className}
      aria-label={'Read note on page ' + page}
      onClick={onRead}
    >
      <span className="note-excerpt">
        {mark.note && <MarkdownView preview text={mark.note} />}
        {mark.canvas && <img alt={mark.canvas.label} src={mark.canvas.preview} loading="lazy" />}
      </span>
      <BookOpen size={15} aria-hidden />
    </button>
  )
}

export function Colors({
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

export function NoteEditor({
  initial,
  reading,
  port,
  initialMode,
  existing,
  onSave,
  allowTablet,
  sharedCanvas,
  sharing,
  onRemove,
  onGo,
  onClose,
}: {
  initial: Mark
  reading: ReadingState
  port: ViewPort
  initialMode: NoteMode
  existing: boolean
  onSave: (mark: Mark, expectedCanvas?: string | null) => Promise<boolean>
  allowTablet?: AllowTablet
  sharedCanvas?: () => void
  sharing?: boolean
  onRemove: () => void
  onGo: (location: Citation) => void
  onClose: () => void
}) {
  const { error } = useApp()
  const openedExisting = useRef(existing).current
  const [mode, setMode] = useState<NoteMode>(
    initialMode === 'edit' && initial.canvas && !initial.note ? 'canvas' : initialMode,
  )
  const [CanvasEditor, setCanvasEditor] =
    useState<typeof import('../canvas/CanvasEditor').default>()
  useEffect(() => {
    if (mode !== 'canvas' || CanvasEditor) return
    let active = true
    void import('../canvas/CanvasEditor')
      .then((module) => {
        if (active) setCanvasEditor(() => module.default)
      })
      .catch((e) => {
        if (active) {
          setMode('edit')
          error(e)
        }
      })
    return () => {
      active = false
    }
  }, [mode, CanvasEditor, error])
  const [draft, setDraft] = useState<CanvasItem[]>()
  // The read view and Save share one rasterization of the same immutable draft.
  const renderDraft = useMemo(() => {
    let pending: Promise<CanvasNote | undefined> | undefined
    return () => (pending ??= import('../canvas/document').then((m) => m.canvasNote(draft ?? [])))
  }, [draft])
  const [busy, setBusy] = useState(false)
  const [showClip, setShowClip] = useState(false)
  const board = useRef<CanvasHandle>(null)
  const drawing = mode === 'canvas'
  const hasCanvas = draft !== undefined ? draft.length > 0 : !!initial.canvas
  const [note, setNote] = useState(initial.note)
  const [color, setColor] = useState(initial.color)
  const [confirm, setConfirm] = useState(false)
  const [pairing, setPairing] = useState(false)
  const [saving, setSaving] = useState(false)
  const view = useRef<EditorView | null>(null)
  const focus = useRef<HTMLElement | null>(null)
  const preview = useRef<HTMLDivElement>(null)
  const editing = mode === 'edit'
  const plainNote = !initial.image && !initial.quote && !initial.boxes?.length && !initial.span
  const [pageInput, setPageInput] = useState<string>()
  const { pages } = reading.position
  const originalPage = useMemo(() => port.pageFor(initial), [initial, port, reading])
  const value = pageInput ?? String(originalPage)
  const page = /^\d+$/.test(value) ? Number(value) : 0
  const valid = page >= 1 && page <= pages
  const moved = plainNote && page !== originalPage
  const canSave = !saving && !busy && valid && (!plainNote || !!note.trim() || hasCanvas)
  const changed = note !== initial.note || color !== initial.color || moved || draft !== undefined
  const saved = existing && !changed
  const location = useMemo(() => {
    // Keep an unchanged note at its exact text offset, even after reflow.
    // A move needs an offset in the new page, or none for a fixed document.
    if (!moved || !valid)
      return { page: originalPage, offset: initial.offset, chapter: initial.chapter }
    const target = port.locationFor(page)
    return {
      page: target.page,
      offset: target.offset,
      chapter: chapterAt(reading.chapters, target),
    }
  }, [moved, valid, originalPage, initial, port, page, reading])
  const printed = reading.pageLabels?.[page - 1]
  const scroll = useRef({ edit: 0, read: 0 })

  function switchMode(next: NoteMode) {
    if (next === 'canvas' && sharedCanvas) {
      if (changed) void save(sharedCanvas)
      else sharedCanvas()
      return
    }
    const current = editing ? view.current?.scrollDOM : preview.current
    if (current && mode !== 'canvas') scroll.current[mode] = current.scrollTop
    setMode(next)
  }
  const input = useCallback(
    (container: HTMLDivElement | null) => {
      if (!container) return
      const editor = createNoteEditor(container, initial.note, setNote)
      focus.current = editor.contentDOM
      view.current = editor
      return () => {
        editor.destroy()
        view.current = null
        focus.current = null
      }
    },
    [initial.note],
  )
  useLayoutEffect(() => {
    if (mode === 'edit' && view.current) {
      view.current.requestMeasure()
      view.current.focus()
      view.current.scrollDOM.scrollTop = scroll.current.edit
    } else if (mode === 'canvas') board.current?.focus()
    else if (preview.current) {
      preview.current.focus({ preventScroll: true })
      preview.current.scrollTop = scroll.current.read
    }
  }, [mode])

  function close() {
    if (saving || busy || pairing) return
    if (changed) setConfirm(true)
    else onClose()
  }
  function go(location: Citation) {
    onClose()
    onGo(location)
  }
  async function currentMark(): Promise<Mark> {
    // Keep Markdown indentation and hard line breaks exactly as written.
    const text = note.trim() ? note : ''
    const canvas = draft === undefined ? initial.canvas : await renderDraft()
    return {
      ...initial,
      ...location,
      note: text,
      canvas,
      color,
      type: initial.image ? 'clip' : text || canvas ? 'note' : 'highlight',
    }
  }
  async function save(done = onClose) {
    if (!canSave) return
    setSaving(true)
    try {
      const success = await onSave(await currentMark(), initial.canvas?.key ?? null)
      if (success) done()
      else setSaving(false)
    } catch (e) {
      error(e)
      setSaving(false)
    }
  }

  function format(kind: NoteFormat) {
    if (view.current && editing) formatNote(view.current, kind)
  }
  function shortcut(e: KeyboardEvent) {
    if (
      e.nativeEvent.isComposing ||
      confirm ||
      pairing ||
      !(e.metaKey || e.ctrlKey) ||
      e.altKey ||
      e.shiftKey
    )
      return
    const key = e.key.toLowerCase()
    const style = formats.find((option) => option.key === key)
    if (key === 'e') switchMode(mode === 'read' ? (hasCanvas && !note ? 'canvas' : 'edit') : 'read')
    else if (key === 'enter' || key === 's') void save()
    else if (style && editing && !(e.target instanceof HTMLInputElement)) format(style.kind)
    else return
    e.preventDefault()
  }
  const title = initial.answerId
    ? existing
      ? 'Saved answer'
      : 'Save answer to Notes'
    : plainNote
      ? existing
        ? 'Page note'
        : 'Add page note'
      : existing && (initial.note || initial.canvas)
        ? 'Note'
        : 'Add note'
  return (
    <Modal
      title={title}
      onClose={close}
      initial={editing ? focus : drawing ? undefined : preview}
      className={cx(
        'note-editor',
        (drawing || (mode === 'read' && hasCanvas)) && 'with-canvas',
        drawing && 'drawing',
      )}
      onKeyDown={shortcut}
      onEscapeKeyDown={(e) => {
        if (drawing && !confirm && board.current?.escape()) e.preventDefault()
      }}
      headingActions={
        <Segment<NoteMode>
          label="Note mode"
          value={mode}
          options={[
            { label: 'Read', value: 'read', icon: <BookOpen size={14} /> },
            { label: 'Edit', value: 'edit', icon: <Pencil size={13} /> },
            { label: 'Canvas', value: 'canvas', icon: <PenTool size={14} /> },
          ]}
          onChange={switchMode}
        />
      }
    >
      <div className="note-meta">
        {plainNote && (editing || drawing || !valid) ? (
          <label className="note-page">
            {reading.pageLabels ? 'PDF page' : 'Page'}
            <input
              aria-label="Note page number"
              aria-invalid={!valid}
              aria-describedby={valid ? undefined : 'note-page-error'}
              inputMode="numeric"
              value={value}
              disabled={saving}
              onChange={(e) => setPageInput(e.target.value)}
              onFocus={(e) => e.currentTarget.select()}
              onKeyDown={(e) => {
                if (e.nativeEvent.isComposing || e.ctrlKey || e.metaKey || e.altKey) return
                if (e.key === 'Enter' && valid)
                  drawing ? board.current?.focus() : view.current?.focus()
                else if (e.key === 'ArrowUp' || e.key === 'ArrowDown')
                  setPageInput(String(clamp(page + (e.key === 'ArrowUp' ? 1 : -1), 1, pages)))
                else return
                e.preventDefault()
              }}
            />
            of {pages}
            {printed && printed !== String(page) && (
              <span className="ellipsis">Label {printed}</span>
            )}
          </label>
        ) : saved ? (
          <button type="button" onClick={() => go(initial)} aria-label="Go to note source">
            {labeledPage(page, reading.pageLabels)}
            <ArrowUpRight size={13} />
          </button>
        ) : (
          <span>{labeledPage(page, reading.pageLabels)}</span>
        )}
        {saved && (editing || drawing) && plainNote && (
          <Tip label="Go to note source">
            <button
              type="button"
              className="note-source-link"
              onClick={() => go(initial)}
              aria-label="Go to note source"
            >
              <ArrowUpRight size={14} />
            </button>
          </Tip>
        )}
        {!valid ? (
          <span id="note-page-error" role="status">
            Enter a page from 1 to {pages}.
          </span>
        ) : (
          location.chapter && <span className="ellipsis">{location.chapter}</span>
        )}
        {mode === 'read' && initial.image && hasCanvas && (
          <button
            type="button"
            className="toggle-clipping"
            aria-expanded={showClip}
            onClick={() => setShowClip((open) => !open)}
          >
            {showClip ? 'Hide clipping' : 'Show clipping'}
          </button>
        )}
      </div>
      {!drawing &&
        (initial.image
          ? (editing || !hasCanvas || showClip) && <img src={initial.image} alt="Selected area" />
          : (initial.question || initial.quote) && (
              <blockquote
                className="note-source"
                style={{ borderColor: 'var(--mark-' + color + ')' }}
              >
                {initial.question ? <MarkdownView text={initial.question} /> : initial.quote}
              </blockquote>
            ))}
      <div className="note-writing" hidden={!editing}>
        <div className="note-format" role="group" aria-label="Markdown formatting">
          {formats.map(({ kind, label, icon: Icon, key }) => (
            <IconButton
              key={kind}
              label={label}
              shortcut={key && '⌘' + key.toUpperCase()}
              onMouseDown={(e) => e.preventDefault()}
              onClick={() => format(kind)}
            >
              <Icon size={16} />
            </IconButton>
          ))}
          <span className="grow" />
          <span className="markdown-label">Markdown</span>
        </div>
        <div ref={input} className="live-note rich-text" />
      </div>
      {CanvasEditor ? (
        <CanvasEditor
          ref={board}
          initial={initial}
          visible={drawing}
          onChange={setDraft}
          onBusy={setBusy}
        />
      ) : (
        drawing && (
          <div className="canvas-loading">
            <Busy />
          </div>
        )
      )}
      <div
        ref={preview}
        className="note-reading"
        hidden={mode !== 'read'}
        role="region"
        aria-label="Note preview"
        tabIndex={0}
      >
        {mode === 'read' &&
          (note.trim() ? (
            <MarkdownView
              text={note}
              citations={initial.citations}
              go={saved && initial.answerId ? go : undefined}
            />
          ) : (
            !hasCanvas && (
              <button className="text-btn" onClick={() => switchMode('edit')}>
                <Pencil size={15} />
                Write a note
              </button>
            )
          ))}
        {mode === 'read' && hasCanvas && (
          <button
            type="button"
            className="read-canvas"
            aria-label="Edit canvas"
            onClick={() => switchMode('canvas')}
          >
            {draft ? (
              <DraftPreview load={renderDraft} />
            ) : (
              <img src={initial.canvas!.preview} alt={initial.canvas!.label} />
            )}
          </button>
        )}
      </div>
      <div className="actions">
        {editing && !initial.image && !initial.answerId && (
          <Colors choose={setColor} current={color} />
        )}
        {existing && !sharing && (
          <IconButton
            label={
              initial.answerId
                ? 'Delete saved answer'
                : plainNote
                  ? 'Delete note'
                  : 'Delete note and highlight'
            }
            disabled={saving || busy}
            onClick={() => {
              onRemove()
              onClose()
            }}
          >
            <Trash2 size={16} />
          </IconButton>
        )}
        {drawing && allowTablet && (
          <button
            type="button"
            className="text-btn"
            disabled={saving || busy || !valid || (existing && !canSave)}
            onClick={() => setPairing(true)}
          >
            <Tablet size={16} />
            Write on tablet
          </button>
        )}
        <span className="grow" />
        {mode === 'read' && saved ? (
          <button className="btn primary" onClick={onClose}>
            Done
          </button>
        ) : (
          <>
            <button className="btn toned" disabled={saving || busy} onClick={close}>
              Cancel
            </button>
            <Tip label="Save note" shortcut="⌘↩">
              <button className="btn primary" disabled={!canSave} onClick={() => void save()}>
                Save
              </button>
            </Tip>
          </>
        )}
      </div>
      {pairing && allowTablet && (
        <PairTablet
          cancel={() => setPairing(false)}
          done={onClose}
          allow={allowTablet}
          saving={changed && canSave}
          prepare={async () => {
            const mark = await currentMark()
            const { readCanvas } = await import('../canvas/document')
            return {
              mark,
              page,
              pdf: !!reading.pageLabels,
              items: await readCanvas(mark),
              save: changed && canSave,
              original: openedExisting
                ? {
                    note: initial.note,
                    color: initial.color,
                    page: initial.page,
                    offset: initial.offset,
                    revision: initial.canvas?.key,
                  }
                : undefined,
            }
          }}
        />
      )}
      {confirm && (
        <Confirm
          title="Discard changes?"
          description="Your edits to this note haven’t been saved."
          ok="Discard changes"
          danger
          onConfirm={onClose}
          onClose={() => setConfirm(false)}
        />
      )}
    </Modal>
  )
}
