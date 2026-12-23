import { useRef, useState } from 'react'
import { Check, Trash2 } from 'lucide-react'
import type { Book, Folder } from '../../shared/model'
import { clean, folderColors } from '../../shared/model'
import { Confirm, FolderIcon, IconButton, Modal, Tip } from '../components/UI'
import { useApp } from '../state'
import { Cover } from './Cover'

export type ShelfDialog =
  | { kind: 'folder'; folder?: Folder; move?: string[] }
  | { kind: 'edit'; book: Book }
  | { kind: 'remove'; ids: string[] }
  | { kind: 'deleteFolder'; folder: Folder }

function EditFolder({
  folder,
  move,
  close,
  setDialog,
}: {
  folder?: Folder
  move?: string[]
  close: () => void
  setDialog: (dialog: ShelfDialog) => void
}) {
  const {
    library: { folders },
    update,
    alert,
  } = useApp()
  const [name, setName] = useState(folder?.name ?? '')
  const [color, setColor] = useState(
    folder?.color ?? folderColors[folders.length % folderColors.length],
  )
  const input = useRef<HTMLInputElement>(null)
  const duplicate = folders.some(
    (f) => f.id !== folder?.id && f.name.toLocaleLowerCase() === clean(name).toLocaleLowerCase(),
  )
  async function save() {
    if (!clean(name) || duplicate) return
    const id = folder?.id ?? crypto.randomUUID()
    await update({ type: 'folder', folder: { id, color, name: clean(name) } })
    if (move?.length) {
      await update({ type: 'move', ids: move, folder: id })
      alert('Moved to ' + clean(name))
    }
    close()
  }
  return (
    <Modal
      title={folder ? 'Edit folder' : 'New folder'}
      initial={input}
      onClose={close}
      className="folder-dialog"
    >
      <form
        onSubmit={(e) => {
          e.preventDefault()
          void save()
        }}
      >
        <div className="row folder-name">
          <FolderIcon size={42} color={color} />
          <input
            ref={input}
            className="field"
            placeholder="Folder name"
            aria-label="Folder name"
            value={name}
            onChange={(e) => setName(e.target.value)}
            autoComplete="off"
            maxLength={70}
          />
        </div>
        {duplicate && <div className="error-text">A folder with this name already exists.</div>}
        <div className="swatch-row">
          {folderColors.map((c) => (
            <Tip label={c[0].toUpperCase() + c.slice(1)} key={c}>
              <button
                type="button"
                className="swatch"
                aria-label={c}
                aria-pressed={c === color}
                onClick={() => setColor(c)}
                style={{ backgroundColor: 'var(--folder-' + c + ')' }}
              >
                {color === c && <Check size={16} color="white" />}
              </button>
            </Tip>
          ))}
        </div>
        <div className="actions">
          {folder && (
            <>
              <IconButton
                label="Delete folder"
                className="remove-folder"
                onClick={() => setDialog({ kind: 'deleteFolder', folder })}
              >
                <Trash2 size={17} />
              </IconButton>
              <span className="grow" />
            </>
          )}
          <button type="button" className="btn toned" onClick={close}>
            Cancel
          </button>
          <button type="submit" className="btn primary" disabled={!clean(name) || duplicate}>
            {folder ? 'Save' : move ? 'Create & Move' : 'Create Folder'}
          </button>
        </div>
      </form>
    </Modal>
  )
}

function EditBook({ book, close }: { book: Book; close: () => void }) {
  const { replace, error, library } = useApp()
  const current = library.books.find((b) => b.id === book.id) ?? book
  const [preview, setPreview] = useState<string>()
  const [saving, setSaving] = useState(false)
  const [title, setTitle] = useState(book.title)
  const [author, setAuthor] = useState(book.author)
  const input = useRef<HTMLInputElement>(null)
  async function save() {
    if (!clean(title) || saving) return
    setSaving(true)
    try {
      replace(await window.rillo.editDetails(book.id, { title, author, cover: preview }))
      close()
    } catch (e) {
      setSaving(false)
      error(e)
    }
  }
  return (
    <Modal title="Book details" onClose={close} initial={input} className="book-dialog">
      <form
        onSubmit={(e) => {
          e.preventDefault()
          void save()
        }}
      >
        <div className="book-form">
          <div className="book-form-cover">
            <Cover book={{ ...current, title, author }} preview={preview} />
            <button
              type="button"
              className="text-btn"
              onClick={() =>
                window.rillo
                  .chooseCover()
                  .then((data) => {
                    if (data) setPreview(data)
                  })
                  .catch(error)
              }
            >
              Change cover
            </button>
          </div>
          <div className="grow">
            <div className="field-group">
              <label htmlFor="book-title" className="field-label">
                Title
              </label>
              <input
                id="book-title"
                ref={input}
                className="field"
                value={title}
                onChange={(e) => setTitle(e.target.value)}
                maxLength={600}
              />
            </div>
            <div className="field-group">
              <label htmlFor="book-author" className="field-label">
                Author
              </label>
              <input
                id="book-author"
                className="field"
                value={author}
                onChange={(e) => setAuthor(e.target.value)}
                maxLength={500}
              />
            </div>
            <div className="book-info">
              {book.extension.toUpperCase()} ·{' '}
              {book.size >= 1048576
                ? (book.size / 1048576).toFixed(1) + ' MB'
                : Math.max(1, Math.round(book.size / 1024)) + ' KB'}
            </div>
          </div>
        </div>
        <div className="actions">
          <button type="button" className="btn toned" onClick={close}>
            Cancel
          </button>
          <button type="submit" className="btn primary" disabled={!clean(title) || saving}>
            Save
          </button>
        </div>
      </form>
    </Modal>
  )
}

export function Dialogs({
  dialog,
  setDialog,
  unselect,
}: {
  dialog: ShelfDialog
  setDialog: (dialog?: ShelfDialog) => void
  unselect: () => void
}) {
  const { library, update, alert } = useApp()
  const close = () => setDialog()
  switch (dialog.kind) {
    case 'folder':
      return <EditFolder {...dialog} setDialog={setDialog} close={close} />
    case 'edit':
      return <EditBook book={dialog.book} close={close} />
    case 'deleteFolder':
      return (
        <Confirm
          title={'Delete “' + dialog.folder.name + '”?'}
          description="The books in this folder will stay in All books, along with their notes and conversations."
          ok="Delete Folder"
          danger
          onClose={close}
          onConfirm={() => {
            void update({ type: 'deleteFolder', id: dialog.folder.id })
            alert('Folder deleted')
          }}
        />
      )
    case 'remove': {
      const one = dialog.ids.length === 1
      const book = one && library.books.find((b) => b.id === dialog.ids[0])
      return (
        <Confirm
          title={
            one && book ? 'Remove “' + book.title + '”?' : 'Remove ' + dialog.ids.length + ' books?'
          }
          description={
            one
              ? 'Rillo will remove its copy, highlights, and conversations. The original file will stay in place.'
              : 'Rillo will remove its copies, highlights, and conversations. The original files will stay in place.'
          }
          danger
          ok="Remove"
          onClose={close}
          onConfirm={() => {
            void update({ type: 'remove', ids: dialog.ids })
            unselect()
            alert(one ? 'Book removed' : 'Books removed')
          }}
        />
      )
    }
  }
}
