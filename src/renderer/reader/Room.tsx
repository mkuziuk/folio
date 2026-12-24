import { lazy, Suspense, useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react'
import type { ComponentProps, CSSProperties } from 'react'
import {
  ArrowLeft,
  Bookmark,
  Check,
  ChevronLeft,
  ChevronRight,
  PanelLeft,
  Scan,
  ScanText,
  Search,
  Settings,
  Sparkles,
  Undo2,
} from 'lucide-react'
import type {
  Book,
  Box,
  Citation,
  Clip,
  DocumentView,
  Mark,
  Message,
  ReaderSettings,
} from '../../shared/model'
import { clamp, defaultReader, isBookClip } from '../../shared/model'
import { quarterTurn } from '../../shared/geometry'
import type { BookSource } from '../books/types'
import { isNewChatShortcut } from '../platform'
import { useApp } from '../state'
import { UpdateButton } from '../components/UpdateCenter'
import {
  Busy,
  cx,
  DarkPaperContext,
  IconButton,
  isTyping,
  overlayOpen,
  Tip,
  useCurrent,
  useMenu,
} from '../components/UI'
import { FlowView } from './FlowView'
import { FixedView } from './FixedView'
import { papers } from './Paper'
import { Appearance, ZoomControls } from './Appearance'
import { PageNav } from './PageNav'
import { FindBar, useFind } from './Find'
import { BookPanel, type Panel } from './BookPanel'
import type { Hit, ReturnLocation, SelectionInfo, ViewPort, ViewProps } from './viewer'
import {
  chapterAt,
  chatPanelWidth,
  emptySelection,
  horizontalPosition,
  pageSwipe,
  scrollEdges,
  scrollMotion,
} from './viewer'
import { AreaPicker, SelectionMenu, useMarks } from './Annotations'
import { NoteEditor, type NoteMode } from './NoteEditor'
import { useTablet, type WriteOnTablet } from './Tablet'
import { tabletNote } from './tabletSession'
import { Lightbox, type ImageView } from './Lightbox'
import { useReading } from './useReading'
import { useRecognition } from './useRecognition'

const ChatPane = lazy(() => import('../chat/ChatPane'))

function ReadingPane({ dark, ...props }: ComponentProps<'div'> & { dark?: boolean }) {
  return (
    <DarkPaperContext.Provider value={!!dark}>
      <div className={cx('reading-pane', dark && 'dark-paper')} {...props} />
    </DarkPaperContext.Provider>
  )
}

function canPan(element: HTMLElement, horizontal: boolean, direction: number) {
  if (horizontal) return element.scrollWidth > element.clientWidth + 1
  if (!element.hasAttribute('data-pan-y')) return false
  const edges = scrollEdges(element)
  return direction < 0 ? edges.canPrev : edges.canNext
}

export function ReadingRoom({ book, source }: { book: Book; source: BookSource }) {
  const {
    closeBook,
    error,
    alert,
    library: { settings: global },
    opened,
    configure,
    showSettings,
    update,
  } = useApp()
  const personal = opened?.id === book.id ? opened.reader : book.reader
  const settings = personal ? { ...defaultReader, ...personal } : global.reader
  const fixed = source.kind === 'fixed'
  const port = useRef<ViewPort | null>(null)
  const { reading, report } = useReading(book, port)
  const position = reading?.position
  const paginating = !fixed && !reading
  const pane = useRef<HTMLDivElement>(null)
  const annotations = useMarks(book)
  const blank = position && {
    page: position.page,
    pdf: !!reading.pageLabels,
    create: (): Mark => ({
      id: crypto.randomUUID(),
      bookId: book.id,
      type: 'note',
      color: global.highlightColor,
      quote: '',
      note: '',
      page: position.page,
      offset: position.offset,
      chapter: position.chapter,
      created: Date.now(),
    }),
  }
  const tablet = useTablet({
    marks: annotations.marks,
    reflect: annotations.reflect,
    put: annotations.put,
    readText: (mark) => setEditor({ mark, mode: 'read' }),
    blank,
    pageFor: (mark) => port.current?.pageFor(mark) ?? mark.page,
  })
  // Search temporarily covers the book's navigation. Keep the last reading
  // tab and its visibility independently of a search query.
  const [searching, setSearching] = useState(false)
  const navigationButton = useRef<HTMLButtonElement>(null)
  const searchButton = useRef<HTMLButtonElement>(null)
  const navigation = (opened?.id === book.id ? opened : book).navigation
  const lastTab = navigation?.tab ?? 'contents'
  const panel: Panel | undefined = searching ? 'search' : navigation?.open ? lastTab : undefined
  const setPanel = (next?: Panel) => {
    if (!next && document.activeElement?.closest('.book-panel')) {
      const trigger = searching ? searchButton : navigationButton
      trigger.current?.focus({ preventScroll: true })
    }
    setSearching(next === 'search')
    if (next === 'search') return
    const tab = next ?? lastTab
    if (tab === lastTab && !!next === !!navigation?.open) return
    void update({ type: 'edit', ids: [book.id], changes: { navigation: { tab, open: !!next } } })
  }
  const [selection, setSelection] = useState<SelectionInfo>()
  const [editor, setEditor] = useState<{ mark: Mark; mode: NoteMode }>()
  const [lightbox, setLightbox] = useState<ImageView>()
  const [picking, setPicking] = useState(false)
  const [view, setView] = useState<DocumentView>(book.document ?? { zoom: 1, rotations: {} })
  const { zoom, rotations } = view
  const trimMargins = fixed && source.flavor === 'pdf' ? view.trimMargins === true : undefined
  const horizontalLock =
    typeof view.horizontalLock === 'number' && Number.isFinite(view.horizontalLock)
      ? clamp(view.horizontalLock, 0, 1)
      : undefined
  const saveView = (next: DocumentView) => {
    closeSelection()
    setView(next)
    void update({ type: 'edit', ids: [book.id], changes: { document: next } })
  }
  const setZoom = (zoom: DocumentView['zoom']) => saveView({ ...view, zoom })
  const toggleLock = () => {
    const host = pane.current?.querySelector<HTMLElement>('.fixed-host')
    if (!host) return
    saveView({
      ...view,
      horizontalLock: horizontalLock === undefined ? horizontalPosition(host) : undefined,
    })
  }
  const rotate = (degrees: number) => {
    if (!position) return
    const updated = { ...rotations }
    const rotation = quarterTurn((updated[position.page] ?? 0) + degrees)
    if (rotation) updated[position.page] = rotation
    else delete updated[position.page]
    saveView({ ...view, rotations: updated })
  }
  const { recognize, recognizing, scan } = useRecognition(port, position?.page)
  const find = useFind(port.current, panel === 'search', position?.pages ?? 0, scan.version)
  const [appearance, setAppearance] = useState(false)
  const [pager, setPager] = useState(false)
  const [chat, showChat] = useState(!!book.chatOpen)
  const [chatAwake, setChatAwake] = useState(!!book.chatOpen)
  const [windowWidth, setWindowWidth] = useState(innerWidth)
  useEffect(() => {
    const resize = () => setWindowWidth(innerWidth)
    window.addEventListener('resize', resize)
    return () => window.removeEventListener('resize', resize)
  }, [])
  const chatWidth = chatPanelWidth(global.chatWidth, windowWidth)
  // Keep the book at a usable layout width behind a wide chat. A zero-width
  // page would invalidate pagination and the current page shared with Codex.
  const chatOverlay = chat && windowWidth - chatWidth < 380
  const setChat = (open: boolean) => {
    if (open === chat) return
    showChat(open)
    void update({ type: 'edit', ids: [book.id], changes: { chatOpen: open } })
  }
  const [attachments, setAttachments] = useState<Clip[]>([])
  const [focusRequest, setFocusRequest] = useState(0)
  const [newChatRequested, setNewChatRequested] = useState(false)
  const [hideUI, setHideUI] = useState(false)
  const [back, setBack] = useState<ReturnLocation[]>([])
  const [finished, setFinished] = useState(book.finished)
  const paper = papers[settings.theme]
  const hidden = hideUI && !panel && !chat && !picking && !selection && !appearance && !pager
  const setPersonal = (reader: ReaderSettings | null) =>
    void update({ type: 'edit', ids: [book.id], changes: { reader } })
  const setSettings = (changes: Partial<ReaderSettings>) => {
    const reader = { ...settings, ...changes }
    if (personal) setPersonal(reader)
    else configure({ reader })
  }
  const closeSelection = useCallback(() => {
    setSelection(undefined)
    emptySelection()
  }, [])
  const activeBookmark =
    position &&
    annotations.marks.find(
      (mark) => mark.type === 'bookmark' && port.current?.pageFor(mark) === position.page,
    )
  const bookmark = () => {
    if (position) annotations.toggleBookmark(position, activeBookmark)
  }
  const finish = () => {
    setFinished(true)
    void update({ type: 'edit', ids: [book.id], changes: { finished: true } })
    alert('Marked as finished')
  }
  const go = (location: Citation, hit?: Hit, q?: string) => {
    if (chatOverlay) setChat(false)
    closeSelection()
    setPicking(false)
    setPanel(undefined)
    setHideUI(false)
    if (!hit && find.index !== undefined) find.close()
    if (
      position &&
      (!hit || find.index === undefined) &&
      port.current?.pageFor(location) !== position.page
    ) {
      const origin = port.current?.returnLocation?.() ?? position
      setBack((prev) => [...prev.slice(-9), origin])
    }
    port.current?.go(location, hit?.span ?? location.span, q ?? location.query)
  }
  const pick = (index: number) => {
    const hit = find.hits[index]
    if (!hit) return
    find.select(index)
    go(hit, hit, find.query)
  }
  const step = (delta: number) => {
    const count = find.hits.length
    if (count) pick(((find.index ?? 0) + delta + count) % count)
  }
  const undo = () => {
    const target = back.at(-1)
    if (!target) return
    find.close()
    setBack((prev) => prev.slice(0, -1))
    closeSelection()
    port.current?.go(target)
  }
  const turn = (d: number, byPage = false) => {
    if (!picking) {
      if (panel) setPanel(undefined)
      if (find.index !== undefined) find.close()
      closeSelection()
      port.current?.turn(d, byPage)
    }
  }
  const showPanel = (which: Panel) => {
    if (chatOverlay) setChat(false)
    closeSelection()
    setPicking(false)
    setHideUI(false)
    setAppearance(false)
    setPager(false)
    setPanel(panel === which ? undefined : which)
  }
  const togglePick = () => {
    if (chatOverlay) setChat(false)
    closeSelection()
    setPanel(undefined)
    setHideUI(false)
    setPicking((on) => !on)
  }
  const openChat = () => {
    closeSelection()
    setPanel(undefined)
    setPicking(false)
    setChatAwake(true)
    setChat(true)
    setHideUI(false)
  }
  const ask = (clip?: Clip) => {
    if ((clip || selection) && attachments.length >= 8) {
      alert({ message: 'You can attach up to eight references at once.', error: true })
      return
    }
    const selected = clip ?? selection?.clip
    openChat()
    if (selected) {
      const same = (it: Clip) =>
        it.kind === selected.kind &&
        it.page === selected.page &&
        it.text === selected.text &&
        it.image === selected.image &&
        it.offset === selected.offset
      setAttachments((old) => (old.some(same) ? old : [...old, selected].slice(0, 8)))
      // A narrower reading column can move a selection to a different
      // page. Re-anchor after the sidebar has changed the layout.
      if (selected.offset !== undefined && !chat) port.current?.keep?.(selected)
    }
    setFocusRequest((n) => n + 1)
  }
  const toggleChat = () => {
    if (chat && !selection) setChat(false)
    else ask()
  }
  const edit = (mark: Mark, mode: NoteMode = 'edit') => {
    closeSelection()
    if (
      tablet.mark &&
      (mark.canvas || (mode === 'canvas' && tablet.mark === mark.id)) &&
      !(mode === 'edit' && mark.note)
    )
      return tablet.open(mark)
    setEditor({ mark, mode })
  }
  const writeOnTablet: WriteOnTablet | undefined = global.tabletWriting
    ? async (target, mirror) => {
        if (!(await tablet.write(target, mirror))) return false
        if (!mirror) setPanel(undefined)
        setHideUI(false)
        return true
      }
    : undefined
  const addNote = (mode?: NoteMode) => {
    if (!blank) return
    if (selection) {
      edit(selection.mark ?? annotations.create(selection.clip), mode)
      return
    }
    if (tablet.create && mode === 'canvas') return tablet.create()
    edit(blank.create(), mode)
  }
  const saveAnswer = (answer: Message, question?: Message) => {
    const existing = annotations.marks.find((mark) => mark.answerId === answer.id)
    if (existing) {
      edit(existing)
      return
    }
    if (!reading || !port.current) return
    const location = answer.citations?.[0] ?? question?.clips?.find(isBookClip) ?? reading.position
    const page = port.current.pageFor(location)
    edit({
      id: crypto.randomUUID(),
      bookId: book.id,
      type: 'note',
      color: global.highlightColor,
      quote: '',
      note: answer.text,
      question: question?.text,
      answerId: answer.id,
      citations: answer.citations,
      page,
      offset: location.offset,
      chapter: chapterAt(reading.chapters, { page, offset: location.offset }),
      created: Date.now(),
    })
  }
  const showImage = (clip: Clip, illustration?: HTMLImageElement, initial?: Box) => {
    setLightbox({ clip, illustration, initial })
    closeSelection()
  }
  const size = (delta: number) => {
    if (fixed)
      setZoom(delta === 0 ? 1 : clamp((zoom === 'width' ? 1 : zoom) + delta * 0.25, 0.5, 4))
    else setSettings({ fontSize: delta === 0 ? 21 : clamp(settings.fontSize + delta, 13, 44) })
  }
  useMenu((cmd) => {
    if (overlayOpen() || editor || lightbox) return
    switch (cmd) {
      case 'contents':
        showPanel(lastTab)
        break
      case 'find':
        if (panel !== 'search') showPanel('search')
        else document.querySelector<HTMLInputElement>('.nav-search input')?.select()
        break
      case 'chat':
        toggleChat()
        break
      case 'notes':
        showPanel('notes')
        break
      case 'newNote':
        addNote()
        break
      case 'capture':
        togglePick()
        break
      case 'bookmark':
        bookmark()
        break
      case 'bigger':
        if (selection?.illustration) showImage(selection.clip, selection.illustration)
        else size(1)
        break
      case 'smaller':
        size(-1)
        break
      case 'resetZoom':
        size(0)
        break
      case 'next':
        turn(1)
        break
      case 'previous':
        turn(-1)
        break
      case 'readerSettings':
        if (chatOverlay) setChat(false)
        setPanel(undefined)
        setAppearance(true)
        setHideUI(false)
        break
    }
  })
  const key = useCurrent((e: KeyboardEvent) => {
    if (e.defaultPrevented || overlayOpen() || editor || lightbox) return
    if (isNewChatShortcut(e)) {
      // Keep native text navigation in search fields and other editors.
      if (isTyping(e.target) && !(e.target instanceof Element && e.target.closest('.composer')))
        return
      e.preventDefault()
      if (!e.repeat) {
        openChat()
        setNewChatRequested(true)
      }
      return
    }
    if (e.key === 'Escape') {
      if (chatOverlay) setChat(false)
      else if (picking) setPicking(false)
      else if (selection) closeSelection()
      else if (panel) setPanel(undefined)
      else if (find.index !== undefined) find.close()
      else if (hidden) setHideUI(false)
      else if (chat) setChat(false)
      else closeBook()
      e.preventDefault()
      return
    }
    if (
      e.key === 'Enter' &&
      find.index !== undefined &&
      !panel &&
      !e.metaKey &&
      !isTyping(e.target) &&
      !(e.target instanceof Element && e.target.closest('button,.chat-pane'))
    ) {
      step(e.shiftKey ? -1 : 1)
      e.preventDefault()
      return
    }
    if (
      isTyping(e.target) ||
      e.shiftKey ||
      e.altKey ||
      picking ||
      (e.target instanceof Element && e.target.closest('.chat-pane,.book-panel,.selection-menu'))
    )
      return
    if (e.metaKey || e.ctrlKey) {
      if (e.key.toLowerCase() === 'g') {
        if (chatOverlay) setChat(false)
        setPanel(undefined)
        setPager(true)
        e.preventDefault()
      }
      if (e.key === 'ArrowRight' || e.key === 'ArrowLeft') {
        turn(e.key === 'ArrowRight' ? 1 : -1)
        e.preventDefault()
      }
      return
    }
    const pan = e.target instanceof Element && e.target.closest<HTMLElement>('[data-pan]')
    if (pan && e.key.startsWith('Arrow')) {
      const horizontal = e.key === 'ArrowRight' || e.key === 'ArrowLeft'
      const distance = (e.key === 'ArrowRight' || e.key === 'ArrowDown' ? 1 : -1) * 85
      if (canPan(pan, horizontal, distance)) {
        pan.scrollBy(horizontal ? { left: distance } : { top: distance })
        e.preventDefault()
        return
      }
    }
    if (
      e.key === ' ' &&
      e.target instanceof HTMLButtonElement &&
      e.target.matches(':focus-visible')
    )
      return
    // In a magnified PDF, Page Down should finish the sheet before turning.
    if (fixed && settings.mode !== 'scroll' && ['PageDown', 'PageUp', ' '].includes(e.key)) {
      const host = pane.current?.querySelector<HTMLElement>('.fixed-host')
      const d = e.key === 'PageUp' ? -1 : 1
      if (host && (d === 1 ? scrollEdges(host).canNext : scrollEdges(host).canPrev)) {
        host.scrollBy({
          top: d * Math.round(host.clientHeight * 0.9),
          behavior: scrollMotion(settings),
        })
        e.preventDefault()
        return
      }
    }
    switch (e.key) {
      case 'ArrowRight':
      case 'PageDown':
      case ' ':
        turn(1)
        break
      case 'ArrowLeft':
      case 'PageUp':
        turn(-1)
        break
      case 'ArrowUp':
      case 'ArrowDown': {
        const el = pane.current?.querySelector<HTMLElement>('.fixed-host,.flow-clip')
        const d = e.key === 'ArrowDown' ? 1 : -1
        if (el && el.scrollHeight > el.clientHeight + 1) el.scrollBy({ top: d * 80 })
        else turn(d)
        break
      }
      case 'Home':
        go({ page: 1 })
        break
      case 'End':
        go({ page: position?.pages ?? Number.MAX_SAFE_INTEGER })
        break
      case 'Backspace':
        if (back.length) undo()
        else closeBook()
        break
      case 'b':
        bookmark()
        break
      case 'f':
        setHideUI((on) => !on)
        break
      case '/':
        showPanel('search')
        break
      default:
        return
    }
    e.preventDefault()
  })
  useEffect(() => {
    const handler = (e: KeyboardEvent) => key.current(e)
    window.addEventListener('keydown', handler)
    return () => window.removeEventListener('keydown', handler)
  }, [key])

  const scroll = useCurrent({
    turn,
    settings,
    horizontalLock,
    size,
    selection,
    closeSelection,
    picking,
  })
  useEffect(() => {
    const root = pane.current!
    const sideways = pageSwipe()
    const vertical = pageSwipe()
    let lastZoom = -Infinity
    const wheel = (e: WheelEvent) => {
      if (
        !(e.target instanceof Element) ||
        !e.target.closest('.reader-stage') ||
        scroll.current.picking
      )
        return
      const { turn, settings, horizontalLock, size, selection, closeSelection } = scroll.current
      if (selection) closeSelection()
      if (e.ctrlKey || e.metaKey) {
        e.preventDefault()
        if (Math.abs(e.deltaY) > 1 && performance.now() - lastZoom > 120) {
          size(e.deltaY < 0 ? 1 : -1)
          lastZoom = performance.now()
        }
        return
      }
      const doc = root.querySelector<HTMLElement>('.fixed-host')
      const horizontal = e.shiftKey || Math.abs(e.deltaX) > Math.abs(e.deltaY)
      if (settings.mode === 'scroll' && !(doc && horizontal)) return
      const pan = e.target.closest<HTMLElement>('[data-pan]')
      if (pan && canPan(pan, horizontal, e.deltaY)) return
      if (doc && !horizontal && doc.scrollHeight > doc.clientHeight + 1) return
      const delta = horizontal ? e.deltaX || e.deltaY : e.deltaY
      if (!delta) return
      const room =
        !!doc &&
        horizontal &&
        horizontalLock === undefined &&
        (delta > 0 ? doc.scrollLeft + doc.clientWidth < doc.scrollWidth - 1 : doc.scrollLeft > 1)
      const unit = e.deltaMode === 1 ? 24 : e.deltaMode === 2 ? root.clientWidth : 1
      const swipe = horizontal ? sideways : vertical
      const action = swipe(delta * unit, performance.now(), room)
      if (action === 'pan') return
      e.preventDefault()
      if (action) turn(action, horizontal)
    }
    // Direct touchscreens do not emit trackpad wheel events. Decide from
    // the starting edge so a pan ending at the margin never changes pages.
    let finger: { point: Touch; left: number; right: number } | undefined
    const touchStart = (event: TouchEvent) => {
      finger = undefined
      if (event.touches.length !== 1 || !(event.target instanceof Element)) return
      const host = event.target.closest<HTMLElement>('.fixed-host')
      if (!host || scroll.current.picking || scroll.current.selection) return
      finger = {
        point: event.touches[0],
        left: host.scrollLeft,
        right: host.scrollWidth - host.clientWidth - host.scrollLeft,
      }
    }
    const cancelTouch = () => {
      finger = undefined
    }
    const touchEnd = (event: TouchEvent) => {
      const start = finger
      finger = undefined
      const end = event.changedTouches[0]
      if (!start || !end || end.identifier !== start.point.identifier || event.touches.length)
        return
      const dx = start.point.clientX - end.clientX
      const dy = start.point.clientY - end.clientY
      if (Math.abs(dx) <= Math.max(48, Math.abs(dy) * 1.5) || !window.getSelection()?.isCollapsed)
        return
      if (horizontalLock === undefined && (dx > 0 ? start.right : start.left) > 1) return
      scroll.current.turn(Math.sign(dx), true)
    }
    const controller = new AbortController()
    const { signal } = controller
    root.addEventListener('wheel', wheel, { passive: false, signal })
    root.addEventListener('touchstart', touchStart, { passive: true, signal })
    root.addEventListener('touchcancel', cancelTouch, { passive: true, signal })
    root.addEventListener('touchend', touchEnd, { passive: true, signal })
    return () => controller.abort()
  }, [scroll, horizontalLock, settings.mode])
  useEffect(() => {
    if (!settings.autoHide) {
      setHideUI(false)
      return
    }
    let id: number
    const reset = () => {
      setHideUI(false)
      clearTimeout(id)
      id = window.setTimeout(() => setHideUI(true), 3000)
    }
    reset()
    window.addEventListener('pointermove', reset)
    return () => {
      clearTimeout(id)
      window.removeEventListener('pointermove', reset)
    }
  }, [settings.autoHide])
  useLayoutEffect(() => {
    const old = document.documentElement.dataset.paper
    document.documentElement.dataset.paper = settings.theme
    return () => {
      if (old) document.documentElement.dataset.paper = old
      else delete document.documentElement.dataset.paper
    }
  }, [settings.theme])

  const props: ViewProps = {
    // When the source changes, use the live position, including any scroll
    // events that have not yet been flushed to the library.
    book: position ? { ...book, position } : book,
    settings,
    marks: annotations.marks,
    port,
    report,
    select: setSelection,
    follow: go,
    focus: () => setHideUI((on) => !on),
    error,
  }
  const finalPage = reading && reading.position.page + reading.spread > reading.position.pages
  // Standard Ebooks prefixes titles with a separate ordinal, e.g. “I: Loomings”.
  const chapter = settings.showChapterTitle ? position?.chapter.trim() : undefined
  const loadingChat = chat && (
    <div className="chat-loading" style={{ width: chatWidth }}>
      <Busy />
    </div>
  )
  return (
    <main
      className={cx(
        'reader',
        hidden && 'focus-mode',
        fixed && 'fixed-reader',
        settings.mode === 'scroll' && 'scroll-reader',
        chat && 'chat-open',
        chatOverlay && 'chat-overlay',
      )}
      style={
        { '--paper': paper.bg, '--ink': paper.ink, '--ink-accent': paper.accent } as CSSProperties
      }
      data-paper-dark={!!paper.dark}
    >
      <ReadingPane
        dark={paper.dark}
        inert={chatOverlay}
        aria-hidden={chatOverlay || undefined}
        ref={pane}
        onFocusCapture={(event) => {
          // Reveal the book if Tab reaches it. Toggling inert on the whole
          // book would force Chromium to restyle every chapter on each open.
          if (panel && event.target.closest('.reader-stage,.reader-bottom')) setPanel(undefined)
        }}
        onPointerMove={(e) => {
          if (hidden && (e.clientY < 44 || innerHeight - e.clientY < 36)) setHideUI(false)
        }}
      >
        <header className="reader-bar drag-region">
          <div className="reader-left">
            <Tip label="Back to library" side="bottom" shortcut="⌘L">
              <button
                type="button"
                className="go-library"
                aria-label="Back to library"
                onClick={closeBook}
              >
                <ArrowLeft size={18} />
                <span>Library</span>
              </button>
            </Tip>
            <div className="reader-line" />
            <IconButton
              ref={navigationButton}
              label="Table of contents"
              shortcut="⇧⌘T"
              side="bottom"
              aria-expanded={!!panel && panel !== 'search'}
              active={!!panel && panel !== 'search'}
              onClick={() => showPanel(lastTab)}
            >
              <PanelLeft size={18} />
            </IconButton>
            <IconButton
              ref={searchButton}
              label="Search book"
              side="bottom"
              shortcut="⌘F"
              aria-expanded={panel === 'search'}
              active={panel === 'search'}
              onClick={() => showPanel('search')}
            >
              <Search size={18} />
            </IconButton>
          </div>
          {tablet.control}
          {!tablet.mark && find.index === undefined && (
            <div className="reader-title ellipsis" title={book.title}>
              {book.title}
            </div>
          )}
          <div className="reader-right">
            <IconButton
              label="Select area"
              shortcut="⇧⌘X"
              side="bottom"
              active={picking}
              onClick={togglePick}
            >
              <Scan size={18} />
            </IconButton>
            <IconButton
              label={activeBookmark ? 'Remove bookmark' : 'Bookmark page'}
              shortcut="⌘D"
              side="bottom"
              className={cx(!!activeBookmark && 'bookmarked')}
              onClick={bookmark}
            >
              <Bookmark size={18} fill={activeBookmark ? 'currentColor' : 'none'} />
            </IconButton>
            <Appearance
              settings={settings}
              set={setSettings}
              personal={!!personal}
              customize={(enabled) => setPersonal(enabled ? settings : null)}
              fixed={fixed}
              open={appearance}
              onOpenChange={(value) => {
                setAppearance(value)
                setPanel(undefined)
                setPicking(false)
              }}
              trigger={
                <IconButton
                  label="Reading settings"
                  shortcut="⇧⌘A"
                  side="bottom"
                  className="type-btn"
                >
                  <span>A</span>A
                </IconButton>
              }
            />
            <UpdateButton compact />
            <IconButton label="Settings" shortcut="⌘," side="bottom" onClick={showSettings}>
              <Settings size={18} />
            </IconButton>
            <div className="reader-line" />
            <Tip side="bottom" label={chat ? 'Close Codex' : 'Ask Codex'} shortcut="⌘J">
              <button
                className="ask-toggle"
                aria-pressed={chat}
                aria-label={chat ? 'Close Codex' : 'Ask Codex'}
                onClick={toggleChat}
              >
                <Sparkles size={16} />
                <span>Ask Codex</span>
              </button>
            </Tip>
          </div>
        </header>
        <FindBar find={find} step={step} open={() => showPanel('search')} />
        {panel && reading && port.current && (
          <BookPanel
            addNote={addNote}
            sharedId={tablet.mark}
            scan={scan}
            book={book}
            port={port.current}
            source={source}
            reading={reading}
            annotations={annotations}
            tab={panel}
            lastTab={lastTab}
            change={setPanel}
            close={() => setPanel(undefined)}
            go={go}
            ask={ask}
            edit={edit}
            zoom={showImage}
            find={find}
            pick={pick}
          />
        )}
        <section
          className="reader-stage"
          style={{
            filter:
              settings.brightness < 100 ? 'brightness(' + settings.brightness + '%)' : undefined,
          }}
        >
          {fixed ? (
            <FixedView
              key={book.editId}
              {...props}
              source={source}
              zoom={zoom}
              trimMargins={trimMargins}
              horizontalLock={horizontalLock}
              rotations={rotations}
            />
          ) : (
            <FlowView key={book.editId} {...props} source={source} enlarge={showImage} />
          )}
          {settings.mode !== 'scroll' && !picking && !(fixed && zoom !== 1) && (
            <div className="edge-turns">
              <IconButton
                label="Turn back"
                disabled={!paginating && (!position || position.page <= 1)}
                tip={false}
                onClick={() => turn(-1)}
              >
                <ChevronLeft size={25} />
              </IconButton>
              <IconButton
                label="Turn forward"
                disabled={!paginating && (!position || finalPage)}
                tip={false}
                onClick={() => turn(1)}
              >
                <ChevronRight size={25} />
              </IconButton>
            </div>
          )}
          {picking && port.current && position && (
            <AreaPicker
              port={port.current}
              position={position}
              close={() => setPicking(false)}
              done={(selected) => {
                setPicking(false)
                setSelection(selected)
              }}
            />
          )}
        </section>
        <footer className="reader-bottom">
          <div className="reader-history">
            {back.length > 0 && (
              <Tip label={'Return to page ' + back.at(-1)?.page}>
                <button aria-label="Return to previous location" onClick={undo}>
                  <Undo2 size={15} />
                  <span>Page {back.at(-1)?.page}</span>
                </button>
              </Tip>
            )}
            {scan.active && (
              <Tip label="Show text recognition progress">
                <button
                  aria-label="Show text recognition progress"
                  onClick={() => showPanel('search')}
                >
                  <Busy size={14} />
                  <span>
                    Scanning {scan.progress?.page ?? 1} of {position?.pages}
                  </span>
                </button>
              </Tip>
            )}
            {fixed && !scan.active && (reading?.noText || recognizing) && (
              <Tip label="Recognize text on this page locally">
                <button
                  onClick={() => void recognize()}
                  disabled={recognizing}
                  aria-label="Recognize text"
                >
                  {recognizing ? <Busy size={14} /> : <ScanText size={16} />}
                  <span>
                    {recognizing
                      ? reading?.noText
                        ? 'Recognizing…'
                        : 'Improving text…'
                      : 'Recognize text'}
                  </span>
                </button>
              </Tip>
            )}
          </div>
          <PageNav
            port={port.current}
            fixed={fixed}
            settings={settings}
            reading={reading}
            chapter={book.starter ? chapter?.replace(/^[IVXLCDM]+:\s+/, '') : chapter}
            paginating={paginating}
            open={pager}
            setOpen={setPager}
            turn={turn}
            jump={go}
          />
          {fixed ? (
            <ZoomControls
              zoom={zoom}
              onZoom={setZoom}
              trimMargins={trimMargins}
              onTrimMargins={(trimMargins) => saveView({ ...view, trimMargins })}
              rotate={rotate}
              locked={horizontalLock !== undefined}
              toggleLock={toggleLock}
            />
          ) : (
            finalPage &&
            !finished && (
              <button className="finish-book" onClick={finish}>
                <Check size={15} />
                Mark as finished
              </button>
            )
          )}
        </footer>
        {selection && (
          <SelectionMenu
            go={go}
            selection={selection}
            annotations={annotations}
            ask={ask}
            close={closeSelection}
            note={edit}
            zoom={showImage}
            tablet={
              writeOnTablet
                ? (mark) => {
                    const page = port.current?.pageFor(mark) ?? mark.page
                    const target = tabletNote(mark, page, !!reading?.pageLabels, selection.mark)
                    if (!tablet.mark) closeSelection()
                    void writeOnTablet(target)
                      .then((opened) => {
                        if (opened && scroll.current.selection === selection) closeSelection()
                      })
                      .catch(error)
                  }
                : undefined
            }
            addToCanvas={tablet.add}
            recolorShared={selection.mark?.id === tablet.mark ? tablet.recolor : undefined}
          />
        )}
        {tablet.preview}
        {editor && reading && port.current && (
          <NoteEditor
            reading={reading}
            port={port.current}
            initial={editor.mark}
            initialMode={editor.mode}
            existing={annotations.marks.some((m) => m.id === editor.mark.id)}
            onSave={(mark, expected) => tablet.save(mark, expected, editor.mark)}
            sharedId={tablet.mark}
            writeOnTablet={writeOnTablet}
            onRemove={() => void annotations.remove(editor.mark)}
            onGo={go}
            onClose={() => setEditor(undefined)}
          />
        )}
        {tablet.pairing}
        {lightbox && <Lightbox {...lightbox} onClose={() => setLightbox(undefined)} ask={ask} />}
      </ReadingPane>
      {chatOverlay && <div className="chat-backdrop" onClick={() => setChat(false)} />}
      {chatAwake && reading && port.current ? (
        <Suspense fallback={loadingChat}>
          <ChatPane
            open={chat}
            width={chatWidth}
            viewport={windowWidth}
            overlay={chatOverlay}
            close={() => setChat(false)}
            focusRequest={focusRequest}
            newChatRequested={newChatRequested}
            onNewChatHandled={() => setNewChatRequested(false)}
            book={book}
            port={port.current}
            reading={reading}
            clips={attachments}
            setClips={setAttachments}
            go={go}
            selectArea={togglePick}
            zoom={showImage}
            marks={annotations.marks}
            readNote={(mark) => edit(mark, 'read')}
            saveNote={tablet.save}
            saveAnswer={saveAnswer}
          />
        </Suspense>
      ) : (
        loadingChat
      )}
    </main>
  )
}
