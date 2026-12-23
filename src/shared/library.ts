import {
  type Book,
  type Library,
  type LibraryAction,
  type Settings,
  appScaleRange,
  chatFontRange,
  clamp,
  defaultSettings,
  clean,
} from './model'

export function appScale(value?: number) {
  const { min, max, step } = appScaleRange
  return typeof value === 'number' && Number.isFinite(value)
    ? clamp(Math.round(value / step) * step, min, max)
    : defaultSettings.appScale
}

function chatFontSize(value?: number) {
  return typeof value === 'number' && Number.isFinite(value)
    ? clamp(Math.round(value), chatFontRange.min, chatFontRange.max)
    : defaultSettings.chatFontSize
}

// The old global default was false. Only a choice on the book should allow spoilers.
function appSettings(saved: Partial<Settings> & { preventSpoilers?: boolean }) {
  const { preventSpoilers: _, ...settings } = saved
  return settings
}

export function restoreSettings(settings?: Partial<Settings>): Settings {
  return {
    ...defaultSettings,
    ...appSettings(settings ?? {}),
    appScale: appScale(settings?.appScale),
    tabletWriting: settings?.tabletWriting === true,
    checkForUpdates: settings?.checkForUpdates ?? defaultSettings.checkForUpdates,
    chatFontSize: chatFontSize(settings?.chatFontSize),
    reader: { ...defaultSettings.reader, ...settings?.reader },
    chat: { ...defaultSettings.chat, ...settings?.chat },
  }
}
function order<T extends { id: string }>(values: T[], ids: string[]) {
  const rank = new Map(ids.map((id, i) => [id, i]))
  return [...values].sort((a, b) => (rank.get(a.id) ?? Infinity) - (rank.get(b.id) ?? Infinity))
}

export function reduceLibrary(library: Library, action: LibraryAction): Library {
  const { books, folders, settings } = library
  switch (action.type) {
    case 'settings': {
      const next = { ...settings, ...appSettings(action.settings) }
      next.appScale = appScale(next.appScale)
      next.chatFontSize = chatFontSize(next.chatFontSize)
      return { ...library, settings: next }
    }
    case 'add':
      return books.some((b) => b.id === action.book.id)
        ? library
        : { ...library, books: [action.book, ...books] }
    case 'remove':
      return { ...library, books: books.filter((b) => !action.ids.includes(b.id)) }
    case 'folder': {
      const updated = { ...action.folder, name: clean(action.folder.name).slice(0, 80) }
      if (!updated.name) throw new Error('Please enter a folder name.')
      if (
        folders.some(
          (f) =>
            f.id !== updated.id && f.name.toLocaleLowerCase() === updated.name.toLocaleLowerCase(),
        )
      )
        throw new Error('There’s already a folder with that name.')
      return {
        ...library,
        folders: folders.some((f) => f.id === updated.id)
          ? folders.map((f) => (f.id === updated.id ? updated : f))
          : [...folders, updated],
      }
    }
    case 'deleteFolder':
      return {
        ...library,
        settings:
          settings.shelf?.filter === action.id ? { ...settings, shelf: undefined } : settings,
        folders: folders.filter((f) => f.id !== action.id),
        books: books.map((b) => (b.folder === action.id ? { ...b, folder: null } : b)),
      }
    case 'orderFolders':
      return { ...library, folders: order(folders, action.ids) }
    case 'move':
      if (action.folder && !folders.some((f) => f.id === action.folder))
        throw new Error('That folder no longer exists.')
      return {
        ...library,
        books: books.map((b) => (action.ids.includes(b.id) ? { ...b, folder: action.folder } : b)),
      }
    case 'reorder':
      return {
        ...library,
        books: order(books, action.ids),
        settings: { ...settings, sort: 'manual' },
      }
    case 'edit':
      return {
        ...library,
        books: books.map((b) => (action.ids.includes(b.id) ? { ...b, ...action.changes } : b)),
      }
  }
}
export function sortBooks(books: Book[], order: Settings['sort']) {
  if (order === 'manual') return books
  const compare = new Intl.Collator(undefined, { numeric: true, sensitivity: 'base' }).compare
  return [...books].sort((a, b) => {
    switch (order) {
      case 'recent':
        return b.opened - a.opened
      case 'added':
        return b.added - a.added
      case 'title':
        return compare(a.title, b.title)
      case 'author':
        return compare(a.author || '\uffff', b.author || '\uffff') || compare(a.title, b.title)
      case 'progress':
        return progress(b) - progress(a)
    }
  })
}
export function progress(book: Book) {
  return book.finished ? 1 : (book.position?.fraction ?? 0)
}
export function percent(book: Book) {
  if (book.finished) return 'Finished'
  return Math.min(99, Math.max(1, Math.round(progress(book) * 100))) + '%'
}
export function reorderInScope(
  all: string[],
  visible: string[],
  moved: string[],
  target: string,
  after: boolean,
) {
  if (moved.includes(target) || !visible.includes(target)) return all
  const remaining = visible.filter((id) => !moved.includes(id))
  const index = remaining.indexOf(target) + (after ? 1 : 0)
  remaining.splice(index, 0, ...visible.filter((id) => moved.includes(id)))
  const keys = new Set(visible)
  let current = 0
  return all.map((id) => (keys.has(id) ? remaining[current++] : id))
}
