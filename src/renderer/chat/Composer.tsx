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
  FolderOpen,
  Image,
  LockKeyholeOpen,
  NotebookPen,
  Paperclip,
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
  chooseFiles: () => void
  addingFiles: boolean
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
  const [tab, setTab] = useState<'main' | 'pages' | 'marks' | 'folder'>('main')
  const [range, setRange] = useState('')
  const [useLabels, setUseLabels] = useState(false)
  const [includeImage, setIncludeImage] = useState(false)
  const [rememberFolder, setRememberFolder] = useState(!!session.folder?.remembered)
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
            disabled={session.switching}
            onClick={() => {
              setOpen(false)
              props.chooseFiles()
            }}
          >
            <Paperclip size={16} />
            Attach files…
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
          {!session.fullAccess && (
            <button
              disabled={!!session.working || session.switching}
              onClick={() => setTab('folder')}
            >
              <FolderOpen size={16} />
              {session.folder ? 'Change folder…' : 'Connect folder…'}
            </button>
          )}
          <button
            disabled={!session.fullAccess && (!!session.working || session.switching)}
            onClick={() => {
              setOpen(false)
              if (session.fullAccess) session.disconnectFullAccess()
              else void session.enableFullAccess()
            }}
          >
            <LockKeyholeOpen size={16} />
            {session.fullAccess ? 'Turn off full access' : 'Enable full access'}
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
            {tab === 'pages'
              ? 'Add pages'
              : tab === 'folder'
                ? 'Read-only folder'
                : 'Notes & bookmarks'}
          </div>
          {tab === 'folder' ? (
            <div className="attach-pages folder-consent">
              <p>
                Codex can see matching filenames, requested excerpts and PDF page images from this
                folder and its subfolders.
              </p>
              <p>PDF, Markdown and text files only. Disconnect at any time.</p>
              <Row label="Remember for this chat">
                <Toggle
                  label="Remember folder for this chat"
                  checked={rememberFolder}
                  onChange={setRememberFolder}
                />
              </Row>
              <button
                type="button"
                className="btn primary"
                onClick={() => {
                  setOpen(false)
                  void session.chooseFolder(rememberFolder)
                }}
              >
                Choose folder…
              </button>
            </div>
          ) : tab === 'pages' ? (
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

export function Permissions({ session }: { session: ChatSession }) {
  const [open, setOpen] = useState(false)
  const full = !!session.fullAccess
  const {
    library: { settings },
    configure,
  } = useApp()
  return (
    <Pop
      label="Book access"
      open={open}
      onOpenChange={setOpen}
      className="book-access"
      align="end"
      side="top"
      trigger={
        <button
          className={cx('access-btn', full && 'full-access')}
          aria-label={full ? 'Full access' : 'Book access'}
          type="button"
          title={full ? 'Full computer access is on for this chat' : 'Book access'}
        >
          {full ? (
            <LockKeyholeOpen size={13} />
          ) : settings.preventSpoilers ? (
            <EyeOff size={13} />
          ) : settings.allowBookSearch ? (
            <BookOpen size={13} />
          ) : (
            <ShieldCheck size={13} />
          )}
          {full
            ? 'Full access'
            : settings.allowBookSearch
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
      <div className="access-choice">
        <h3>{full ? 'Full access is on' : 'Full access'}</h3>
        <p>
          {full
            ? 'Commands can reach files outside this book and bypass page limits. Remembered for this chat until you turn it off.'
            : 'Codex can run commands, use the network and read, change or delete files on this computer. This chat will remember your choice.'}
        </p>
        <button
          type="button"
          className="btn toned"
          disabled={!full && (!!session.working || session.switching)}
          onClick={() => {
            setOpen(false)
            if (full) session.disconnectFullAccess()
            else void session.enableFullAccess()
          }}
        >
          {full ? 'Turn off full access' : 'Enable full access'}
        </button>
      </div>
      <p>
        Your question, attachments, book details and recent chat history go to your signed-in Codex
        CLI. Files it reads may also be shared.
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
    if (!open || !focusRequest) return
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
        {(automatic || !!clips.length || busy || session.folder) && (
          <div className="chat-references">
            {session.folder && (
              <div
                className="chat-reference removable folder-ref"
                title={
                  session.folder.name +
                  ' · Read-only for this chat. Codex can see matching filenames, excerpts and PDF page images.'
                }
              >
                <span className="ref-button">
                  <FolderOpen size={14} />
                  <span className="ellipsis">{session.folder.name}</span>
                  <span>· Read-only</span>
                </span>
                <button
                  type="button"
                  className="remove-ref"
                  aria-label="Disconnect folder"
                  title={working ? 'Stop answer and disconnect folder' : 'Disconnect folder'}
                  onClick={session.disconnectFolder}
                >
                  <X size={12} />
                </button>
              </div>
            )}
            {busy && (
              <div className="chat-reference current-ref">
                <span className="ref-button" role="status">
                  {props.addingFiles ? 'Adding files…' : 'Adding pages…'}
                </span>
                <button
                  type="button"
                  className="remove-ref"
                  aria-label={props.addingFiles ? 'Cancel adding files' : 'Cancel adding pages'}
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
                clip={clip.kind === 'file' ? clip : clipAt(clip, port.pageFor(clip))}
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
          readOnly={switching}
          aria-label="Question for Codex"
          placeholder={
            clips.some((c) => c.kind === 'file')
              ? 'Ask about your attachments…'
              : clips.length
                ? 'Ask about your selection…'
                : 'Ask about this book…'
          }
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
          <Permissions session={session} />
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
