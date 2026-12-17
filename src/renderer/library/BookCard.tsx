import { memo, useState } from 'react'
import type { MouseEvent, PointerEvent, RefObject } from 'react'
import {
  BookOpen,
  Check,
  CheckCheck,
  CircleCheck,
  Download,
  Ellipsis,
  FolderInput,
  FolderPlus,
  Heart,
  LibraryBig,
  PenLine,
  RotateCcw,
  SquareCheck,
  Trash2,
  X,
} from 'lucide-react'
import type { Book, Folder } from '../../shared/model'
import type { DragSubject } from './Drag'
import { percent, progress } from '../../shared/library'
import { cx, Divider, FolderIcon, IconButton, Menu, MenuItem, SubMenu } from '../components/UI'
import { useApp, type AppState } from '../state'
import { Cover } from './Cover'
import type { ShelfDialog } from './Dialogs'

type CardActions = Pick<AppState, 'openBook' | 'error' | 'update'> & {
  setDialog: (value: ShelfDialog) => void
  move: (ids: string[], to: string | null) => void
  choose: (id: string, range?: boolean) => void
  begin: (e: PointerEvent, source: DragSubject) => void
  clear: () => void
}
interface CardProps {
  book: Book
  selected: boolean
  selecting: boolean
  className?: string
  list: boolean
  showMetadata: boolean
  folder?: Folder
  actions: RefObject<CardActions>
}
function MoveItems({
  id,
  move,
  newFolder,
}: {
  id?: string | null
  move: (folder: string | null) => void
  newFolder: () => void
}) {
  const { library } = useApp()
  return (
    <>
      <MenuItem icon={<LibraryBig size={16} />} checked={id === null} onClick={() => move(null)}>
        No folder
      </MenuItem>
      {library.folders.map((f) => (
        <MenuItem
          key={f.id}
          icon={<FolderIcon size={16} color={f.color} />}
          checked={id === f.id}
          onClick={() => move(f.id)}
        >
          {f.name}
        </MenuItem>
      ))}
      <Divider />
      <MenuItem icon={<FolderPlus size={16} />} onClick={newFolder}>
        New folder…
      </MenuItem>
    </>
  )
}

// A shelf can contain thousands of titles. Only redraw a card when its
// visible data changes, and mount the dropdown only while the menu is open.
export const BookCard = memo(function BookCard({
  book,
  selected,
  selecting,
  className,
  list,
  showMetadata,
  folder,
  actions,
}: CardProps) {
  const [menu, setMenu] = useState(false)
  const onToggle = (range?: boolean) => actions.current.choose(book.id, range)
  const onMove = (to: string | null) => actions.current.move([book.id], to)
  const onDialog = (dialog: ShelfDialog) => actions.current.setDialog(dialog)
  const edit = (changes: Partial<Pick<Book, 'finished' | 'favorite' | 'position' | 'opened'>>) =>
    void actions.current.update({ type: 'edit', ids: [book.id], changes })
  function activate(event: MouseEvent) {
    if (event.shiftKey || event.metaKey || event.ctrlKey || selecting) onToggle(event.shiftKey)
    else actions.current.openBook(book)
  }
  function context(e: MouseEvent) {
    e.preventDefault()
    actions.current.clear()
    setMenu(true)
  }
  const trigger = (
    <IconButton
      className="book-more small"
      tip={false}
      aria-haspopup="menu"
      aria-expanded={menu}
      label={'Options for ' + book.title}
      onClick={menu ? undefined : () => setMenu(true)}
      onKeyDown={
        menu
          ? undefined
          : (e) => {
              if (e.key === 'ArrowDown') {
                e.preventDefault()
                e.stopPropagation()
                setMenu(true)
              }
            }
      }
    >
      <Ellipsis size={18} />
    </IconButton>
  )
  const action = !menu ? (
    trigger
  ) : (
    <Menu open={menu} onOpenChange={setMenu} trigger={trigger} label="Book options">
      <MenuItem icon={<BookOpen size={16} />} onClick={() => actions.current.openBook(book)}>
        Open book
      </MenuItem>
      <MenuItem icon={<PenLine size={16} />} onClick={() => onDialog({ kind: 'edit', book })}>
        Book details…
      </MenuItem>
      <MenuItem
        icon={<Heart size={16} fill={book.favorite ? 'currentColor' : 'none'} />}
        onClick={() => edit({ favorite: !book.favorite })}
      >
        {book.favorite ? 'Remove from Favorites' : 'Add to Favorites'}
      </MenuItem>
      <SubMenu icon={<FolderInput size={16} />} label="Move to">
        <MoveItems
          id={book.folder}
          move={onMove}
          newFolder={() => onDialog({ kind: 'folder', move: [book.id] })}
        />
      </SubMenu>
      <Divider />
      <MenuItem icon={<CircleCheck size={16} />} onClick={() => edit({ finished: !book.finished })}>
        {book.finished ? 'Mark as unfinished' : 'Mark as finished'}
      </MenuItem>
      {(book.opened > 0 || book.finished) && (
        <MenuItem
          icon={<RotateCcw size={16} />}
          onClick={() => edit({ position: undefined, opened: 0, finished: false })}
        >
          Reset progress
        </MenuItem>
      )}
      <MenuItem icon={<SquareCheck size={16} />} onClick={() => onToggle()}>
        {selected ? 'Deselect' : 'Select'}
      </MenuItem>
      <MenuItem
        icon={<Download size={16} />}
        onClick={() => void window.folio.exportOriginal(book.id).catch(actions.current.error)}
      >
        Save a copy…
      </MenuItem>
      <Divider />
      <MenuItem
        icon={<Trash2 size={16} />}
        danger
        onClick={() => onDialog({ kind: 'remove', ids: [book.id] })}
      >
        Remove from library…
      </MenuItem>
    </Menu>
  )
  const label = book.finished || book.opened ? percent(book) : ''
  return (
    <article
      className={cx(
        'book-card',
        list && 'book-row',
        selected && 'selected',
        menu && 'menu-open',
        className,
      )}
      data-book-id={book.id}
      onContextMenu={context}
    >
      <button
        className="book-hit"
        type="button"
        onPointerDown={(e) => actions.current.begin(e, { kind: 'book', id: book.id })}
        onClick={activate}
        aria-label={(selecting ? 'Select ' : 'Open ') + book.title}
        aria-pressed={selecting ? selected : undefined}
      >
        <div className="cover-wrap">
          <Cover book={book} />
          {book.favorite && !selecting && !list && (
            <span className="favorite-flag" aria-label="Favorite">
              <Heart size={12} fill="currentColor" />
            </span>
          )}
          {selecting && <span className="select-disc">{selected && <Check size={15} />}</span>}
          {book.opened > 0 && !book.finished && !list && (
            <div className="progress-rule">
              <i style={{ width: Math.max(1, progress(book) * 100) + '%' }} />
            </div>
          )}
        </div>
        {(showMetadata || list) && (
          <div className="book-name">
            <span className="book-title ellipsis" title={book.title}>
              {book.title}
            </span>
            <span className="book-author ellipsis" title={book.author}>
              {book.author || book.extension.toUpperCase()}
              {!list && label && <span className="book-percent"> · {label}</span>}
            </span>
          </div>
        )}
        {list && (
          <>
            <span className="format-badge">{book.extension.toUpperCase()}</span>
            <div className="book-folder">
              {folder && (
                <>
                  <FolderIcon size={15} color={folder.color} />
                  <span className="ellipsis">{folder.name}</span>
                </>
              )}
            </div>
            <div className="book-status">
              {book.favorite && <Heart color="var(--accent)" size={15} fill="currentColor" />}
              {book.finished && <CheckCheck size={15} />}
              {label || 'Unread'}
            </div>
          </>
        )}
      </button>
      {action}
    </article>
  )
})

export function SelectionBar({
  selected,
  clear,
  move,
  onDialog,
}: {
  selected: string[]
  clear: () => void
  move: (id: string | null) => void
  onDialog: (d: ShelfDialog) => void
}) {
  const { update, library } = useApp()
  const favorite = library.books.filter((b) => selected.includes(b.id)).every((b) => b.favorite)
  return (
    <div className="panel selection-bar">
      <span>{selected.length} selected</span>
      <i />
      <Menu
        side="top"
        align="center"
        trigger={
          <button className="btn">
            <FolderInput size={17} />
            Move
          </button>
        }
      >
        <MoveItems
          move={move}
          newFolder={() => {
            onDialog({ kind: 'folder', move: selected })
            clear()
          }}
        />
      </Menu>
      <IconButton
        label={favorite ? 'Remove from Favorites' : 'Add to Favorites'}
        onClick={() => {
          void update({ type: 'edit', ids: selected, changes: { favorite: !favorite } })
          clear()
        }}
      >
        <Heart fill={favorite ? 'currentColor' : 'none'} size={17} />
      </IconButton>
      <IconButton
        label="Remove from library"
        onClick={() => onDialog({ kind: 'remove', ids: selected })}
      >
        <Trash2 size={17} />
      </IconButton>
      <i />
      <IconButton label="Cancel selection" onClick={clear}>
        <X size={17} />
      </IconButton>
    </div>
  )
}
