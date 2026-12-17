import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import type { RefObject } from 'react'
import {
  ArrowUp,
  BookMarked,
  BookOpen,
  Check,
  ChevronLeft,
  EyeOff,
  FilePlus2,
  FileText,
  Image,
  NotebookPen,
  Plus,
  Scan,
  Search,
  ShieldCheck,
  Square,
  X,
} from 'lucide-react'
import type { Clip, Mark } from '../../shared/model'
import { markClip } from '../reader/Annotations'
import { PageNumbering } from '../reader/PageNumbering'
import { formatLabelRange } from '../../shared/pageLabels'
import { Busy, IconButton, Pop, Row, Toggle, cx } from '../components/UI'
import { useApp } from '../state'
import { clipAt, maxClips, pageRange } from './context'
import { CurrentPages, Reference } from './MessageBody'
import { Options } from './Options'
import type { ChatProps } from './ChatPane'
import type { ChatSession } from './useChat'

type Props = ChatProps & {
  session: ChatSession
  value: string
  setValue: (input: string) => void
  input: RefObject<HTMLTextAreaElement | null>
  pendingReference?: AbortController
  setPendingReference: (task?: AbortController) => void
  sharePage: boolean
  setSharePage: (on: boolean) => void
  submit: (question: string) => void
}

function Attach({ props, onAdded }: { props: Props; onAdded: () => void }) {
  const { port, reading, session, marks, selectArea, clips, setClips, setSharePage } = props
  const { alert, error } = useApp()
  const [open, setOpen] = useState(false)
  const [tab, setTab] = useState<'main' | 'pages' | 'marks'>('main')
  const [range, setRange] = useState('')
  const [useLabels, setUseLabels] = useState(false)
  const [includeImage, setIncludeImage] = useState(false)
  const busy = !!props.pendingReference
  const field = useRef<HTMLInputElement>(null)
  const page = reading.position.page
  const parsed = pageRange(
    range,
    session.limit,
    maxClips - clips.length,
    useLabels ? reading.pageLabels : undefined,
  )
  const first = parsed.numbers?.[0] ?? page
  const last = parsed.numbers?.at(-1) ?? page

  useEffect(() => {
    if (tab === 'pages') field.current?.select()
  }, [tab, useLabels])

  function show(value: boolean) {
    setOpen(value)
    if (value) {
      setTab('main')
      setUseLabels(false)
      setRange(String(page))
      setIncludeImage(false)
    }
  }
  function attach(newClips: Clip[]) {
    if (newClips.some((c) => c.page > session.limit)) {
      alert({ message: 'This page is beyond your spoiler limit.', error: true })
      return
    }
    const pending = newClips.filter(
      (c) =>
        !clips.some(
          (p) =>
            port.pageFor(p) === c.page &&
            p.kind === c.kind &&
            c.text === p.text &&
            p.image === c.image,
        ),
    )
    if (pending.length + clips.length > maxClips) {
      alert('You can attach up to eight references.')
      return
    }
    if (!pending.length) alert('Already attached')
    setClips((old) => [...old, ...pending].slice(0, maxClips))
    setOpen(false)
    onAdded()
  }
  async function addPages(numbers: number[], visual: boolean) {
    props.pendingReference?.abort()
    const task = new AbortController()
    props.setPendingReference(task)
    try {
      const pages: Clip[] = []
      for (const number of numbers) {
        pages.push(await port.getPage(number, visual))
        if (task.signal.aborted) return
      }
      if (visual && !pages.some((c) => c.image))
        alert('Couldn’t render the page image. Added page text.')
      attach(pages)
    } catch (e) {
      if (!task.signal.aborted) error(e)
    } finally {
      if (!task.signal.aborted) props.setPendingReference()
    }
  }
  function addMark(mark: Mark) {
    const number = port.pageFor(mark)
    if (mark.type === 'bookmark') void addPages([number], false)
    else attach([markClip(mark, number)])
  }
  return (
    <Pop
      open={open}
      onOpenChange={show}
      side="top"
      align="start"
      label="Add a reference"
      className="add-context"
      trigger={
        <IconButton label="Add a reference" className="add-reference" disabled={busy}>
          {busy ? <Busy /> : <Plus size={18} />}
        </IconButton>
      }
    >
      {tab === 'main' ? (
        <>
          <button
            onClick={() => {
              if (clips.length) void addPages([page], false)
              else {
                setSharePage(true)
                setOpen(false)
                onAdded()
              }
            }}
          >
            <FileText size={16} />
            Current page
            <span className="grow" />
            {props.sharePage && !clips.length ? (
              <Check className="accent" size={15} />
            ) : (
              <span className="subtle">{page}</span>
            )}
          </button>
          <button onClick={() => setTab('pages')}>
            <FilePlus2 size={16} />
            Add pages…
          </button>
          <button
            onClick={() => {
              setOpen(false)
              props.findPassage()
            }}
          >
            <Search size={16} />
            Find a passage…
          </button>
          <button
            onClick={() => void addPages([page], true)}
            disabled={!session.selection?.model.images || busy}
          >
            <Image size={16} />
            Include page image
          </button>
          <button
            onClick={() => {
              setOpen(false)
              selectArea()
            }}
          >
            <Scan size={16} />
            Select an area
          </button>
          <button onClick={() => setTab('marks')}>
            <NotebookPen size={16} />
            Notes & bookmarks
            <span className="grow" />
            <span className="subtle">{marks.length}</span>
          </button>
        </>
      ) : (
        <>
          <div className="attach-head">
            <IconButton
              label="All references"
              className="small"
              tip={false}
              onClick={() => setTab('main')}
            >
              <ChevronLeft size={17} />
            </IconButton>
            {tab === 'pages' ? 'Add pages' : 'Notes & bookmarks'}
          </div>
          {tab === 'pages' ? (
            <div className="attach-pages">
              {reading.pageLabels && (
                <PageNumbering
                  labels={useLabels}
                  change={(mode) => {
                    if (mode === useLabels) return
                    setRange(formatLabelRange(first, last, mode ? reading.pageLabels : undefined))
                    setUseLabels(mode)
                  }}
                />
              )}
              <label className="field-label" htmlFor="attach-pages">
                {useLabels ? 'Label or range' : 'Page or range · up to ' + session.limit}
              </label>
              <input
                ref={field}
                id="attach-pages"
                className="field"
                placeholder="e.g. 3–5"
                inputMode="text"
                value={range}
                maxLength={useLabels ? 132 : 25}
                onChange={(e) => setRange(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter' && parsed.numbers && !busy) {
                    e.preventDefault()
                    void addPages(parsed.numbers, includeImage)
                  }
                }}
              />
              {range && parsed.problem && <p className="error-text">{parsed.problem}</p>}
              {useLabels && parsed.numbers && (
                <p className="number-match">
                  {first === last ? 'PDF page ' : 'PDF pages '}
                  {formatLabelRange(first, last)}
                </p>
              )}
              {session.selection?.model.images && (
                <Row label="Include page images">
                  <Toggle
                    label="Include page images"
                    checked={includeImage}
                    onChange={setIncludeImage}
                  />
                </Row>
              )}
              <button
                className="btn primary"
                disabled={!parsed.numbers || busy}
                onClick={() => void addPages(parsed.numbers!, includeImage)}
              >
                {busy ? <Busy /> : 'Add to question'}
              </button>
            </div>
          ) : (
            <div className="attach-marks">
              {!marks.length && <p>Save a note, highlight, or bookmark to use it here.</p>}
              {marks.map((mark) => (
                <button key={mark.id} onClick={() => addMark(mark)} disabled={busy}>
                  {mark.image ? (
                    <img src={mark.image} alt="" />
                  ) : mark.type === 'bookmark' ? (
                    <BookMarked size={16} />
                  ) : (
                    <span
                      className="attach-swatch"
                      style={{ background: 'var(--mark-' + mark.color + ')' }}
                    />
                  )}
                  <div className="grow">
                    <div className="ellipsis">
                      {mark.note ||
                        mark.quote ||
                        mark.chapter ||
                        (mark.image ? 'Image' : 'Bookmark')}
                    </div>
                    <small>Page {port.pageFor(mark)}</small>
                  </div>
                </button>
              ))}
            </div>
          )}
        </>
      )}
    </Pop>
  )
}

export function Permissions() {
  const {
    library: { settings },
    configure,
  } = useApp()
  return (
    <Pop
      label="Book access"
      className="book-access"
      align="end"
      side="top"
      trigger={
        <button className="access-btn" aria-label="Book access" type="button" title="Book access">
          {settings.preventSpoilers ? (
            <EyeOff size={13} />
          ) : settings.allowBookSearch ? (
            <BookOpen size={13} />
          ) : (
            <ShieldCheck size={13} />
          )}
          {settings.allowBookSearch
            ? settings.preventSpoilers
              ? 'No spoilers'
              : 'Book access'
            : 'Attached only'}
        </button>
      }
    >
      <h3>Book access</h3>
      <Row
        label="Search the open book"
        description="Codex can look up passages and other pages in this book."
      >
        <Toggle
          label="Search the open book"
          checked={settings.allowBookSearch}
          onChange={(allowBookSearch) => configure({ allowBookSearch })}
        />
      </Row>
      <Row label="Avoid spoilers" description="Limit lookups to the open page and earlier pages.">
        <Toggle
          label="Avoid spoilers"
          checked={settings.preventSpoilers}
          onChange={(preventSpoilers) => configure({ preventSpoilers })}
        />
      </Row>
      <p>
        Sending a question shares book details, attached material, and recent chat history through
        your signed-in Codex CLI. Changes apply to the next question.
      </p>
    </Pop>
  )
}

export function Composer(props: Props) {
  const {
    open,
    focusRequest,
    clips,
    setClips,
    go,
    zoom,
    port,
    reading,
    session,
    input,
    value,
    setValue,
    sharePage,
    setSharePage,
    submit,
  } = props
  const { working, service, connected, switching } = session
  const busy = !!props.pendingReference
  const automatic = sharePage && !clips.length && !busy
  const { page } = reading.position
  const focus = () => {
    const active = document.activeElement
    return requestAnimationFrame(() => {
      if (document.activeElement === active || document.activeElement === document.body)
        input.current?.focus({ preventScroll: true })
    })
  }
  useEffect(() => {
    if (!open) return
    const id = focus()
    return () => cancelAnimationFrame(id)
  }, [focusRequest, open, input])
  useLayoutEffect(() => {
    const area = input.current
    if (!open || !area) return
    area.style.height = 'auto'
    area.style.height = area.scrollHeight + 'px'
  }, [value, open, input])
  const send = () => {
    if (!busy && !working && connected && !switching && value.trim()) submit(value)
  }
  return (
    <div className="composer-wrap">
      {service && !service.connected && (
        <div className="codex-error" role="alert">
          {service.problem || 'Codex CLI is not connected.'}
        </div>
      )}
      <div className="composer">
        {(automatic || !!clips.length || busy) && (
          <div className="chat-references">
            {busy && (
              <div className="chat-reference current-ref">
                <span className="ref-button" role="status">
                  Adding pages…
                </span>
                <button
                  type="button"
                  className="remove-ref"
                  aria-label="Cancel adding pages"
                  onClick={() => {
                    props.pendingReference?.abort()
                    props.setPendingReference()
                  }}
                >
                  <X size={12} />
                </button>
              </div>
            )}
            {automatic && (
              <CurrentPages
                page={page}
                pageLabels={reading.pageLabels}
                end={session.toPage}
                scan={!!reading.noText}
                port={port}
                zoom={zoom}
                pin={(pages) => {
                  setClips(pages.map((c) => ({ ...c, pinned: true })))
                  focus()
                }}
                remove={() => {
                  setSharePage(false)
                  focus()
                }}
              />
            )}
            {clips.map((clip, i) => (
              <Reference
                key={i}
                clip={clipAt(clip, port.pageFor(clip))}
                go={go}
                zoom={zoom}
                pin={() => {
                  setClips((old) => old.map((c) => (c === clip ? { ...c, pinned: !c.pinned } : c)))
                  focus()
                }}
                remove={() => {
                  setClips((old) => old.filter((_, index) => index !== i))
                  focus()
                }}
              />
            ))}
          </div>
        )}
        <textarea
          rows={1}
          value={value}
          ref={input}
          onChange={(e) => setValue(e.target.value)}
          aria-label="Question for Codex"
          placeholder={clips.length ? 'Ask about your selection…' : 'Ask about this book…'}
          maxLength={30000}
          onKeyDown={(e) => {
            if (e.key === 'Enter' && !e.nativeEvent.isComposing && !e.shiftKey) {
              e.preventDefault()
              send()
            }
            if (e.key === 'Backspace' && !value && clips.length && !e.repeat) {
              e.preventDefault()
              setClips((old) => old.slice(0, -1))
            }
          }}
        />
        <div className="compose-actions">
          <Attach key={session.chat?.id ?? 'new'} props={props} onAdded={focus} />
          <Permissions />
          <span className="grow" />
          {working ? (
            <IconButton className="send-btn" label="Stop answer" onClick={session.stop}>
              <Square size={11} fill="currentColor" />
            </IconButton>
          ) : (
            <IconButton
              className={cx('send-btn', !busy && !!value.trim() && 'ready')}
              disabled={busy || !connected || !value.trim() || switching}
              label="Send question"
              shortcut="↵"
              onClick={send}
            >
              <ArrowUp size={18} />
            </IconButton>
          )}
        </div>
      </div>
      <Options session={session} />
    </div>
  )
}
