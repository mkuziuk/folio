import { shortcutLabel } from '../platform'
import { useEffect, useImperativeHandle, useLayoutEffect, useMemo, useRef, useState } from 'react'
import type { CSSProperties, Ref } from 'react'
import {
  ArrowDownWideNarrow,
  BookMarked,
  BookOpen,
  BookOpenCheck,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  CircleCheck,
  Ellipsis,
  FolderOpen,
  FolderPlus,
  Heart,
  LayoutGrid,
  LibraryBig,
  List,
  Plus,
  Search,
  SearchX,
  Settings2,
  Settings,
  X,
} from 'lucide-react'
import type { Book, Sort } from '../../shared/model'
import { clean } from '../../shared/model'
import { reorderInScope, sortBooks } from '../../shared/library'
import { useApp } from '../state'
import { UpdateButton } from '../components/UpdateCenter'
import {
  cx,
  Divider,
  FolderIcon,
  IconButton,
  isTyping,
  Logo,
  Menu,
  MenuItem,
  MenuLabel,
  overlayOpen,
  Tip,
  useCurrent,
  useMenu,
} from '../components/UI'
import { BookCard, SelectionBar } from './BookCard'
import { Dialogs, type ShelfDialog } from './Dialogs'
import { DragPreview, useDrag, type Drag } from './Drag'
import './shelf.css'

const filters = [
  { id: 'all', name: 'All books', icon: LibraryBig },
  { id: 'reading', name: 'Reading', icon: BookOpen },
  { id: 'favorites', name: 'Favorites', icon: Heart },
]
const sorts: Record<Sort, string> = {
  manual: 'Manual order',
  recent: 'Recently opened',
  added: 'Date added',
  title: 'Title',
  author: 'Author',
  progress: 'Progress',
}
const matches = (book: Book, scope: string) => {
  switch (scope) {
    case 'all':
      return true
    case 'reading':
      return !book.finished && !!book.opened
    case 'favorites':
      return book.favorite
    case 'finished':
      return book.finished
    case 'loose':
      return !book.folder
    default:
      return book.folder === scope
  }
}
function normalized(s: string) {
  return s
    .toLocaleLowerCase()
    .normalize('NFD')
    .replace(/\p{Diacritic}/gu, '')
    .replace(/[’‘]/g, "'")
}
function ShelfEmpty({
  filter,
  query,
  reset,
}: {
  filter: string
  query: string
  reset: () => void
}) {
  const { library, addBooks } = useApp()
  const folder = library.folders.find((f) => f.id === filter)
  const content = query
    ? [SearchX, 'No matching books', 'Try another title or author.']
    : filter === 'favorites'
      ? [
          Heart,
          'No favorites yet',
          'Choose Add to Favorites from a book’s menu or drag a cover to Favorites.',
        ]
      : filter === 'reading'
        ? [BookOpen, 'Ready when you are', 'Books you open will appear here until you finish them.']
        : filter === 'finished'
          ? [BookOpenCheck, 'No finished books', 'Choose Mark as finished from a book’s menu.']
          : folder
            ? [
                FolderOpen,
                'This folder is empty',
                'Drag books here from All books, or add files from your computer.',
              ]
            : filter === 'loose'
              ? [CircleCheck, 'All books are filed', 'Every book is in a folder.']
              : [
                  BookMarked,
                  'A shelf of your own',
                  'Drop books here, or choose files to get started.',
                ]
  const Icon = content[0] as typeof SearchX
  return (
    <div className="shelf-empty">
      <Icon size={42} />
      <h2>{String(content[1])}</h2>
      <p>{String(content[2])}</p>
      {query ? (
        <button className="btn toned" onClick={reset}>
          Clear Search
        </button>
      ) : folder || !library.books.length ? (
        <button className="btn primary" onClick={() => addBooks(folder?.id)}>
          <Plus size={16} />
          Add books
        </button>
      ) : (
        <button className="btn toned" onClick={reset}>
          See all books
        </button>
      )}
    </div>
  )
}
function ViewControls({ filter, onFilter }: { filter: string; onFilter: (name: string) => void }) {
  const {
    library: { settings },
    configure,
  } = useApp()
  return (
    <div className="shelf-views">
      <Menu
        trigger={
          <IconButton label="Sort books" side="bottom">
            <ArrowDownWideNarrow size={19} />
          </IconButton>
        }
      >
        <MenuLabel>Sort by</MenuLabel>
        {Object.entries(sorts).map(([v, label]) => (
          <MenuItem
            key={v}
            checked={v === settings.sort}
            onClick={() => configure({ sort: v as Sort })}
          >
            {label}
          </MenuItem>
        ))}
        <Divider />
        <MenuLabel>Filter</MenuLabel>
        <MenuItem
          icon={<BookOpenCheck size={15} />}
          checked={filter === 'finished'}
          onClick={() => onFilter(filter === 'finished' ? 'all' : 'finished')}
        >
          Finished
        </MenuItem>
        <MenuItem
          icon={<LibraryBig size={15} />}
          checked={filter === 'loose'}
          onClick={() => onFilter(filter === 'loose' ? 'all' : 'loose')}
        >
          Not in a folder
        </MenuItem>
      </Menu>
      <div className="mini-divider" />
      <Menu
        trigger={
          <button className="view-btn" aria-label="View options">
            {settings.view === 'grid' ? <LayoutGrid size={18} /> : <List size={19} />}
            <ChevronDown size={12} />
          </button>
        }
      >
        <MenuItem
          icon={<LayoutGrid size={16} />}
          checked={settings.view === 'grid'}
          onClick={() => configure({ view: 'grid' })}
        >
          Grid
        </MenuItem>
        <MenuItem
          icon={<List size={16} />}
          checked={settings.view === 'list'}
          onClick={() => configure({ view: 'list' })}
        >
          List
        </MenuItem>
        {settings.view === 'grid' && (
          <>
            <Divider />
            <MenuLabel>Cover size</MenuLabel>
            {['Small', 'Medium', 'Large'].map((name, size) => (
              <MenuItem
                key={name}
                checked={settings.bookSize === size}
                onClick={() => configure({ bookSize: size })}
              >
                {name}
              </MenuItem>
            ))}
            <Divider />
            <MenuItem
              checked={settings.showMetadata}
              onClick={() => configure({ showMetadata: !settings.showMetadata })}
            >
              Titles and authors
            </MenuItem>
          </>
        )}
      </Menu>
    </div>
  )
}
export interface ShelfActions {
  destination: string | null
  move: (ids: string[], to: string | null) => void
}
export function Shelf({
  actions,
  dropTarget,
}: {
  actions: Ref<ShelfActions>
  dropTarget?: string
}) {
  const {
    library,
    opened,
    update,
    configure,
    alert,
    addBooks,
    importing,
    showSettings,
    openBook,
    error,
  } = useApp()
  const { books, folders, settings } = library
  const filter = settings.shelf?.filter ?? 'all'
  const firstView = useRef(true)
  const scrollTimer = useRef<number | undefined>(undefined)
  const pendingTop = useRef<number | undefined>(undefined)
  const setFilter = (id: string) => {
    clearTimeout(scrollTimer.current)
    pendingTop.current = undefined
    configure({ shelf: { filter: id, top: 0 } })
  }
  const [query, setQuery] = useState('')
  const [dialog, setDialog] = useState<ShelfDialog>()
  const [selection, setSelection] = useState<string[]>([])
  const [canScroll, setCanScroll] = useState({ left: false, right: false })
  const [scrolled, setScrolled] = useState(false)
  const scroll = useRef<HTMLDivElement>(null),
    tabs = useRef<HTMLDivElement>(null),
    search = useRef<HTMLInputElement>(null)
  const anchor = useRef<string>('')
  const suppress = useRef(false)
  const folder = folders.find((f) => f.id === filter)
  const previousFolders = useRef(folders)
  const destination = folder?.id ?? (filter === 'favorites' ? 'favorites' : null)
  const list = settings.view === 'list'
  const visible = useMemo(() => {
    const q = normalized(clean(query))
    const words = q.split(' ')
    const result = books.filter((b) => {
      if (!matches(b, filter)) return false
      if (!q) return true
      const label = normalized([b.title, b.author, b.name, b.extension].join(' '))
      return words.every((w) => label.includes(w))
    })
    return sortBooks(result, settings.sort)
  }, [books, query, filter, settings.sort])
  const multiset = new Set(selection)
  const visibleIds = visible.map((b) => b.id)
  const clear = () => setSelection([])
  const clearSearch = () => {
    setQuery('')
    search.current?.blur()
  }
  const chooseFilter = (id: string) => {
    setFilter(id)
    clearSearch()
    clear()
  }
  const choose = (id: string, range = false) => {
    if (range && anchor.current && visibleIds.includes(anchor.current)) {
      const a = visibleIds.indexOf(anchor.current),
        b = visibleIds.indexOf(id)
      setSelection(visibleIds.slice(Math.min(a, b), Math.max(a, b) + 1))
    } else {
      anchor.current = id
      setSelection((old) => (old.includes(id) ? old.filter((x) => x !== id) : [...old, id]))
    }
  }
  const move = (ids: string[], to: string | null) => {
    if (!ids.length) return
    if (to === 'new') {
      setDialog({ kind: 'folder', move: ids })
      clear()
      return
    }
    if (to === 'favorites') {
      void update({ type: 'edit', ids, changes: { favorite: true } })
      alert('Added to Favorites')
      clear()
      return
    }
    const destination = folders.find((f) => f.id === to)
    const previous = books.filter((b) => ids.includes(b.id)).map((b) => [b.id, b.folder] as const)
    void update({ type: 'move', ids, folder: destination?.id ?? null })
    clear()
    alert({
      message: destination ? 'Moved to ' + destination.name : 'Removed from folder',
      action: 'Undo',
      onAction: () => {
        for (const folder of new Set(previous.map(([, f]) => f))) {
          void update({
            type: 'move',
            ids: previous.filter(([, f]) => f === folder).map(([id]) => id),
            folder,
          })
        }
      },
    })
  }
  useImperativeHandle(actions, () => ({ move, destination }))
  const finishDrag = ({ item, to }: Drag) => {
    if (!to) return
    const ids = multiset.has(item.id) ? selection : [item.id]
    if (to.type === 'put') {
      move(ids, to.id === 'all' ? null : to.id)
      return
    }
    if (!to.id || ids.includes(to.id)) return
    if (item.kind === 'folder') {
      const all = folders.map((f) => f.id)
      void update({
        type: 'orderFolders',
        ids: reorderInScope(all, all, [item.id], to.id, to.after),
      })
    } else {
      const all = books.map((b) => b.id)
      void update({ type: 'reorder', ids: reorderInScope(all, visibleIds, ids, to.id, to.after) })
    }
  }
  const { drag, begin, preview, point } = useDrag(finishDrag, () => {
    suppress.current = true
    window.setTimeout(() => {
      suppress.current = false
    }, 0)
  })
  const cardActions = useCurrent({ openBook, error, update, setDialog, move, choose, begin, clear })
  const folderById = useMemo(() => new Map(folders.map((f) => [f.id, f])), [folders])
  const dragBook = drag?.item.kind === 'book' ? books.find((b) => b.id === drag.item.id) : undefined
  const dragFolder =
    drag?.item.kind === 'folder' ? folders.find((f) => f.id === drag.item.id) : undefined
  const target = drag?.to?.type === 'put' ? drag.to.id : dropTarget
  const dropLabel =
    target === 'all'
      ? 'Remove from folder'
      : target === 'new'
        ? 'Create folder'
        : target === 'favorites'
          ? 'Add to Favorites'
          : folders.find((f) => target === f.id)?.name
  const insert = (kind: string, id: string) =>
    drag?.item.kind === kind &&
    drag?.to?.type === 'reorder' &&
    drag.to.id === id &&
    drag.item.id !== id
      ? drag.to.after
        ? 'insert-after'
        : 'insert-before'
      : undefined

  useEffect(() => {
    if (!folder && !['all', 'reading', 'favorites', 'finished', 'loose'].includes(filter))
      setFilter('all')
  }, [filter, folder])
  useLayoutEffect(() => {
    if (!opened)
      scroll.current?.scrollTo({ top: firstView.current ? (settings.shelf?.top ?? 0) : 0 })
    firstView.current = false
  }, [query, filter, settings.sort, settings.view])
  useEffect(() => {
    if (query || opened) return
    const el = scroll.current
    if (!el) return
    const save = () => {
      clearTimeout(scrollTimer.current)
      if (pendingTop.current === undefined) return
      configure({ shelf: { filter, top: pendingTop.current } })
      pendingTop.current = undefined
    }
    const queue = () => {
      pendingTop.current = el.scrollTop
      clearTimeout(scrollTimer.current)
      scrollTimer.current = window.setTimeout(save, 220)
    }
    el.addEventListener('scroll', queue)
    window.addEventListener('beforeunload', save)
    return () => {
      el.removeEventListener('scroll', queue)
      window.removeEventListener('beforeunload', save)
      save()
    }
  }, [query, filter, opened, configure])
  const edges = () => {
    const el = tabs.current
    if (el)
      setCanScroll({
        left: el.scrollLeft > 1,
        right: el.scrollWidth - el.scrollLeft - el.clientWidth > 2,
      })
  }
  useLayoutEffect(() => {
    const el = tabs.current
    if (!el) return
    const created =
      folders.length > previousFolders.current.length
        ? folders.find((f) => !previousFolders.current.some((old) => old.id === f.id))
        : undefined
    previousFolders.current = folders
    const reveal = created
      ? el.querySelector('[data-folder-id="' + CSS.escape(created.id) + '"]')
      : el.querySelector('.folder-tab.chosen')
    const sync = () => {
      // Keep the edit button clear of the scroll arrows as the row narrows.
      reveal?.scrollIntoView({ block: 'nearest', inline: 'nearest' })
      edges()
    }
    const observer = new ResizeObserver(sync)
    observer.observe(el)
    sync()
    return () => observer.disconnect()
  }, [folders, filter, opened])
  const folderDialog = () =>
    setDialog({ kind: 'folder', move: selection.length ? selection : undefined })
  useMenu((cmd) => {
    if (opened || overlayOpen()) return
    if (cmd === 'find') {
      search.current?.focus()
      search.current?.select()
    }
    if (cmd === 'folder') folderDialog()
    if (['bigger', 'smaller', 'resetZoom'].includes(cmd))
      configure({
        bookSize:
          cmd === 'resetZoom'
            ? 1
            : Math.max(0, Math.min(2, settings.bookSize + (cmd === 'bigger' ? 1 : -1))),
      })
  })
  const key = useCurrent((e: KeyboardEvent) => {
    if (opened || overlayOpen() || dialog) return
    if (e.key === 'Escape') {
      clearSearch()
      clear()
      return
    }
    if (e.target === search.current && !e.isComposing) {
      if (e.key === 'ArrowDown') {
        e.preventDefault()
        scroll.current?.querySelector<HTMLButtonElement>('.book-hit')?.focus()
        return
      }
      if (e.key === 'Enter' && query.trim() && visible[0]) {
        e.preventDefault()
        openBook(visible[0])
        return
      }
    }
    if (isTyping(e.target)) return
    if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'a') {
      e.preventDefault()
      setSelection(visibleIds)
    } else if (selection.length && ['Delete', 'Backspace'].includes(e.key))
      setDialog({ kind: 'remove', ids: selection })
    else if (e.key === '/' && !e.metaKey && !e.ctrlKey) {
      e.preventDefault()
      search.current?.focus()
    } else if (
      e.key.startsWith('Arrow') &&
      e.target instanceof Element &&
      e.target.closest('.book-hit')
    ) {
      const cards = Array.from(
        scroll.current?.querySelectorAll<HTMLButtonElement>('.book-hit') ?? [],
      )
      const index = cards.indexOf(e.target as HTMLButtonElement)
      const cols = list
        ? 1
        : cards.filter(
            (el) =>
              el.offsetTop === cards[0].offsetTop &&
              el.offsetParent?.getBoundingClientRect().top ===
                cards[0].offsetParent?.getBoundingClientRect().top,
          ).length || 1
      const step = (
        { ArrowUp: -cols, ArrowDown: cols, ArrowLeft: -1, ArrowRight: 1 } as Record<string, number>
      )[e.key]
      e.preventDefault()
      cards[index + step]?.focus()
    }
  })
  useEffect(() => {
    const handler = (e: KeyboardEvent) => key.current(e)
    window.addEventListener('keydown', handler)
    return () => window.removeEventListener('keydown', handler)
  }, [key])
  return (
    <main
      aria-label="Library"
      className={cx('library', scrolled && 'scrolled')}
      onClickCapture={(e) => {
        if (suppress.current) {
          e.preventDefault()
          e.stopPropagation()
        }
      }}
    >
      <header className="shelf-header drag-region">
        <div className="shelf-inner">
          <div className="shelf-heading">
            <h1 className="brand">
              <Logo size={31} />
              Folio
            </h1>
            <nav
              className="shelf-filters no-drag"
              aria-label="Library views"
              onMouseDown={(event) => {
                // In compact search, blur would move the buttons before the click lands.
                if (event.button === 0 && document.activeElement === search.current)
                  event.preventDefault()
              }}
            >
              {filters.map(({ id, name, icon: Icon }) => (
                <button
                  key={id}
                  aria-label={name}
                  aria-pressed={filter === id}
                  className={cx('tab', id === filter && 'chosen', target === id && 'drop-target')}
                  data-drop-folder={id === 'reading' ? undefined : id}
                  onClick={() => chooseFilter(id)}
                >
                  <Icon size={18} />
                  <span>{name}</span>
                </button>
              ))}
            </nav>
            <div className="shelf-actions">
              <label className="shelf-search no-drag">
                <Search size={17} />
                <input
                  ref={search}
                  value={query}
                  aria-label="Search library"
                  autoComplete="off"
                  placeholder="Search books"
                  onChange={(e) => {
                    setQuery(e.target.value)
                    clear()
                  }}
                />
                {query ? (
                  <IconButton
                    className="small"
                    tip={false}
                    label="Clear search"
                    onClick={clearSearch}
                  >
                    <X size={14} />
                  </IconButton>
                ) : (
                  <kbd>{shortcutLabel('⌘ F')}</kbd>
                )}
              </label>
              <button
                className="btn primary add-books"
                onClick={() => addBooks(destination)}
                disabled={importing}
              >
                <Plus size={18} />
                Add books
              </button>
              <UpdateButton />
              <IconButton
                label="Settings"
                shortcut="⌘,"
                side="bottom"
                className="app-settings"
                onClick={showSettings}
              >
                <Settings size={20} />
              </IconButton>
            </div>
          </div>
          <div className="shelf-nav no-drag">
            <div className="shelf-tabs-holder">
              <div className="tab-window">
                {canScroll.left && (
                  <div className="tab-scroll-left">
                    <IconButton
                      label="Earlier folders"
                      onClick={() => tabs.current?.scrollBy({ left: -240, behavior: 'smooth' })}
                    >
                      <ChevronLeft size={16} />
                    </IconButton>
                  </div>
                )}
                <nav
                  aria-label="Folders"
                  className="shelf-tabs"
                  ref={tabs}
                  onScroll={edges}
                  onWheel={(e) => {
                    if (canScroll.left || canScroll.right) {
                      if (Math.abs(e.deltaY) > Math.abs(e.deltaX))
                        e.currentTarget.scrollLeft += e.deltaY
                    }
                  }}
                >
                  {folders.map((f) => (
                    <div
                      key={f.id}
                      data-folder-id={f.id}
                      data-drop-folder={f.id}
                      className={cx(
                        'folder-tab',
                        insert('folder', f.id),
                        dragFolder?.id === f.id && 'moving',
                        target === f.id && 'drop-target',
                        filter === f.id && 'chosen',
                      )}
                    >
                      <button
                        aria-pressed={filter === f.id}
                        className={cx('tab', filter === f.id && 'chosen')}
                        onPointerDown={(e) => begin(e, { kind: 'folder', id: f.id })}
                        onClick={() => chooseFilter(f.id)}
                        onContextMenu={(e) => {
                          e.preventDefault()
                          setDialog({ kind: 'folder', folder: f })
                        }}
                        title={f.name}
                      >
                        <FolderIcon size={24} color={f.color} />
                        <span className="ellipsis">{f.name}</span>
                      </button>
                      {filter === f.id && (
                        <IconButton
                          className="folder-more"
                          label={'Edit ' + f.name}
                          onClick={() => setDialog({ kind: 'folder', folder: f })}
                        >
                          <Ellipsis size={15} />
                        </IconButton>
                      )}
                    </div>
                  ))}
                </nav>
                {canScroll.right && (
                  <div className="tab-scroll-right">
                    <IconButton
                      label="More folders"
                      onClick={() => tabs.current?.scrollBy({ left: 240, behavior: 'smooth' })}
                    >
                      <ChevronRight size={16} />
                    </IconButton>
                  </div>
                )}
              </div>
              <Tip label="New folder" shortcut="⇧⌘N" side="bottom">
                <button
                  className={cx('tab new-folder', target === 'new' && 'drop-target')}
                  onClick={folderDialog}
                  data-drop-folder="new"
                  aria-label="New folder"
                >
                  <FolderPlus size={18} />
                  <span>New folder</span>
                </button>
              </Tip>
            </div>
            <span className="book-count">
              {visible.length} {visible.length === 1 ? 'book' : 'books'}
            </span>
            <ViewControls filter={filter} onFilter={chooseFilter} />
          </div>
        </div>
      </header>
      <div
        className="shelf-scroll"
        ref={scroll}
        onScroll={(e) => setScrolled(e.currentTarget.scrollTop > 1)}
        onClick={(e) => {
          if (!(e.target as Element).closest('.book-card,button')) clear()
        }}
      >
        <div className="shelf-inner">
          {(filter === 'loose' || filter === 'finished' || settings.sort !== 'manual') && (
            <div className="filter-subline">
              {['loose', 'finished'].includes(filter) && (
                <button onClick={() => chooseFilter('all')}>
                  {filter === 'loose' ? 'Not in a folder' : 'Finished'}
                  <X size={13} />
                </button>
              )}
              {settings.sort !== 'manual' && (
                <button onClick={() => configure({ sort: 'manual' })}>
                  <Settings2 size={14} />
                  {sorts[settings.sort]}
                  <X size={13} />
                </button>
              )}
            </div>
          )}
          {visible.length ? (
            <section
              className={cx(
                list ? 'book-list' : 'book-grid',
                !settings.showMetadata && !list && 'no-metadata',
              )}
              data-size={settings.bookSize}
              aria-label="Books"
            >
              {visible.map((book) => (
                <BookCard
                  key={book.id}
                  book={book}
                  selecting={!!selection.length}
                  selected={multiset.has(book.id)}
                  list={list}
                  showMetadata={settings.showMetadata}
                  folder={list && book.folder ? folderById.get(book.folder) : undefined}
                  actions={cardActions}
                  className={cx(
                    (book.id === dragBook?.id ||
                      (!!dragBook && multiset.has(dragBook.id) && multiset.has(book.id))) &&
                      'moving',
                    insert('book', book.id),
                  )}
                />
              ))}
            </section>
          ) : (
            <ShelfEmpty
              query={query}
              filter={filter}
              reset={() => {
                if (query) clearSearch()
                else chooseFilter('all')
              }}
            />
          )}
        </div>
      </div>
      {drag && (
        <div
          className="drag-preview"
          ref={preview}
          style={
            {
              transform:
                'translate3d(' +
                (point.current.x + 10) +
                'px,' +
                (point.current.y - 28) +
                'px,0) rotate(-6deg)',
            } as CSSProperties
          }
        >
          <DragPreview
            book={dragBook}
            folder={dragFolder}
            count={dragBook && multiset.has(dragBook.id) ? selection.length : 1}
            label={dropLabel}
          />
        </div>
      )}
      {!!selection.length && (
        <SelectionBar
          selected={selection}
          clear={clear}
          move={(id) => move(selection, id)}
          onDialog={setDialog}
        />
      )}
      {dialog && <Dialogs dialog={dialog} setDialog={setDialog} unselect={clear} />}
    </main>
  )
}
