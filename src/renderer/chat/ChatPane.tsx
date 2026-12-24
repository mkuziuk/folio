import { useCallback, useDeferredValue, useEffect, useLayoutEffect, useRef, useState } from 'react'
import type { CSSProperties, Dispatch, SetStateAction } from 'react'
import {
  ArrowDown,
  Check,
  Undo2,
  BookmarkCheck,
  BookmarkPlus,
  BookOpen,
  ChevronRight,
  Download,
  History,
  List,
  MessageCircle,
  MessageSquarePlus,
  NotebookPen,
  Paperclip,
  Pencil,
  RefreshCcw,
  Search,
  ScanSearch,
  Settings,
  Sparkles,
  TextQuote,
  Trash2,
  X,
} from 'lucide-react'
import type { Book, Chat, Clip, Location, Mark, Message } from '../../shared/model'
import type { ReadingState, ViewPort } from '../reader/viewer'
import { chatPanelWidth, minimumChatWidth } from '../reader/viewer'
import { Busy, Confirm, IconButton, Logo, Modal, Pop, cx, useCurrent } from '../components/UI'
import { newChatShortcut } from '../platform'
import { useApp } from '../state'
import { conversationMarkdown } from '../notes'
import { Composer } from './Composer'
import { Answer, UserMessage } from './MessageBody'
import { ReplyQuote } from './ReplyQuote'
import { maxClips } from './context'
import { attachFiles, fileTypes } from './attachments'
import { useChat, type ChatSession } from './useChat'
import type { PutNote } from './writing'
import './chat.css'

export interface ChatProps {
  open: boolean
  width: number
  viewport: number
  overlay: boolean
  close: () => void
  book: Book
  reading: ReadingState
  port: ViewPort
  focusRequest: number
  newChatRequested: boolean
  onNewChatHandled: () => void
  clips: Clip[]
  setClips: Dispatch<SetStateAction<Clip[]>>
  go: (target: Location) => void
  selectArea: () => void
  zoom: (clip: Clip) => void
  marks: Mark[]
  readNote: (mark: Mark) => void
  saveNote: PutNote
  saveAnswer: (answer: Message, question?: Message) => void
}

function RenameChat({
  chat,
  save,
  close,
}: {
  chat: Chat
  save: (title: string) => void
  close: () => void
}) {
  const [title, setTitle] = useState(chat.title)
  const field = useRef<HTMLInputElement>(null)
  useEffect(() => field.current?.select(), [])
  return (
    <Modal title="Rename chat" initial={field} onClose={close}>
      <form
        onSubmit={(event) => {
          event.preventDefault()
          if (title.trim()) {
            save(title)
            close()
          }
        }}
      >
        <input
          ref={field}
          aria-label="Chat title"
          className="field"
          maxLength={100}
          value={title}
          onChange={(event) => setTitle(event.target.value)}
        />
        <div className="actions">
          <button type="button" className="btn toned" onClick={close}>
            Cancel
          </button>
          <button type="submit" className="btn primary" disabled={!title.trim()}>
            Rename
          </button>
        </div>
      </form>
    </Modal>
  )
}

function HistoryButton({
  session,
  choose,
  book,
}: {
  session: ChatSession
  choose: (chat: Chat) => void
  book: Book
}) {
  const [open, setOpen] = useState(false)
  const [removing, setRemoving] = useState<Chat>()
  const [renaming, setRenaming] = useState<Chat>()
  const [query, setQuery] = useState('')
  const { alert, error } = useApp()
  const matching = session.chats.filter((c) =>
    c.title.toLocaleLowerCase().includes(query.trim().toLocaleLowerCase()),
  )
  async function save() {
    if (!session.chat || !session.messages.length) return
    setOpen(false)
    try {
      if (
        await window.rillo.exportNotes(
          book.id,
          conversationMarkdown(book, session.chat, session.messages),
          'chat',
        )
      )
        alert('Conversation exported')
    } catch (e) {
      error(e)
    }
  }
  return (
    <>
      <Pop
        open={open}
        onOpenChange={(value) => {
          setOpen(value)
          setQuery('')
        }}
        label="Chat history"
        className="chat-history"
        trigger={
          <IconButton label="Chat history" side="bottom" disabled={!!session.working}>
            <History size={17} />
          </IconButton>
        }
      >
        <h3>Chats in this book</h3>
        {!session.chats.length && <p>No conversations yet.</p>}
        {session.chats.length > 4 && (
          <label className="nav-search">
            <Search size={15} />
            <input
              aria-label="Find a chat"
              placeholder="Find a chat"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
            />
          </label>
        )}
        {!!session.chats.length && !matching.length && <p>No chats with this title.</p>}
        <div className="history-items">
          {matching.map((chat) => (
            <div
              key={chat.id}
              className={cx('history-entry', chat.id === session.chat?.id && 'selected')}
            >
              <button
                className="grow"
                onClick={() => {
                  setOpen(false)
                  choose(chat)
                }}
              >
                <MessageCircle size={15} />
                <div className="grow">
                  <div className="ellipsis">{chat.title}</div>
                  <time>
                    {new Date(chat.updated).toLocaleString(undefined, {
                      month: 'short',
                      day: 'numeric',
                      hour: 'numeric',
                      minute: '2-digit',
                    })}
                  </time>
                </div>
              </button>
              <IconButton
                label="Rename chat"
                className="small"
                onClick={() => {
                  setOpen(false)
                  setRenaming(chat)
                }}
              >
                <Pencil size={14} />
              </IconButton>
              <IconButton
                label="Delete chat"
                className="small delete-chat"
                onClick={() => {
                  setOpen(false)
                  setRemoving(chat)
                }}
              >
                <Trash2 size={14} />
              </IconButton>
            </div>
          ))}
        </div>
        {session.chat && session.messages.length > 0 && (
          <button className="history-export" onClick={() => void save()}>
            <Download size={15} />
            Export current chat…
          </button>
        )}
      </Pop>
      {renaming && (
        <RenameChat
          chat={renaming}
          close={() => setRenaming(undefined)}
          save={(title) => void session.renameChat(renaming, title)}
        />
      )}
      {removing && (
        <Confirm
          title="Delete this conversation?"
          description={
            '“' + removing.title + '” and all its messages will be removed from this device.'
          }
          onClose={() => setRemoving(undefined)}
          onConfirm={() => void session.removeChat(removing)}
          ok="Delete"
          danger
        />
      )}
    </>
  )
}

function Welcome({
  clips,
  send,
  canSend,
  automatic,
  spread,
  allowBookSearch,
}: {
  clips: Clip[]
  send: (input: string) => void
  canSend: boolean
  automatic: boolean
  spread: boolean
  allowBookSearch: boolean
}) {
  const hasImage = clips.some((c) => c.image)
  const focused = !!clips.length
  const subject = focused
    ? clips.length > 1
      ? 'these references'
      : hasImage
        ? 'this image'
        : clips[0]?.document
          ? 'this document'
          : 'this passage'
    : spread
      ? 'these pages'
      : 'this page'
  const suggestions = [
    {
      label: hasImage ? 'Explain ' + subject : 'Summarize ' + subject,
      icon: hasImage ? <ScanSearch /> : <List />,
      prompt:
        (hasImage ? 'Explain what I’m looking at in ' : 'Summarize ') +
        subject +
        ' in a few sentences.',
    },
    {
      label: focused ? 'Put it in context' : 'Explain the key ideas',
      icon: <TextQuote />,
      prompt: focused
        ? 'How does ' +
          (clips.length > 1 ? 'this material' : 'this') +
          ' fit into the surrounding passage?'
        : 'What are the key ideas on ' + subject + '? Explain them in plain language.',
    },
    {
      label: allowBookSearch ? 'Recap the story so far' : 'Give me a question to consider',
      icon: <BookOpen />,
      prompt: allowBookSearch
        ? 'Give me a brief recap of what I’ve read so far, up to and including the current page. Avoid spoilers.'
        : 'Give me a thoughtful question about ' + subject + ' to consider while I read.',
    },
  ]
  return (
    <section className="chat-welcome">
      <Logo blink />
      <h2>{focused ? 'Ask about your selection' : 'What are you curious about?'}</h2>
      <p>
        {focused
          ? 'Add another reference or ask a question below.'
          : 'Select a passage or an image, or ask about a page by number.'}
      </p>
      {(focused || automatic) && (
        <div className="suggestions">
          {suggestions.map(({ label, icon, prompt }) => (
            <button key={label} type="button" disabled={!canSend} onClick={() => send(prompt)}>
              {icon}
              <span className="grow">{label}</span>
              <ChevronRight size={14} />
            </button>
          ))}
        </div>
      )}
    </section>
  )
}

function Changes({
  message,
  busy,
  marks,
  readNote,
  port,
}: Pick<ChatProps, 'marks' | 'readNote' | 'port'> & { message: Message; busy: boolean }) {
  const { library, openBook, opened, replace, alert, error } = useApp()
  const current = !!message.bookEditId && opened?.editId === message.bookEditId
  const undo = async () => {
    if (!current || !message.bookEditId) return
    try {
      replace(await window.rillo.undoBookEdit(message.bookId, message.bookEditId))
      alert('Previous version restored')
    } catch (e) {
      error(e)
    }
  }
  const revision = message.revisionId && library.books.find((b) => b.id === message.revisionId)
  const notes = marks.filter((mark) => message.noteIds?.includes(mark.id))
  if (!notes.length && !revision && !current) return null
  return (
    <div className="chat-changes">
      {current && (
        <span className="book-updated">
          <Check size={14} /> Book updated
        </span>
      )}
      {current && opened?.previousFile && (
        <button type="button" disabled={busy} onClick={() => void undo()}>
          <Undo2 size={14} /> Undo edit
        </button>
      )}
      {notes.map((mark) => (
        <button type="button" key={mark.id} onClick={() => readNote(mark)}>
          <NotebookPen size={14} /> Note saved · p. {port.pageFor(mark)}
        </button>
      ))}
      {revision && (
        <button type="button" onClick={() => openBook(revision)}>
          <BookOpen size={14} /> Open revision
        </button>
      )}
    </div>
  )
}

function ResizeHandle({ width, viewport }: { width: number; viewport: number }) {
  const { configure } = useApp()
  const [drag, setDrag] = useState<number>()
  const start = useRef(0)
  const save = (next: number) =>
    configure({ chatWidth: next >= viewport ? 'full' : chatPanelWidth(next, viewport) })
  const resize = (x: number) => {
    const next = width + start.current - x
    return x <= 8 || next >= viewport - 8 ? viewport : chatPanelWidth(next, viewport)
  }
  return (
    <div
      className={cx('chat-handle', width === viewport && 'full', drag !== undefined && 'resizing')}
      role="separator"
      aria-label="Resize chat"
      tabIndex={0}
      aria-orientation="vertical"
      aria-valuenow={drag ?? width}
      aria-valuemin={minimumChatWidth}
      aria-valuemax={viewport}
      style={{ transform: drag === undefined ? undefined : 'translateX(' + (width - drag) + 'px)' }}
      onPointerDown={(e) => {
        if (e.button === 0) {
          start.current = e.clientX
          e.currentTarget.setPointerCapture(e.pointerId)
          setDrag(width)
        }
      }}
      onPointerMove={(e) => {
        if (drag !== undefined) setDrag(resize(e.clientX))
      }}
      onPointerCancel={() => setDrag(undefined)}
      onPointerUp={(e) => {
        if (drag !== undefined) {
          setDrag(undefined)
          if (e.clientX !== start.current) save(resize(e.clientX))
        }
      }}
      onDoubleClick={() => save(370)}
      onKeyDown={(e) => {
        if (e.key === 'Home') save(minimumChatWidth)
        else if (e.key === 'End') save(viewport)
        else if (e.key === 'ArrowRight' || e.key === 'ArrowLeft')
          save(width + (e.key === 'ArrowLeft' ? 20 : -20))
        else return
        e.preventDefault()
        e.stopPropagation()
      }}
    />
  )
}

export default function ChatPane(props: ChatProps) {
  const { book, open, close, reading, port, go, zoom, clips, setClips, width, viewport, overlay } =
    props
  const {
    library: { settings },
    showSettings,
    alert,
  } = useApp()
  const [pendingReference, setPendingReference] = useState<AbortController>()
  useLayoutEffect(() => () => pendingReference?.abort(), [pendingReference])
  function resetDraft() {
    pendingReference?.abort()
    setPendingReference(undefined)
    setClips([])
  }
  const session = useChat(book.id, reading, port, resetDraft, props.saveNote, props.marks)
  const { chat, messages, working, switching, loadFailed, connected, problem, ask } = session
  const { value, setValue, sharePage, setSharePage } = session.draft
  const [unpinned, setUnpinned] = useState(false)
  const input = useRef<HTMLTextAreaElement>(null)
  const picker = useRef<HTMLInputElement>(null)
  const fileTask = useRef<AbortController | undefined>(undefined)
  const [dragging, setDragging] = useState(false)
  useEffect(() => {
    if (!dragging) return
    const reset = () => setDragging(false)
    window.addEventListener('drop', reset)
    window.addEventListener('dragend', reset)
    return () => {
      window.removeEventListener('drop', reset)
      window.removeEventListener('dragend', reset)
    }
  }, [dragging])
  const log = useRef<HTMLDivElement>(null)
  const pin = useRef(true)
  const goRef = useCurrent(go)
  const zoomRef = useCurrent(zoom)
  const jump = useCallback((target: Location) => goRef.current(target), [goRef])
  const enlarge = useCallback((clip: Clip) => zoomRef.current(clip), [zoomRef])
  const currentClips = useCurrent(clips)
  async function addFiles(files: File[]) {
    if (pendingReference || switching) {
      alert('Wait for the current attachment or chat to open.')
      return
    }
    const task = new AbortController()
    fileTask.current = task
    setPendingReference(task)
    try {
      const added = await attachFiles(files, currentClips.current, task.signal)
      if (task.signal.aborted) return
      if (currentClips.current.length + added.length > maxClips)
        throw new Error('You can attach up to eight references.')
      setClips((old) => [...old, ...added])
      input.current?.focus({ preventScroll: true })
    } catch (e) {
      if (!task.signal.aborted)
        alert({
          message: e instanceof Error ? e.message : 'Couldn’t attach these files.',
          error: true,
        })
    } finally {
      if (!task.signal.aborted) setPendingReference(undefined)
      if (fileTask.current === task) fileTask.current = undefined
    }
  }
  const reuse = useCallback(
    (clip: Clip) => {
      if (currentClips.current.length >= maxClips) {
        alert('You can attach up to eight references.')
        return
      }
      if (
        !currentClips.current.some(
          (c) =>
            c.kind === clip.kind &&
            c.reply?.id === clip.reply?.id &&
            c.reply?.start === clip.reply?.start &&
            c.document?.hash === clip.document?.hash &&
            c.label === clip.label &&
            c.text === clip.text &&
            c.image === clip.image &&
            c.offset === clip.offset &&
            c.page === clip.page,
        )
      )
        setClips((prev) => [...prev, clip])
      input.current?.focus()
    },
    [alert, setClips, currentClips],
  )
  const deferred = useDeferredValue(working?.answer)
  const revealed = useRef({ id: '', count: 0 })
  const streaming = !!working
  useLayoutEffect(() => {
    const id = session.liveReply
    if (!id || !log.current) return
    if (revealed.current.id !== id) revealed.current = { id, count: 0 }
    if (!streaming && messages.at(-1)?.id !== id) return
    const body = log.current.querySelector(
      streaming
        ? '.stream-answer .chat-markdown'
        : '.chat-messages > .chat-answer:last-child .chat-markdown',
    )
    if (!body) return
    // Several blocks can arrive in one CLI event. Fade in just the new
    // blocks without replaying the previous ones on completion or reflow.
    const blocks = body.querySelectorAll(':scope > :not(ul, ol), :scope > :is(ul, ol) > li')
    const first = revealed.current.count
    revealed.current.count = blocks.length
    if (!open || matchMedia('(prefers-reduced-motion: reduce)').matches) return
    for (let i = first; i < blocks.length; i++) {
      blocks[i].animate(
        [
          { opacity: 0, transform: 'translateY(3px)' },
          { opacity: 1, transform: 'translateY(0)' },
        ],
        {
          duration: 180,
          delay: Math.min(420, (i - first) * 75),
          easing: 'ease-out',
          fill: 'backwards',
        },
      )
    }
  }, [messages, deferred, streaming, session.liveReply, open])
  const lastQuestion = messages.findLast((m) => m.role === 'user')
  const bottom = () => {
    pin.current = true
    setUnpinned(false)
    if (log.current) log.current.scrollTop = log.current.scrollHeight
  }
  useLayoutEffect(bottom, [chat?.id])
  useLayoutEffect(() => {
    if (open && pin.current) bottom()
  }, [messages, deferred, working?.status, open, problem, width, settings.chatFontSize])
  // An interactive figure can change height after the answer has arrived.
  // Follow it only while the reader is already at the bottom of the chat.
  useLayoutEffect(() => {
    const body = log.current?.querySelector('.chat-messages')
    if (!open || !body) return
    const observer = new ResizeObserver(() => {
      if (pin.current) bottom()
    })
    observer.observe(body)
    return () => observer.disconnect()
  }, [open])
  function choose(next?: Chat) {
    if (working || switching) return
    if (!next || chat?.id !== next.id) {
      resetDraft()
      void session.changeChat(next)
    }
    input.current?.focus()
  }
  // When opened from the book, restore the previous draft before switching
  // so an unsent first question remains available in chat history.
  useLayoutEffect(() => {
    if (!props.newChatRequested || (switching && !loadFailed)) return
    props.onNewChatHandled()
    if (open && !loadFailed) choose()
  }, [props.newChatRequested, switching, loadFailed, open])
  const submit = (text: string) => {
    if (pendingReference) return
    const draft = value
    void ask(text, clips, sharePage, () => {
      setValue((v) => (draft === v ? '' : v))
      setClips((old) => old.filter((c) => c.pinned || !clips.includes(c)))
      bottom()
      input.current?.focus()
    })
  }
  const retry = () => {
    if (!lastQuestion) return
    void ask(lastQuestion.text, lastQuestion.clips ?? [], false, bottom, lastQuestion)
  }
  // Keep the live answer in the same keyed list as the saved answers. A
  // slider the reader has already moved must survive the final text event.
  const timeline = working ? [...messages, working] : messages

  return (
    <aside
      aria-label="Codex reading companion"
      className="chat-pane"
      hidden={!open}
      style={{ width, '--chat-font-size': settings.chatFontSize + 'px' } as CSSProperties}
      onPaste={(e) => {
        if (!e.clipboardData.files.length) return
        e.preventDefault()
        void addFiles(Array.from(e.clipboardData.files))
      }}
      onDragOver={(e) => {
        if (!e.dataTransfer.types.includes('Files')) return
        e.preventDefault()
        e.dataTransfer.dropEffect = 'copy'
        setDragging(true)
      }}
      onDragLeave={(e) => {
        if (!(e.relatedTarget instanceof Node) || !e.currentTarget.contains(e.relatedTarget))
          setDragging(false)
      }}
      onDrop={(e) => {
        setDragging(false)
        if (!e.dataTransfer.types.includes('Files')) return
        e.preventDefault()
        void addFiles(Array.from(e.dataTransfer.files))
      }}
    >
      <input
        hidden
        ref={picker}
        type="file"
        multiple
        accept={fileTypes}
        aria-label="Attach chat files"
        onChange={(event) => {
          const files = Array.from(event.currentTarget.files ?? [])
          event.currentTarget.value = ''
          if (files.length) void addFiles(files)
        }}
      />
      {dragging && (
        <div className="chat-file-drop" role="status">
          <Paperclip size={24} />
          <strong>Attach to this chat</strong>
          <span>Images, PDFs, Word documents and text</span>
        </div>
      )}
      <ResizeHandle width={width} viewport={viewport} />
      <div
        className="chat-top drag-region"
        style={{ '--chat-left': viewport - width + 'px' } as CSSProperties}
      >
        <Sparkles className="accent" size={17} />
        <h2>Codex</h2>
        <span className="grow" />
        <IconButton
          label="New chat"
          shortcut={newChatShortcut.label}
          aria-keyshortcuts={newChatShortcut.keys}
          side="bottom"
          disabled={!!working || switching}
          onClick={() => choose()}
        >
          <MessageSquarePlus size={17} />
        </IconButton>
        <HistoryButton session={session} choose={choose} book={book} />
        {overlay && (
          <IconButton label="Settings" side="bottom" shortcut="⌘," onClick={showSettings}>
            <Settings size={17} />
          </IconButton>
        )}
        <IconButton label="Close chat" side="bottom" shortcut="⌘J" onClick={close}>
          <X size={18} />
        </IconButton>
      </div>
      <div
        className="chat-log grow"
        ref={log}
        onScroll={(e) => {
          const el = e.currentTarget
          const space = el.scrollHeight - el.scrollTop - el.clientHeight
          pin.current = space < 55
          setUnpinned(space > 150)
        }}
      >
        <div className="chat-messages" role="log" aria-label="Conversation" aria-live="polite">
          {loadFailed ? (
            <div className="chat-problem">
              <span>Couldn’t open this chat.</span>
              <button type="button" className="text-btn" onClick={session.retryLoad}>
                <RefreshCcw size={14} />
                Try again
              </button>
            </div>
          ) : switching ? (
            <div className="chat-spinner">
              <Busy />
            </div>
          ) : !messages.length && !working ? (
            <Welcome
              clips={clips}
              canSend={connected && !pendingReference}
              send={submit}
              automatic={sharePage}
              spread={reading.spread > 1}
              allowBookSearch={settings.allowBookSearch}
            />
          ) : (
            timeline.map((m, i) => {
              if ('status' in m)
                return (
                  <Answer
                    key={session.liveReply}
                    go={jump}
                    message={{ id: session.liveReply, text: deferred ?? '', visuals: m.visuals }}
                    progress={m.status}
                  />
                )
              if (m.role === 'user')
                return <UserMessage key={m.id} message={m} go={jump} zoom={enlarge} reuse={reuse} />
              const saved = props.marks.some((mark) => mark.answerId === m.id)
              return (
                <Answer
                  key={m.id}
                  go={jump}
                  message={m}
                  changes={
                    m.noteIds?.length || m.revisionId || m.bookEditId ? (
                      <Changes
                        busy={!!working}
                        message={m}
                        marks={props.marks}
                        readNote={props.readNote}
                        port={port}
                      />
                    ) : undefined
                  }
                  footer={
                    <IconButton
                      className="small"
                      label={saved ? 'Edit saved answer' : 'Save answer to Notes'}
                      onClick={() =>
                        props.saveAnswer(
                          m,
                          messages.slice(0, i).findLast((prev) => prev.role === 'user'),
                        )
                      }
                    >
                      {saved ? (
                        <BookmarkCheck className="accent" size={15} />
                      ) : (
                        <BookmarkPlus size={15} />
                      )}
                    </IconButton>
                  }
                />
              )
            })
          )}
          {!switching && problem && (
            <div className="chat-problem">
              <span>{problem}</span>
              {lastQuestion && (
                <button type="button" className="text-btn" onClick={retry} disabled={!connected}>
                  <RefreshCcw size={14} />
                  Try again
                </button>
              )}
              {problem !== 'Reply stopped.' && (
                <button className="text-btn" type="button" onClick={() => void session.connect()}>
                  Reconnect
                </button>
              )}
            </div>
          )}
        </div>
        {unpinned && messages.length > 0 && (
          <IconButton className="to-bottom" label="Scroll to latest reply" onClick={bottom}>
            <ArrowDown size={16} />
          </IconButton>
        )}
      </div>
      {open && !switching && <ReplyQuote key={chat?.id} log={log} attach={reuse} />}
      <Composer
        {...props}
        input={input}
        value={value}
        setValue={setValue}
        sharePage={sharePage}
        setSharePage={setSharePage}
        session={session}
        chooseFiles={() => picker.current?.click()}
        addingFiles={!!pendingReference && pendingReference === fileTask.current}
        pendingReference={pendingReference}
        setPendingReference={setPendingReference}
        submit={submit}
      />
    </aside>
  )
}
