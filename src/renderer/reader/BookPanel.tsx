import { shortcutLabel } from '../platform'
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import {
  Bookmark,
  BookOpen,
  ChevronRight,
  Download,
  Ellipsis,
  FileText,
  Highlighter,
  Images,
  LibraryBig,
  NotebookPen,
  Pencil,
  PenTool,
  ScanText,
  Search,
  Sparkles,
  Trash2,
  X,
} from 'lucide-react'
import type { ReactNode } from 'react'
import { Busy, cx, Divider, IconButton, Menu, MenuItem, Segment } from '../components/UI'
import { useApp } from '../state'
import { Cover } from '../library/Cover'
import { fixedImage } from '../books/media'
import type { BookSource, FixedSource } from '../books/types'
import { clean } from '../../shared/model'
import type { Book, Clip, Location, Mark, NavigationTab } from '../../shared/model'
import type { Hit, ReadingState, ViewPort } from './viewer'
import type { FindState } from './Find'
import type { ScanJob } from './useRecognition'
import type { Annotations } from './Annotations'
import { markClip } from './Annotations'
import { NotePreview, type NoteMode } from './NoteEditor'
import { exportMarkdown } from '../notes'
import './panel.css'

export type Panel = NavigationTab | 'search'
type Props = {
  book: Book
  source: BookSource
  reading: ReadingState
  port: ViewPort
  scan: ScanJob
  annotations: Annotations
  tab: Panel
  lastTab: NavigationTab
  change: (tab: Panel) => void
  close: () => void
  go: (location: Location, hit?: Hit, query?: string) => void
  ask: (clip: Clip) => void
  edit: (mark: Mark, mode?: NoteMode) => void
  addNote: (mode?: NoteMode) => void
  zoom: (clip: Clip) => void
  find: FindState
  pick: (index: number) => void
}

function Blank({ icon, label, children }: { icon: ReactNode; label: string; children: ReactNode }) {
  return (
    <div className="nav-blank">
      {icon}
      <strong>{label}</strong>
      <p>{children}</p>
    </div>
  )
}
function ScanControl({ job }: { job: ScanJob }) {
  const { progress, active, stopping } = job
  if (active)
    return (
      <div className="scan-control" role="status">
        <Busy size={15} />
        <div className="grow">
          <strong>
            {stopping
              ? 'Stopping after this page…'
              : progress
                ? 'Checking page ' + progress.page + ' of ' + progress.total
                : 'Checking for scans…'}
          </strong>
          <p>Text is saved on this device.</p>
        </div>
        <button className="text-btn" disabled={stopping} onClick={job.stop}>
          Stop
        </button>
      </div>
    )
  if (progress)
    return (
      <div className="scan-control" role="status">
        <ScanText size={17} />
        <div className="grow">
          <strong>All pages checked</strong>
          <p>
            {progress.found
              ? progress.found +
                ' scanned ' +
                (progress.found === 1 ? 'page is' : 'pages are') +
                ' now searchable.'
              : 'No new text found.'}
          </p>
        </div>
      </div>
    )
  return (
    <button className="scan-control scan-action" onClick={job.start}>
      <ScanText size={17} />
      <div className="grow">
        <strong>Recognize scanned pages</strong>
        <p>Make scans searchable offline.</p>
      </div>
      <ChevronRight size={14} />
    </button>
  )
}
function SearchResults({
  find,
  pick,
  port,
  scan,
  reading,
  ask,
}: Pick<Props, 'find' | 'pick' | 'port' | 'scan' | 'reading' | 'ask'>) {
  const { hits: results, query, busy, index } = find
  const {
    library: { settings },
    error,
    alert,
  } = useApp()
  const last = settings.preventSpoilers
    ? Math.min(reading.position.page + reading.spread - 1, reading.position.pages)
    : reading.position.pages
  const attach = async (hit: Hit) => {
    try {
      const clip = await port.passage(hit, last)
      if (clip) ask(clip)
      else
        alert({
          message: settings.preventSpoilers
            ? 'Avoid spoilers is on. Open the passage before attaching it.'
            : 'This passage is no longer available. Try searching again.',
          error: true,
        })
    } catch (e) {
      error(e)
    }
  }
  const active = useRef<HTMLButtonElement>(null)
  useLayoutEffect(() => {
    active.current?.scrollIntoView({ block: 'center', inline: 'nearest' })
  }, [index, results.length])
  if (!clean(query))
    return (
      <Blank icon={<Search size={25} />} label="Search this book">
        Find a word or phrase anywhere in the text.
      </Blank>
    )
  if (!busy && !results.length)
    return (
      <Blank icon={<Search size={25} />} label="No results">
        {scan.active
          ? 'Checking scanned pages for more matches.'
          : port.recognizeAll && !scan.progress
            ? 'Try a shorter phrase. Scanned pages may need text recognition.'
            : 'Try a shorter word or a different phrase.'}
      </Blank>
    )
  return (
    <div className="search-results">
      <div className="panel-section-label">
        {busy && <Busy size={12} />}
        {results.length >= 200 ? 'First 200' : results.length}{' '}
        {results.length === 1 ? 'match' : 'matches'}
      </div>
      {results.map((hit, i) => (
        <div key={i} className="search-match">
          <button
            className={cx('search-hit', index === i && 'current')}
            ref={index === i ? active : null}
            onClick={() => pick(i)}
          >
            <span className="hit-label">Page {hit.page}</span>
            <span>
              {hit.before && '…' + hit.before}
              <mark>{hit.match}</mark>
              {hit.after && hit.after + '…'}
            </span>
          </button>
          <button
            type="button"
            className="ask-match text-btn"
            aria-label={'Ask Codex about match ' + (i + 1)}
            title="Attach this passage without leaving your page"
            onClick={() => void attach(hit)}
          >
            <Sparkles size={12} /> Ask Codex
          </button>
        </div>
      ))}
    </div>
  )
}
function Thumbnail({
  source,
  page,
  go,
  chosen,
  rotation,
}: {
  source: FixedSource
  page: number
  go: () => void
  chosen: boolean
  rotation: number
}) {
  const ref = useRef<HTMLButtonElement>(null)
  const [url, setUrl] = useState('')
  useEffect(() => {
    let live = true
    const observer = new IntersectionObserver(
      ([entry]) => {
        if (!entry.isIntersecting) return
        observer.disconnect()
        void fixedImage(source, page, 208, rotation)
          .then((result) => {
            if (live) setUrl(result)
          })
          .catch(() => {})
      },
      { rootMargin: '60px' },
    )
    observer.observe(ref.current!)
    return () => {
      live = false
      observer.disconnect()
    }
  }, [source, page, rotation])
  return (
    <button
      ref={ref}
      className={cx('thumbnail', chosen && 'current')}
      onClick={go}
      aria-label={'Page ' + page}
    >
      <span>{url && <img alt="" src={url} />}</span>
      {page}
    </button>
  )
}
function Contents({
  source,
  port,
  reading,
  go,
  tab,
}: Pick<Props, 'source' | 'port' | 'reading' | 'go' | 'tab'>) {
  const [grid, setGrid] = useState(source.kind === 'fixed' && !reading.chapters.length)
  const list = useRef<HTMLDivElement>(null)
  const { page, pages } = reading.position
  const idx = reading.chapters.findLastIndex((c) => c.page <= page)
  const current = grid ? page : idx
  useLayoutEffect(() => {
    const target = list.current?.querySelector('.current')
    if (!target) return
    // Keep a little context above the active chapter without cutting a line in half.
    const start = target.previousElementSibling?.previousElementSibling
    if (!grid && start) {
      start.scrollIntoView({ block: 'start' })
      // Two long headings can fill a short window by themselves.
      target.scrollIntoView({ block: 'nearest' })
    } else target.scrollIntoView({ block: 'center', inline: 'nearest' })
  }, [tab, grid, current])
  return (
    <div ref={list} className="panel-contents">
      {source.kind === 'fixed' && !!reading.chapters.length && (
        <button className="nav-mode" onClick={() => setGrid(!grid)}>
          {grid ? <LibraryBig size={15} /> : <Images size={15} />}
          {grid ? 'Chapters' : 'Page thumbnails'}
          <ChevronRight size={14} />
        </button>
      )}
      {grid && source.kind === 'fixed' ? (
        <div className="page-thumbnails">
          {Array.from({ length: pages }, (_, i) => (
            <Thumbnail
              key={i}
              rotation={port.pageRotation?.(i + 1) ?? 0}
              source={source}
              page={i + 1}
              chosen={i + 1 === page}
              go={() => go({ page: i + 1 })}
            />
          ))}
        </div>
      ) : !reading.chapters.length ? (
        <div className="no-contents">
          <Blank icon={<BookOpen size={24} />} label="No chapter list">
            This edition has no table of contents.
          </Blank>
          <button className="chapter-row" onClick={() => go(port.locationFor(1))}>
            Beginning<span>1</span>
          </button>
          <button className="chapter-row" onClick={() => go(port.locationFor(pages))}>
            End<span>{pages}</span>
          </button>
        </div>
      ) : (
        reading.chapters.map((chapter, i) => (
          <button
            key={i}
            className={cx('chapter-row', i === idx && 'current')}
            aria-current={i === idx ? 'location' : undefined}
            style={{ paddingLeft: 12 + Math.min(4, chapter.depth) * 13 }}
            onClick={() => go(chapter)}
          >
            {chapter.label}
            <span>{chapter.page}</span>
          </button>
        ))
      )}
    </div>
  )
}

function Notes({
  tab,
  annotations,
  port,
  book,
  go,
  ask,
  edit,
  zoom,
  filter,
  addNote,
  reading,
}: Props & { filter: string }) {
  const bookmarks = tab === 'bookmarks'
  const { alert, error } = useApp()
  const items = useMemo(
    () =>
      annotations.marks
        .filter((m) => (m.type === 'bookmark') === bookmarks)
        .map((mark) => ({ mark, page: port.pageFor(mark) }))
        .sort((a, b) => a.page - b.page || (a.mark.offset ?? 0) - (b.mark.offset ?? 0)),
    [annotations.marks, bookmarks, port, reading.chapters],
  )
  const [color, setColor] = useState('')
  const colors = Array.from(new Set(items.map((i) => i.mark.color)))
  const selectedColor = colors.length > 1 && colors.some((c) => c === color) ? color : ''
  const needle = clean(filter).toLocaleLowerCase()
  const shown = items.filter(
    ({ mark, page }) =>
      (!selectedColor || mark.color === selectedColor) &&
      (!needle ||
        [
          mark.chapter,
          mark.quote,
          mark.note,
          mark.canvas?.label,
          mark.canvas && 'Canvas',
          mark.question,
          'Page ' + page,
        ]
          .join(' ')
          .toLocaleLowerCase()
          .includes(needle)),
  )
  async function save() {
    const body = exportMarkdown(
      book,
      shown.map((i) => i.mark),
      (m) => port.pageFor(m),
    )
    try {
      if (await window.folio.exportNotes(book.id, body)) alert('Notes exported')
    } catch (e) {
      error(e)
    }
  }
  if (!items.length)
    return bookmarks ? (
      <Blank icon={<Bookmark size={26} />} label="No bookmarks yet">
        Click the bookmark above a page or press {shortcutLabel('⌘ D')} to save your place.
      </Blank>
    ) : (
      <>
        <Blank icon={<Highlighter size={26} />} label="No notes yet">
          Select text to highlight it, save an image with Select area, or write a note for this
          page.
        </Blank>
        <button className="text-btn add-page-note" onClick={() => addNote()}>
          <NotebookPen size={15} />
          Add page note
        </button>
        <button className="text-btn add-page-note" onClick={() => addNote('canvas')}>
          <PenTool size={15} />
          Add canvas note
        </button>
      </>
    )
  return (
    <>
      <div className="marks-header">
        {!bookmarks && colors.length > 1 && (
          <div className="row">
            <button
              className={cx('color-filter', !selectedColor && 'selected')}
              onClick={() => setColor('')}
            >
              All
            </button>
            {colors.map((c) => (
              <button
                className={cx('color-filter', selectedColor === c && 'selected')}
                aria-label={'Show ' + c + ' highlights'}
                key={c}
                style={{ background: 'var(--mark-' + c + ')' }}
                onClick={() => setColor(c === color ? '' : c)}
              />
            ))}
          </div>
        )}
        <span className="grow" />
        {!bookmarks && (
          <>
            <IconButton className="small" label="Add canvas note" onClick={() => addNote('canvas')}>
              <PenTool size={15} />
            </IconButton>
            <IconButton
              className="small"
              label="Add page note"
              shortcut="⌘N"
              onClick={() => addNote()}
            >
              <NotebookPen size={15} />
            </IconButton>
          </>
        )}
        <button className="export-notes" disabled={!shown.length} onClick={() => void save()}>
          <Download size={14} />
          Export
        </button>
      </div>
      {!shown.length && (
        <Blank icon={<Search size={24} />} label="No matching notes">
          Try a different word or color.
        </Blank>
      )}
      {shown.map(({ mark, page }) => (
        <div key={mark.id} className="saved-item">
          <button className="saved-main" onClick={() => go(mark)}>
            <span className="mark-page">
              {bookmarks && <Bookmark size={14} fill="currentColor" />}
              {mark.answerId && <Sparkles size={14} className="accent" />}Page {page}
              {mark.chapter && <span className="ellipsis"> · {mark.chapter}</span>}
            </span>
            {mark.question && <strong className="answer-question">{mark.question}</strong>}
            {mark.image
              ? !mark.canvas && <img src={mark.image} alt="Saved clipping" />
              : mark.quote && (
                  <blockquote style={{ borderColor: 'var(--mark-' + mark.color + ')' }}>
                    {mark.quote}
                  </blockquote>
                )}
          </button>
          {(mark.note || mark.canvas) && (
            <NotePreview
              className="saved-note"
              mark={mark}
              page={page}
              onRead={() => edit({ ...mark, page }, 'read')}
            />
          )}
          <Menu
            trigger={
              <IconButton className="small" label="Annotation options" tip={false}>
                <Ellipsis size={15} />
              </IconButton>
            }
          >
            {!bookmarks && (
              <>
                <MenuItem icon={<Sparkles size={15} />} onClick={() => ask(markClip(mark, page))}>
                  Ask Codex
                </MenuItem>
                {(mark.note || mark.canvas) && (
                  <MenuItem
                    icon={<BookOpen size={15} />}
                    onClick={() => edit({ ...mark, page }, 'read')}
                  >
                    Read note
                  </MenuItem>
                )}
                <MenuItem
                  icon={mark.note || mark.canvas ? <Pencil size={15} /> : <NotebookPen size={15} />}
                  onClick={() => edit({ ...mark, page })}
                >
                  {mark.note || mark.canvas ? 'Edit note' : 'Add note'}
                </MenuItem>
                {mark.image && (
                  <MenuItem
                    icon={<FileText size={15} />}
                    onClick={() => zoom(markClip({ ...mark, canvas: undefined }, page))}
                  >
                    View clipping
                  </MenuItem>
                )}
                <Divider />
              </>
            )}
            <MenuItem
              danger
              icon={<Trash2 size={15} />}
              onClick={() => void annotations.remove(mark)}
            >
              Remove{' '}
              {bookmarks
                ? 'bookmark'
                : mark.image
                  ? 'clipping'
                  : mark.note || mark.canvas
                    ? 'note'
                    : 'highlight'}
            </MenuItem>
          </Menu>
        </div>
      ))}
    </>
  )
}

export function BookPanel(props: Props) {
  const {
    book,
    tab,
    close,
    change,
    find: { query, setQuery },
  } = props
  const field = useRef<HTMLInputElement>(null)
  const panel = useRef<HTMLElement>(null)
  const [noteFilter, setNoteFilter] = useState('')
  const notes = tab === 'notes'
  useEffect(() => {
    if (tab === 'search') {
      field.current?.focus()
      field.current?.select()
    }
  }, [tab])
  return (
    <>
      <div className="panel-dismiss" aria-hidden="true" onPointerDown={close} />
      <aside
        ref={panel}
        className="book-panel"
        aria-label="Book navigation"
        onKeyDown={(e) => {
          if (
            !['ArrowDown', 'ArrowUp'].includes(e.key) ||
            e.altKey ||
            e.metaKey ||
            e.ctrlKey ||
            e.shiftKey
          )
            return
          const targets = [
            ...e.currentTarget.querySelectorAll<HTMLButtonElement>(
              '.search-hit,.saved-main,.chapter-row,.thumbnail',
            ),
          ]
          const index = targets.findIndex((t) => t === e.target)
          if (!targets.length || (index === -1 && e.target !== field.current)) return
          e.preventDefault()
          e.stopPropagation()
          if (e.key === 'ArrowDown') targets[Math.min(index + 1, targets.length - 1)].focus()
          else if (index > 0) targets[index - 1].focus()
          else field.current?.focus()
        }}
      >
        <div className="book-panel-head">
          <div className="panel-book">
            <Cover book={book} />
            <div className="grow">
              <strong title={book.title}>{book.title}</strong>
              <p className="ellipsis" title={book.author}>
                {book.author || book.extension.toUpperCase()}
              </p>
            </div>
            <IconButton label="Close navigation" tip={false} className="small" onClick={close}>
              <X size={17} />
            </IconButton>
          </div>
          <label className="nav-search">
            <Search size={16} />
            <input
              ref={field}
              type="text"
              aria-label={notes ? 'Search notes' : 'Search in book'}
              placeholder={notes ? 'Search notes and highlights' : 'Search in book'}
              value={notes ? noteFilter : tab === 'search' ? query : ''}
              onFocus={() => {
                if (!notes) change('search')
              }}
              onChange={(e) => {
                if (notes) setNoteFilter(e.target.value)
                else setQuery(e.target.value)
              }}
              onKeyDown={(e) => {
                if (e.key === 'Enter' && !e.nativeEvent.isComposing) {
                  e.preventDefault()
                  const targets = panel.current?.querySelectorAll<HTMLButtonElement>(
                    notes ? '.saved-main' : '.search-hit',
                  )
                  if (targets?.length) targets[e.shiftKey ? targets.length - 1 : 0].click()
                }
                if (notes && noteFilter && e.key === 'Escape') {
                  e.preventDefault()
                  setNoteFilter('')
                }
              }}
            />
            {(tab === 'search' || (notes && noteFilter)) && (
              <IconButton
                className="small"
                label="Cancel search"
                tip={false}
                onMouseDown={(e) => e.preventDefault()}
                onClick={() => {
                  if (notes) {
                    setNoteFilter('')
                    field.current?.focus()
                    return
                  }
                  field.current?.blur()
                  setQuery('')
                  change(props.lastTab)
                }}
              >
                <X size={14} />
              </IconButton>
            )}
          </label>
          {tab !== 'search' && (
            <Segment<Panel>
              value={tab}
              label="Navigate book"
              options={[
                { label: 'Contents', value: 'contents' },
                { label: 'Bookmarks', value: 'bookmarks' },
                { label: 'Notes', value: 'notes' },
              ]}
              onChange={change}
            />
          )}
        </div>
        <div className="book-panel-body" key={tab}>
          {tab === 'search' ? (
            <SearchResults {...props} />
          ) : tab === 'contents' ? (
            <Contents {...props} />
          ) : (
            <Notes {...props} filter={notes ? noteFilter : ''} />
          )}
        </div>
        {tab === 'search' && props.port.recognizeAll && <ScanControl job={props.scan} />}
      </aside>
    </>
  )
}
