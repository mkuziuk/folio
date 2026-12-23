import { useCallback, useEffect, useRef, useState, Component, memo } from 'react'
import type { ReactNode, Ref } from 'react'
import { Tooltip } from 'radix-ui'
import { AlertCircle, BookPlus, Check, Files, FolderPlus, RefreshCcw, X } from 'lucide-react'
import { appScaleRange, defaultSettings, errorMessage } from '../shared/model'
import type { Book, ImportResult, Library, LibraryAction, Settings } from '../shared/model'
import type { ImportMetadata } from '../shared/api'
import { appScale, reduceLibrary } from '../shared/library'
import { isMac } from './platform'
import { AppContext, type AlertInfo, type AppState } from './state'
import { Busy, Modal, overlayOpen, useCurrent, useMenu } from './components/UI'
import { SoftwareUpdate } from './components/Updates'
import { LibrarySync } from './components/LibrarySync'
import { UpdateCenter } from './components/UpdateCenter'
import { Preferences, Guide } from './components/Preferences'
import { Shelf, type ShelfActions } from './library/Shelf'
import Reader from './reader/Reader'
import { useRecentBook } from './reader/recentBook'

type Notice = AlertInfo & { id: number }
type ImportOptions = { folder?: string | null; open?: boolean; explicitFolder?: boolean }
type ImportJob = { controller: AbortController; stopping?: Promise<void> }
type Pending = { name: string; error?: string }
function Alerts({ notice, close }: { notice?: Notice; close: () => void }) {
  useEffect(() => {
    if (!notice) return
    const handle = window.setTimeout(close, notice.error ? 6500 : notice.action ? 4800 : 2400)
    return () => window.clearTimeout(handle)
  }, [notice, close])
  return (
    <div role="status" className="toast-region" aria-live="polite">
      {notice && (
        <div className="toast" key={notice.id}>
          {notice.error ? <AlertCircle size={16} /> : <Check size={16} />}
          <span>{notice.message}</span>
          {notice.action && (
            <button
              onClick={() => {
                close()
                notice.onAction?.()
              }}
            >
              {notice.action}
            </button>
          )}
          {notice.error && (
            <button className="toast-close" aria-label="Dismiss" onClick={close}>
              <X size={15} />
            </button>
          )}
        </div>
      )}
    </div>
  )
}
function useAppearance(settings: Settings | undefined, reading: boolean) {
  const [systemDark, setSystemDark] = useState(
    () => matchMedia('(prefers-color-scheme: dark)').matches,
  )
  useEffect(() => {
    const query = matchMedia('(prefers-color-scheme: dark)')
    const update = () => setSystemDark(query.matches)
    query.addEventListener('change', update)
    return () => query.removeEventListener('change', update)
  }, [])
  const appearance = settings?.appearance
  const dark = appearance === 'system' ? systemDark : appearance === 'dark'
  useEffect(() => {
    if (!appearance) return
    document.documentElement.dataset.dark = String(dark)
    window.rillo.setWindowAppearance(dark, reading)
  }, [appearance, dark, reading])
}

// Keep the scroll position and current library filter while reading, without
// rerendering a large hidden shelf after each turn of a page.
const ShelfHost = memo(
  function ShelfHost({
    value,
    actions,
    dropTarget,
  }: {
    value: AppState
    actions: Ref<ShelfActions>
    dropTarget?: string
  }) {
    return (
      <AppContext.Provider value={value}>
        <div className="shelf-host" hidden={!!value.opened}>
          <Shelf actions={actions} dropTarget={dropTarget} />
        </div>
      </AppContext.Provider>
    )
  },
  (prev, next) =>
    (!!prev.value.opened && !!next.value.opened) ||
    (prev.value.library === next.value.library &&
      prev.value.opened === next.value.opened &&
      prev.dropTarget === next.dropTarget &&
      prev.value.importing === next.value.importing),
)

function Application() {
  const [library, setLibrary] = useState<Library>()
  const [errorLoading, setErrorLoading] = useState('')
  const [openId, setOpenId] = useState('')
  const [modal, setModal] = useState<'settings' | 'help' | 'updates' | 'sync' | ''>('')
  const [notice, setNotice] = useState<Notice>()
  const [job, setJob] = useState('')
  const [problems, setProblems] = useState<Pending[]>([])
  const [dropTarget, setDropTarget] = useState<string>()
  const shelfActions = useRef<ShelfActions>(null)
  const noticeId = useRef(0)
  const libraryRef = useCurrent(library)
  const opened = library?.books.find((b) => b.id === openId)
  const recent = useRecentBook(library)
  useAppearance(library?.settings, !!opened)
  const alert = useCallback(
    (value: string | AlertInfo) =>
      setNotice({
        ...(typeof value === 'string' ? { message: value } : value),
        id: ++noticeId.current,
      }),
    [],
  )
  const dismiss = useCallback(() => setNotice(undefined), [])
  const showUpdates = useCallback(() => {
    dismiss()
    setModal('updates')
  }, [dismiss])
  const error = useCallback(
    (e: unknown) => alert({ message: errorMessage(e), error: true }),
    [alert],
  )
  const closeBook = useCallback(() => {
    window.rillo.syncReading('')
    setOpenId('')
    dismiss()
  }, [dismiss])
  const openBook = useCallback(
    (book: Book) => {
      window.rillo.syncReading(book.id)
      setOpenId(book.id)
      setModal('')
      dismiss()
    },
    [dismiss],
  )

  const replace = useCallback(
    (value: Library) => {
      libraryRef.current = value
      setLibrary(value)
    },
    [libraryRef],
  )
  const update = useCallback(
    async (action: LibraryAction) => {
      try {
        const changed = reduceLibrary(libraryRef.current!, action)
        replace(changed)
        await window.rillo.update(action)
        return changed
      } catch (e) {
        error(e)
        const reloaded = await window.rillo.library()
        replace(reloaded)
        return reloaded
      }
    },
    [replace, libraryRef, error],
  )
  const configure = useCallback(
    (settings: Partial<Settings>) => {
      void update({ type: 'settings', settings })
    },
    [update],
  )

  const queue = useRef(Promise.resolve())
  useEffect(() => {
    let live = true
    async function refresh() {
      // An optimistic shelf edit can happen while the main process returns
      // its copy. In that case fetch again after the edit reaches storage.
      while (live) {
        const shown = libraryRef.current
        const latest = await window.rillo.library()
        if (shown !== libraryRef.current) continue
        if (live) replace(latest)
        break
      }
    }
    const unsubscribe = window.rillo.onSyncApplied(() => {
      void refresh().catch(error)
    })
    window.rillo.syncReading('')
    return () => {
      live = false
      unsubscribe()
    }
  }, [replace, error, libraryRef])
  useEffect(() => {
    let previous = ''
    let conflicts = 0
    return window.rillo.onSyncStatus((state) => {
      const problem = state.problem ?? ''
      if (problem && previous !== problem && state.provider && !overlayOpen())
        alert({
          message: 'Library sync needs attention.',
          action: 'View',
          error: true,
          onAction: () => setModal('sync'),
        })
      if (state.conflicts && state.conflicts !== conflicts && !overlayOpen())
        alert({
          message: 'Sync kept both versions of a conflicting edit.',
          action: 'View',
          onAction: () => setModal('sync'),
        })
      conflicts = state.conflicts ?? 0
      if (state.phase !== 'syncing') previous = problem
    })
  }, [alert])
  const activeJob = useRef<ImportJob | null>(null)
  function stopImport() {
    const active = activeJob.current
    if (!active || active.controller.signal.aborted) return
    active.controller.abort()
    setJob('Stopping…')
    active.stopping = window.rillo.cancelImport().catch(error)
  }
  useEffect(
    () =>
      window.rillo.onImportProgress((count) => {
        const active = activeJob.current
        if (active && !active.controller.signal.aborted && count > 1)
          setJob('Preparing file ' + count + '…')
      }),
    [],
  )
  const enqueue = useCallback(
    (load: () => Promise<ImportResult[]>, options: ImportOptions = {}) => {
      queue.current = queue.current
        .then(async () => {
          const active: ImportJob = { controller: new AbortController() }
          activeJob.current = active
          const { signal } = active.controller
          setJob('Adding books…')
          const items = await load()
          if (!items.length || signal.aborted) {
            if (signal.aborted) {
              await active.stopping
              alert('Import stopped')
            }
            return
          }
          const { readMetadata } = await import('./books')
          const added: Book[] = [],
            duplicates: Book[] = [],
            failed: Pending[] = []
          const pending: (ImportMetadata & { name: string })[] = []
          const repeated: string[] = []
          let size = 0,
            lastCommit = performance.now()
          const flush = async () => {
            if (!pending.length) return
            const batch = pending.splice(0)
            const saved = await window.rillo.finishImports(batch, options.folder ?? null)
            const newBooks: Book[] = []
            for (const [index, result] of saved.entries()) {
              if ('book' in result) newBooks.push(result.book)
              else {
                await window.rillo.abandon(batch[index].id)
                failed.push({ name: batch[index].name, error: result.error })
              }
            }
            added.push(...newBooks)
            const current = libraryRef.current
            if (current && newBooks.length)
              replace({ ...current, books: [...newBooks.reverse(), ...current.books] })
            size = 0
            lastCommit = performance.now()
          }
          for (const [index, item] of items.entries()) {
            if (signal.aborted) break
            if (item.error) failed.push(item)
            else if (item.duplicate) duplicates.push(item.duplicate)
            else if (item.pendingId) repeated.push(item.pendingId)
            else if (item.info) {
              if (index === 0 || !pending.length || performance.now() - lastCommit > 100) {
                setJob(
                  items.length === 1
                    ? 'Reading ' + item.name
                    : 'Adding book ' + (index + 1) + ' of ' + items.length,
                )
              }
              try {
                const metadata = await readMetadata(item.info, signal)
                if (signal.aborted) break
                pending.push({ id: item.info.id, metadata, name: item.name })
                size += metadata.cover?.length ?? 0
              } catch (e) {
                if (signal.aborted) break
                await window.rillo.abandon(item.info.id)
                failed.push({ name: item.name, error: errorMessage(e) })
              }
            }
            if (
              !signal.aborted &&
              (pending.length >= 24 ||
                size >= 4 * 1024 * 1024 ||
                performance.now() - lastCommit > 130)
            )
              await flush()
          }
          if (!signal.aborted) await flush()
          if (signal.aborted) {
            await active.stopping
            alert(
              'Import stopped' +
                (added.length
                  ? ' · Kept ' + added.length + (added.length === 1 ? ' book' : ' books')
                  : ''),
            )
            return
          }
          if (repeated.length) {
            const byId = new Map(libraryRef.current?.books.map((book) => [book.id, book]))
            for (const id of repeated) {
              const existing = byId.get(id)
              if (existing) duplicates.push(existing)
            }
          }
          if (failed.length) setProblems((prev) => [...prev, ...failed])
          const target = options.folder
          if (target === 'new' || target === 'favorites') {
            const ids = [...new Set([...added, ...duplicates].map((b) => b.id))]
            if (ids.length) {
              shelfActions.current?.move(ids, target)
              return
            }
          } else if (
            target &&
            options.explicitFolder &&
            duplicates.some((b) => b.folder !== target)
          ) {
            shelfActions.current?.move(
              duplicates.filter((b) => b.folder !== target).map((b) => b.id),
              target,
            )
            return
          }
          const single = items.length === 1 ? (added[0] ?? duplicates[0]) : undefined
          if (options.open && single) {
            openBook(single)
            return
          }
          if (single) {
            const name = single.title.length > 48 ? single.title.slice(0, 48) + '…' : single.title
            alert({
              message: added.length
                ? 'Added “' + name + '”'
                : '“' + name + '” is already in your library',
              action: 'Open',
              onAction: () => openBook(single),
            })
          } else if (added.length || duplicates.length)
            alert(
              [
                added.length && 'Added ' + added.length + (added.length > 1 ? ' books' : ' book'),
                duplicates.length && duplicates.length + ' already in your library',
              ]
                .filter(Boolean)
                .join(' · '),
            )
        })
        .catch(async (e) => {
          await window.rillo.cancelImport().catch(error)
          error(e)
        })
        .finally(() => {
          activeJob.current = null
          setJob('')
        })
    },
    [alert, error, openBook, libraryRef, replace],
  )
  const addBooks = useCallback(
    (folder?: string | null, directory = false) =>
      enqueue(() => window.rillo.choose(directory), { folder }),
    [enqueue],
  )

  useEffect(() => {
    const remove = window.rillo.onFiles(() =>
      enqueue(() => window.rillo.takeIncoming(), { open: true }),
    )
    window.rillo
      .library()
      .then((value) => {
        replace(value)
        window.rillo.ready()
      })
      .catch((e) => setErrorLoading(errorMessage(e)))
    return remove
  }, [enqueue, replace])
  const changeScale = useCallback(
    (direction: number) => {
      const current = libraryRef.current?.settings.appScale
      if (current === undefined) return
      const next =
        direction === 0
          ? defaultSettings.appScale
          : appScale(current + direction * appScaleRange.step)
      if (next !== current) configure({ appScale: next })
    },
    [configure, libraryRef],
  )
  useEffect(() => {
    // Capture before editors and dialogs, including shifted + and keypad keys.
    const key = (event: KeyboardEvent) => {
      if (event.isComposing || event.altKey || !(event.ctrlKey || (isMac && event.metaKey))) return
      if (event.key === '+' || event.key === '=') changeScale(1)
      else if (event.key === '-') changeScale(-1)
      else if (event.key === '0') changeScale(0)
      else return
      event.preventDefault()
      event.stopPropagation()
    }
    window.addEventListener('keydown', key, true)
    return () => window.removeEventListener('keydown', key, true)
  }, [changeScale])
  useMenu((cmd) => {
    if (cmd === 'increaseScale') return changeScale(1)
    if (cmd === 'decreaseScale') return changeScale(-1)
    if (cmd === 'resetScale') return changeScale(0)
    if (overlayOpen()) return
    if (cmd === 'settings') setModal('settings')
    if (cmd === 'updates') showUpdates()
    if (cmd === 'help') setModal('help')
    if (cmd === 'library') closeBook()
    if (cmd === 'import' || cmd === 'importDirectory')
      addBooks(openId ? null : shelfActions.current?.destination, cmd === 'importDirectory')
  })
  useEffect(() => {
    document.title = opened ? opened.title + ' — Rillo' : 'Rillo'
  }, [opened?.title])

  function dropZone(target: EventTarget | null) {
    const folder =
      target instanceof Element
        ? target.closest<HTMLElement>('[data-drop-folder]')?.dataset.dropFolder
        : undefined
    return folder ?? (opened ? 'all' : (shelfActions.current?.destination ?? 'all'))
  }

  if (errorLoading) return <Failure error={errorLoading} />
  if (!library)
    return (
      <div className="loading-view">
        <Busy />
      </div>
    )
  const dropName =
    dropTarget === 'new'
      ? 'a new folder'
      : dropTarget === 'favorites'
        ? 'Favorites'
        : library.folders.find((f) => f.id === dropTarget)?.name
  const value: AppState = {
    library,
    opened,
    update,
    configure,
    replace,
    openBook,
    closeBook,
    addBooks,
    importing: !!job,
    showSettings: () => setModal('settings'),
    showSync: () => setModal('sync'),
    showHelp: () => setModal('help'),
    alert,
    error,
  }
  return (
    <AppContext.Provider value={value}>
      <UpdateCenter visible={modal === 'updates'} show={showUpdates}>
        <Tooltip.Provider delayDuration={550} skipDelayDuration={180}>
          <div
            className="app"
            onDragOver={(e) => {
              if (e.dataTransfer.types.includes('Files')) {
                e.preventDefault()
                e.dataTransfer.dropEffect = 'copy'
                setDropTarget(
                  e.target instanceof Element && e.target.closest('.chat-pane')
                    ? undefined
                    : dropZone(e.target),
                )
              }
            }}
            onDragLeave={(e) => {
              if (!e.relatedTarget) setDropTarget(undefined)
            }}
            onDrop={(e) => {
              setDropTarget(undefined)
              if (e.target instanceof Element && e.target.closest('.chat-pane')) {
                e.preventDefault()
                return
              }
              e.preventDefault()
              const files = Array.from(e.dataTransfer.files)
              if (!files.length) return
              const folder = dropZone(e.target)
              enqueue(() => window.rillo.drop(files), {
                folder: folder === 'all' ? null : folder,
                explicitFolder:
                  e.target instanceof Element && !!e.target.closest('[data-drop-folder]'),
              })
            }}
          >
            <ShelfHost value={value} actions={shelfActions} dropTarget={dropTarget} />
            {opened && (
              <ReaderBoundary key={opened.id} close={closeBook}>
                <Reader book={opened} recent={recent} />
              </ReaderBoundary>
            )}
            {dropTarget && (
              <div className="file-drop">
                <div className="drop-label">
                  {dropName ? <FolderPlus /> : <BookPlus />} Add to {dropName ?? 'Library'}
                </div>
              </div>
            )}
            {job && (
              <div className="import-job">
                <Busy />
                <span className="ellipsis">{job}</span>
                <button
                  type="button"
                  className="text-btn"
                  aria-label="Stop import"
                  disabled={activeJob.current?.controller.signal.aborted}
                  onClick={stopImport}
                >
                  Stop
                </button>
              </div>
            )}
            {modal === 'updates' && <SoftwareUpdate onClose={() => setModal('')} />}
            {modal === 'sync' && <LibrarySync onClose={() => setModal('')} />}
            {modal === 'settings' && (
              <Preferences
                onSync={() => setModal('sync')}
                onUpdate={showUpdates}
                onClose={() => setModal('')}
                onGuide={() => setModal('help')}
              />
            )}
            {modal === 'help' && <Guide onClose={() => setModal('')} />}
            {!!problems.length && (
              <Modal
                title="Some files couldn’t be opened"
                onClose={() => setProblems([])}
                className="import-error"
              >
                <div>
                  {problems.map((p, i) => (
                    <div className="setting-row" key={i}>
                      <Files size={19} />
                      <div className="grow">
                        <div>{p.name}</div>
                        <p>{p.error}</p>
                      </div>
                    </div>
                  ))}
                </div>
                <div className="actions">
                  <button className="btn primary" onClick={() => setProblems([])}>
                    Done
                  </button>
                </div>
              </Modal>
            )}
            <Alerts notice={notice} close={dismiss} />
          </div>
        </Tooltip.Provider>
      </UpdateCenter>
    </AppContext.Provider>
  )
}
function Failure({ error, onClose }: { error: string; onClose?: () => void }) {
  return (
    <div className="loading-view failure">
      <AlertCircle size={28} />
      <h2>{onClose ? 'This book couldn’t be opened' : 'Rillo couldn’t start'}</h2>
      <p>{error}</p>
      <button className="btn primary" onClick={onClose ?? (() => location.reload())}>
        <RefreshCcw size={15} />
        {onClose ? 'Back to library' : 'Try again'}
      </button>
    </div>
  )
}
class ReaderBoundary extends Component<
  { children: ReactNode; close?: () => void },
  { error: string }
> {
  state = { error: '' }
  static getDerivedStateFromError(e: unknown) {
    return { error: errorMessage(e) }
  }
  render() {
    return this.state.error ? (
      <Failure error={this.state.error} onClose={this.props.close} />
    ) : (
      this.props.children
    )
  }
}
export function App() {
  return (
    <ReaderBoundary>
      <Application />
    </ReaderBoundary>
  )
}
