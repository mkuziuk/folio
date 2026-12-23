import { DatabaseSync } from 'node:sqlite'
import { createHash, randomBytes, randomUUID } from 'node:crypto'
import { basename, join, resolve } from 'node:path'
import { createReadStream, existsSync, mkdirSync, readFileSync, renameSync, rmSync } from 'node:fs'
import { copyFile, mkdir, readdir, rename, rm, stat, writeFile } from 'node:fs/promises'
import { execFile } from 'node:child_process'
import { promisify } from 'node:util'
import { checkCanvas, rasterImage, validWidths, type CanvasItem } from '../shared/canvas'
import { readTools } from '../shared/tablet'
import {
  clean,
  defaultSettings,
  errorMessage,
  extensionOf,
  identify,
  navigationTabs,
  titleFromName,
} from '../shared/model'
import type {
  Book,
  Chat,
  ChatDraft,
  Clip,
  FileInfo,
  Folder,
  ImportResult,
  Library,
  LibraryAction,
  Mark,
  Message,
  Meta,
  OCRLine,
} from '../shared/model'
import { reduceLibrary, restoreSettings } from '../shared/library'
import type { ImportMetadata, ImportOutcome } from '../shared/api'
import { unpackCollection } from './bundle'
import { packEpub } from './packages'
import { packMarkdown, type ImportScope } from './markdown'
import { kindleDocument } from './replica'
import { calibreCommand } from './platform'
import type { SavedFolder } from './referenceFolder'
import { SyncStore } from './sync/store'

// A saved choice never contains a live capability. Only the main process
// records a user choice or directory identity for this exact conversation.
export type AccessChoice = { kind: 'full' } | SavedFolder

const execute = promisify(execFile)
const sampleFolders: Folder[] = [
  { id: 'novels', name: 'Novels', color: 'clay' },
  { id: 'nonfiction', name: 'Nonfiction', color: 'sage' },
  { id: 'adventure', name: 'Adventure', color: 'ocean' },
]
type Sample = {
  id: string
  title: string
  author: string
  folder: string
  hash: string
  size: number
}

async function hashFile(path: string, signal?: AbortSignal) {
  const hash = createHash('sha256')
  for await (const chunk of createReadStream(path, { signal })) hash.update(chunk)
  return hash.digest('hex')
}
function assertId(id: string) {
  if (typeof id !== 'string' || !/^[0-9a-f]{64}$/.test(id))
    throw new Error('Invalid book identifier.')
}
function fileVersion(
  book: NonNullable<Book['previousFile']>,
  editId?: string,
): NonNullable<Book['previousFile']> {
  const { contentHash, format, size, contentSize, packed } = book
  return { editId, contentHash, format, size, contentSize, packed }
}
function rowValue<T>(row: Record<string, unknown>): T {
  return JSON.parse(String(row.data)) as T
}
function coverBytes(value: string) {
  const data = value.match(/^data:image\/jpeg;base64,([A-Za-z0-9+/=]+)$/)
  if (!data || data[1].length > 5_000_000) throw new Error('Invalid book cover.')
  return Buffer.from(data[1], 'base64')
}
const allowedChanges = new Set([
  'title',
  'author',
  'favorite',
  'finished',
  'position',
  'opened',
  'cover',
  'document',
  'reader',
  'chatOpen',
  'chatId',
  'preventSpoilers',
  'navigation',
  'canvasWidths',
  'tabletTools',
])

export class Storage {
  private db: DatabaseSync
  private samples: Sample[]
  private booksPath: string
  private staging: string
  private pending = new Map<string, FileInfo>()
  private edits = new Map<string, { bookId: string; expected?: string }>()
  readonly sync: SyncStore
  private editingCover = 0
  library: Library

  get busyForSync() {
    return this.pending.size > 0 || this.editingCover > 0
  }

  constructor(
    userData: string,
    private shelf: string,
  ) {
    this.booksPath = join(userData, 'Books')
    this.staging = join(userData, 'Imports')
    mkdirSync(this.booksPath, { recursive: true, mode: 0o700 })
    rmSync(this.staging, { recursive: true, force: true })
    mkdirSync(this.staging, { recursive: true, mode: 0o700 })
    this.samples = JSON.parse(readFileSync(join(shelf, 'catalog.json'), 'utf8'))
    this.db = new DatabaseSync(join(userData, 'Rillo.sqlite3'))
    this.db.exec(`
      PRAGMA journal_mode=WAL;
      PRAGMA foreign_keys=ON;
      PRAGMA secure_delete=ON;
      CREATE TABLE IF NOT EXISTS library(id INTEGER PRIMARY KEY CHECK(id=1), data TEXT NOT NULL);
      CREATE TABLE IF NOT EXISTS marks(id TEXT PRIMARY KEY, book TEXT NOT NULL, created INTEGER, data TEXT NOT NULL);
      CREATE INDEX IF NOT EXISTS marks_by_book ON marks(book,created);
      CREATE TABLE IF NOT EXISTS canvases(
        mark TEXT PRIMARY KEY REFERENCES marks(id) ON DELETE CASCADE,
        revision TEXT NOT NULL, data TEXT NOT NULL
      );
      CREATE TABLE IF NOT EXISTS recognized(book TEXT NOT NULL, page INTEGER NOT NULL, data TEXT NOT NULL, PRIMARY KEY(book,page));
      CREATE TABLE IF NOT EXISTS chats(id TEXT PRIMARY KEY, book TEXT NOT NULL, updated INTEGER, data TEXT NOT NULL);
      CREATE INDEX IF NOT EXISTS chats_by_book ON chats(book,updated);
      CREATE TABLE IF NOT EXISTS messages(id TEXT PRIMARY KEY, chat TEXT NOT NULL REFERENCES chats(id) ON DELETE CASCADE, time INTEGER, data TEXT NOT NULL);

      CREATE INDEX IF NOT EXISTS messages_by_chat ON messages(chat,time);
      CREATE TABLE IF NOT EXISTS chat_state(
        book TEXT NOT NULL, chat TEXT NOT NULL, access TEXT, draft TEXT, PRIMARY KEY(book,chat)
      );
      CREATE TABLE IF NOT EXISTS chat_documents(
        chat TEXT NOT NULL REFERENCES chats(id) ON DELETE CASCADE,
        hash TEXT NOT NULL, data BLOB NOT NULL, PRIMARY KEY(chat,hash)
      );
      CREATE TABLE IF NOT EXISTS chat_media(
        chat TEXT NOT NULL REFERENCES chats(id) ON DELETE CASCADE,
        hash TEXT NOT NULL, mime TEXT NOT NULL, data BLOB NOT NULL,
        PRIMARY KEY(chat,hash)
      );
    `)
    const row = this.db.prepare('SELECT data FROM library WHERE id=1').get()
    this.library = row
      ? rowValue<Library>(row)
      : { books: [], folders: [], settings: defaultSettings }
    this.library.settings = restoreSettings(this.library.settings)
    if (!row) this.persist(this.library)
    this.sync = new SyncStore(this.db, this.booksPath, this, (id) => {
      const sample = this.samples.find((s) => s.hash === id)
      if (!sample) throw new Error('The sample book is unavailable.')
      return join(this.shelf, sample.id + '.epub')
    })
  }

  private persist(next: Library) {
    this.db.prepare('INSERT OR REPLACE INTO library VALUES (1,?)').run(JSON.stringify(next))
    this.library = next
    return next
  }

  book(id: string) {
    assertId(id)
    const book = this.library.books.find((b) => b.id === id)
    if (!book) throw new Error('This book is no longer in the library.')
    return book
  }

  private remove(ids: string[], next: Library) {
    this.sync.invalidateRecords()
    const removed = this.library.books.filter((b) => ids.includes(b.id))
    const previous = this.library
    this.db.exec('BEGIN IMMEDIATE')
    try {
      for (const book of removed) {
        this.db.prepare('DELETE FROM marks WHERE book=?').run(book.id)
        this.db.prepare('DELETE FROM recognized WHERE book=?').run(book.id)
        this.db.prepare('DELETE FROM chat_state WHERE book=?').run(book.id)
        this.db.prepare('DELETE FROM chats WHERE book=?').run(book.id)
      }
      this.persist(next)
      this.db.exec('COMMIT')
    } catch (e) {
      this.db.exec('ROLLBACK')
      this.library = previous
      throw e
    }
    for (const { id } of removed) {
      assertId(id)
      rmSync(join(this.booksPath, id), { recursive: true, force: true })
    }
    return next
  }

  update(action: LibraryAction) {
    if (action.type === 'add') throw new Error('Please use the file picker to add books.')
    if (action.type === 'edit') {
      if (Object.keys(action.changes).some((k) => !allowedChanges.has(k)))
        throw new Error('Unknown book property.')
      if (action.changes.chatOpen !== undefined && typeof action.changes.chatOpen !== 'boolean')
        throw new Error('Invalid chat visibility.')
      if (action.changes.tabletTools !== undefined) readTools(action.changes.tabletTools)
      if (action.changes.canvasWidths !== undefined && !validWidths(action.changes.canvasWidths))
        throw new Error('Invalid canvas widths.')
      if (
        action.changes.preventSpoilers !== undefined &&
        typeof action.changes.preventSpoilers !== 'boolean'
      )
        throw new Error('Invalid spoiler setting.')
      const nav = action.changes.navigation
      if (
        nav !== undefined &&
        (!nav || !navigationTabs.includes(nav.tab) || typeof nav.open !== 'boolean')
      )
        throw new Error('Invalid book navigation.')
      if (action.changes.title !== undefined && !clean(action.changes.title))
        throw new Error('Please enter a title.')
      if (action.changes.chatId !== undefined) {
        const chatId = action.changes.chatId
        if (
          typeof chatId !== 'string' ||
          !/^[a-zA-Z0-9_-]{1,120}$/.test(chatId) ||
          action.ids.length !== 1
        )
          throw new Error('Invalid chat selection.')
        const existing = this.db.prepare('SELECT book FROM chats WHERE id=?').get(chatId)
        if (existing && existing.book !== action.ids[0])
          throw new Error('Conversation belongs to a different book.')
        if (!existing) this.inheritChatSettings(action.ids[0], chatId)
      }
    }
    const next = reduceLibrary(this.library, action)
    if (action.type === 'remove') return this.remove(action.ids, next)
    return this.persist(next)
  }

  samplesVisible(show: boolean) {
    const { books, folders } = this.library
    if (show) {
      const available = this.samples.filter((s) => !books.some((b) => b.id === s.hash))
      const addFolders = sampleFolders.filter(
        (f) =>
          available.some((s) => s.folder === f.id) &&
          !folders.some(
            (v) => v.id === f.id || v.name.toLocaleLowerCase() === f.name.toLocaleLowerCase(),
          ),
      )
      const all = [...folders, ...addFolders]
      const samples = available.map<Book>((s, i) => ({
        id: s.hash,
        extension: 'epub',
        format: 'ebook',
        name: s.title + '.epub',
        starter: s.id,
        size: s.size,
        cover: 1,
        title: s.title,
        author: s.author,
        folder: all.find((f) => f.id === s.folder)?.id ?? null,
        added: Date.now() - i,
        opened: 0,
        finished: false,
        favorite: false,
      }))
      return this.persist({ ...this.library, books: [...books, ...samples], folders: all })
    }
    const kept = books.filter((b) => !b.starter)
    const keepFolder = (f: Folder) =>
      kept.some((b) => b.folder === f.id) ||
      !sampleFolders.some((s) => s.id === f.id && s.name === f.name && s.color === f.color)
    return this.remove(
      books.filter((b) => b.starter).map((b) => b.id),
      { ...this.library, books: kept, folders: folders.filter(keepFolder) },
    )
  }

  file(id: string, kind: 'content' | 'original' | 'cover') {
    assertId(id)
    const pending = this.pending.get(id)
    let dir = join(pending ? this.staging : this.booksPath, id)
    if (kind === 'cover' && existsSync(join(dir, 'cover.jpg'))) return join(dir, 'cover.jpg')
    const info = pending ?? this.book(id)
    if (kind !== 'cover' && 'editId' in info && typeof info.editId === 'string') {
      assertId(info.editId)
      dir = join(dir, info.editId)
    } else if (
      'starter' in info &&
      info.starter &&
      !existsSync(join(dir, 'original.' + info.extension))
    ) {
      const sample = this.samples.find((s) => s.hash === info.id)
      if (!sample) throw new Error('The sample book is unavailable.')
      return join(this.shelf, sample.id + (kind === 'cover' ? '.jpg' : '.epub'))
    }
    if (kind === 'cover') return join(dir, 'cover.jpg')
    if (kind === 'content' && existsSync(join(dir, 'converted'))) return join(dir, 'converted')
    return join(dir, 'original.' + info.extension)
  }

  private async convert(info: FileInfo, dir: string, signal?: AbortSignal) {
    const original = join(dir, 'original.' + info.extension)
    const converted = join(dir, 'converted')
    if (['mobi', 'prc', 'azw', 'azw3', 'kf8', 'azw4', 'pdb'].includes(info.extension)) {
      const length = await kindleDocument(
        original,
        converted,
        info.size,
        info.extension === 'azw4',
        signal,
      )
      if (length !== undefined) {
        info.format = 'pdf'
        info.contentSize = length
      }
    } else if (info.format === 'rich' && process.platform === 'darwin') {
      await execute(
        '/usr/bin/textutil',
        ['-convert', 'html', '-noload', '-output', converted, original],
        { timeout: 45000, signal },
      )
    } else if (
      process.platform === 'darwin' &&
      info.format === 'image' &&
      ['tif', 'tiff'].includes(info.extension)
    ) {
      await execute(join(this.shelf, '..', 'native', 'scans'), [original, converted], {
        timeout: 180000,
        signal,
      })
      info.format = 'pdf'
      info.contentSize = (await stat(converted)).size
    } else if (info.format === 'image' && ['heif', 'heic'].includes(info.extension)) {
      if (process.platform !== 'darwin')
        throw new Error('Please save this HEIF picture as a JPEG or PNG before importing it.')
      await execute('/usr/bin/sips', ['-s', 'format', 'png', original, '--out', converted], {
        timeout: 45000,
        signal,
      })
    } else if (info.format === 'calibre' || info.format === 'rich') {
      if (info.format === 'rich' && !['rtf', 'odt'].includes(info.extension))
        throw new Error('Please save this document as DOCX, HTML or PDF before importing it.')
      const converter = calibreCommand()
      if (!converter)
        throw new Error(
          'This format needs the optional calibre app. You can also import an unlocked EPUB or PDF edition.',
        )
      await execute(converter, [original, converted + '.epub'], {
        windowsHide: true,
        timeout: 180000,
        signal,
        maxBuffer: 8 * 1024 * 1024,
      })
      await rename(converted + '.epub', converted)
      info.format = 'calibre'
      info.contentSize = (await stat(converted)).size
    }
  }

  private async stage(
    path: string,
    name = basename(path),
    scope?: ImportScope,
    signal?: AbortSignal,
    replace?: Book,
  ): Promise<ImportResult> {
    const format = identify(name)
    if (!format) return { name, error: 'Unsupported file type. Try EPUB, PDF, or a text edition.' }
    const dir = join(this.staging, randomUUID())
    try {
      signal?.throwIfAborted()
      const data = await stat(path)
      if (!data.isFile() || data.size === 0) throw new Error('This file is empty or unreadable.')
      const extension = extensionOf(name)
      const temp = join(dir, 'original.' + extension)
      await mkdir(dir, { mode: 0o700 })
      await copyFile(path, temp)
      signal?.throwIfAborted()
      const converted = join(dir, 'converted')
      const packed =
        format === 'markdown' && scope && (await packMarkdown(path, temp, converted, scope, signal))
      const hash = await hashFile(packed ? converted : temp, signal)
      signal?.throwIfAborted()
      const duplicate = (): ImportResult | undefined => {
        // A saved copy from an earlier chat may already contain the desired
        // bytes. Applying it in place does not add another shelf entry.
        if (replace)
          return (replace.contentHash ?? replace.id) === hash
            ? { name, duplicate: replace }
            : undefined
        const existing = this.library.books.find((b) => (b.contentHash ?? b.id) === hash)
        if (existing) return { name, duplicate: existing }
        for (const [id, file] of this.pending)
          if (!this.edits.has(id) && (file.contentHash ?? id) === hash)
            return { name, pendingId: id }
      }
      const found = duplicate()
      if (found) return found
      // Reimporting the original after a change must not reuse the edited
      // book's identity or shadow its resource URLs during validation.
      const id =
        replace || this.library.books.some((b) => b.id === hash)
          ? randomBytes(32).toString('hex')
          : hash
      const info: FileInfo = { id, format, name, extension, size: data.size }
      if (hash !== id) info.contentHash = hash
      if (packed) {
        info.packed = true
        info.contentSize = (await stat(converted)).size
      }
      await this.convert(info, dir, signal)
      signal?.throwIfAborted()
      const existing = duplicate()
      if (existing) return existing
      renameSync(dir, join(this.staging, id))
      this.pending.set(id, info)
      if (replace) this.edits.set(id, { bookId: replace.id, expected: replace.editId })
      return { name, info }
    } catch (e) {
      const problem = errorMessage(e)
      return {
        name,
        error: problem.startsWith('Command failed')
          ? 'Couldn’t convert this file. It may be damaged or protected.'
          : problem,
      }
    } finally {
      await rm(dir, { recursive: true, force: true })
    }
  }

  // The trusted edit session supplies one working copy. A revision never
  // expands as a directory, a collection or a set of neighboring files.
  stageRevision(bookId: string, file: string, signal: AbortSignal, inPlace = false) {
    const source = this.book(bookId)
    const scope = source.packed
      ? { archive: this.file(bookId, 'content') }
      : { usedImages: new Set<string>() }
    return this.stage(
      file,
      'Revision.' + source.extension,
      scope,
      signal,
      inPlace ? source : undefined,
    )
  }

  // Publish a complete set of files with one catalog transaction. The old
  // directory remains readable by open PDF streams and is the undo target.
  private publishEdit(book: Book) {
    const previous = this.library
    this.db.exec('BEGIN IMMEDIATE')
    try {
      this.db.prepare('DELETE FROM recognized WHERE book=?').run(book.id)
      this.persist({ ...previous, books: previous.books.map((b) => (b.id === book.id ? book : b)) })
      this.db.exec('COMMIT')
    } catch (e) {
      this.library = previous
      this.db.exec('ROLLBACK')
      throw e
    }
    return this.library
  }

  commitBookEdit(bookId: string, id: string) {
    const book = this.book(bookId)
    const file = this.pending.get(id)
    const target = this.edits.get(id)
    if (!file || target?.bookId !== bookId || target.expected !== book.editId)
      throw new Error('The open book has changed. Prepare a fresh edit.')
    const root = join(this.booksPath, book.id)
    const output = join(root, id)
    mkdirSync(root, { recursive: true, mode: 0o700 })
    renameSync(join(this.staging, id), output)
    this.pending.delete(id)
    this.edits.delete(id)
    try {
      this.publishEdit({
        ...book,
        ...fileVersion(file, id),
        previousFile: fileVersion(book, book.editId),
      })
    } catch (e) {
      rmSync(output, { recursive: true, force: true })
      throw e
    }
    // Keep the initial import and one undo step. Never remove the root,
    // which also owns the cover and any original converted assets.
    const retired = book.previousFile?.editId
    if (retired) this.retireEdit(book.id, retired)
    return this.library
  }

  private retireEdit(bookId: string, editId: string) {
    assertId(editId)
    void rm(join(this.booksPath, bookId, editId), {
      recursive: true,
      force: true,
      maxRetries: 3,
    }).catch(() => {})
  }

  undoBookEdit(bookId: string, editId: string) {
    assertId(editId)
    const book = this.book(bookId)
    const previous = book.previousFile
    if (book.editId !== editId || !previous) throw new Error('This edit can no longer be undone.')
    if (previous.editId) assertId(previous.editId)
    if (
      (previous.editId || !book.starter) &&
      !existsSync(join(this.booksPath, bookId, previous.editId ?? '', 'original.' + book.extension))
    )
      throw new Error('The previous file is unavailable.')
    const result = this.publishEdit({
      ...book,
      ...fileVersion(previous, previous.editId),
      previousFile: undefined,
    })
    this.retireEdit(bookId, editId)
    return result
  }

  async import(paths: string[], signal?: AbortSignal, progress?: (count: number) => void) {
    const results: ImportResult[] = []
    const usedImages = new Set<string>()
    const loosePictures: string[] = []
    let count = 0
    const stage = (path: string, name = basename(path), scope?: ImportScope) => {
      progress?.(++count)
      return this.stage(path, name, scope, signal)
    }
    const visit = async (path: string, depth = 0, root?: string): Promise<void> => {
      try {
        if (signal?.aborted) return
        const data = await stat(path)
        if (data.isDirectory()) {
          if (
            depth > 32 ||
            /\.(?:app|framework|bundle|photoslibrary|xcodeproj|xcassets)$/i.test(path)
          )
            return
          if (
            /\.(?:epub|kepub|ibooks)$/i.test(path) ||
            (existsSync(join(path, 'mimetype')) &&
              existsSync(join(path, 'META-INF', 'container.xml')))
          ) {
            results.push(await packEpub(path, this.staging, stage, signal))
            return
          }
          const entries = await readdir(path, { withFileTypes: true })
          for (const item of entries) {
            if (signal?.aborted) break
            if (item.name.startsWith('.') || item.isSymbolicLink()) continue
            if (item.isDirectory() || identify(item.name))
              await visit(join(path, item.name), depth + 1, root ?? path)
          }
        } else {
          if (depth > 0 && identify(path) === 'image') {
            loosePictures.push(path)
            return
          }
          const bundle =
            extensionOf(path) === 'zip'
              ? await unpackCollection(path, this.staging, stage, signal)
              : null
          if (bundle) results.push(...bundle)
          else results.push(await stage(path, basename(path), { root, usedImages }))
        }
      } catch (e) {
        results.push({ name: basename(path), error: errorMessage(e) })
      }
    }
    for (const path of paths) {
      if (signal?.aborted) break
      await visit(path)
    }
    // A folder may include both a Markdown book and its illustration folder.
    // Avoid adding the illustrations a second time as separate shelf entries.
    for (const image of loosePictures) {
      if (signal?.aborted) break
      if (!usedImages.has(resolve(image))) results.push(await stage(image))
    }
    if (signal?.aborted) {
      await this.abandonPending(results.flatMap((item) => (item.info ? [item.info.id] : [])))
      return []
    }
    if (paths.length && !results.length)
      results.push({ name: 'No books found', error: 'The folder contains no supported books.' })
    return results
  }

  private async prepareBook({ id, metadata }: ImportMetadata): Promise<Book> {
    assertId(id)
    const pending = this.pending.get(id)
    if (!pending || this.edits.has(id)) throw new Error('The pending file was not found.')
    const temp = join(this.staging, id)
    const dir = join(this.booksPath, id)
    const book: Book = {
      ...pending,
      title: clean(metadata.title).slice(0, 600) || titleFromName(pending.name),
      author: clean(metadata.author).slice(0, 500),
      cover: metadata.cover ? 1 : 0,
      folder: null,
      added: Date.now(),
      opened: 0,
      favorite: false,
      finished: false,
    }
    if (metadata.cover) await writeFile(join(temp, 'cover.jpg'), coverBytes(metadata.cover))
    await rename(temp, dir)
    return book
  }

  // Write one catalog snapshot for a small group. Keep individual failures
  // separate, and use the latest folder state if it changed during import.
  async finishImports(items: ImportMetadata[], folder: string | null): Promise<ImportOutcome[]> {
    if (items.length > 32 || new Set(items.map((item) => item.id)).size !== items.length)
      throw new Error('Invalid group of book imports.')
    const results = await Promise.allSettled(items.map((item) => this.prepareBook(item)))
    const target = this.library.folders.some((f) => f.id === folder) ? folder : null
    const added: Book[] = []
    const outcomes = results.map((result, index) => {
      if (result.status === 'rejected') return { error: errorMessage(result.reason) }
      const book = result.value
      book.folder = target
      this.pending.delete(items[index].id)
      added.push(book)
      return { book }
    })
    if (added.length) {
      try {
        this.persist({ ...this.library, books: [...added.reverse(), ...this.library.books] })
      } catch (e) {
        // Files are internal staging copies. Never modify the originals.
        await Promise.all(
          added.map((b) => rm(join(this.booksPath, b.id), { force: true, recursive: true })),
        )
        throw e
      }
    }
    return outcomes
  }

  async finish(id: string, metadata: Meta, folder: string | null) {
    const [result] = await this.finishImports([{ id, metadata }], folder)
    if ('error' in result) throw new Error(result.error)
    return result.book
  }

  async abandon(id: string) {
    assertId(id)
    if (!this.pending.delete(id)) return
    this.edits.delete(id)
    await rm(join(this.staging, id), { recursive: true, force: true })
  }

  async abandonPending(ids = [...this.pending.keys()]) {
    for (let i = 0; i < ids.length; i += 24)
      await Promise.all(ids.slice(i, i + 24).map((id) => this.abandon(id)))
  }

  async editDetails(id: string, meta: Meta) {
    this.book(id)
    const changes = {
      title: clean(meta.title).slice(0, 600),
      author: clean(meta.author).slice(0, 500),
    }
    if (!changes.title) throw new Error('Please enter a title.')
    if (!meta.cover) return this.update({ type: 'edit', ids: [id], changes })
    const dir = join(this.booksPath, id)
    const tmp = join(dir, randomUUID())
    this.editingCover++
    try {
      await mkdir(dir, { recursive: true, mode: 0o700 })
      await writeFile(tmp, coverBytes(meta.cover))
      await rename(tmp, join(dir, 'cover.jpg'))
      return this.update({ type: 'edit', ids: [id], changes: { ...changes, cover: Date.now() } })
    } finally {
      this.editingCover--
      await rm(tmp, { force: true })
    }
  }

  recognized(id: string) {
    this.book(id)
    return this.db
      .prepare('SELECT page,data FROM recognized WHERE book=? ORDER BY page')
      .all(id)
      .map((row) => ({ page: Number(row.page), lines: rowValue<OCRLine[]>(row) }))
  }
  saveRecognition(id: string, page: number, lines: OCRLine[]) {
    if (!this.library.books.some((b) => b.id === id)) return
    this.db
      .prepare('INSERT OR REPLACE INTO recognized VALUES (?,?,?)')
      .run(id, page, JSON.stringify(lines))
  }

  marks(id: string) {
    return this.db
      .prepare('SELECT data FROM marks WHERE book=? ORDER BY created DESC')
      .all(id)
      .map(rowValue<Mark>)
  }
  mark(book: string, id: string) {
    this.book(book)
    const row = this.db.prepare('SELECT data FROM marks WHERE book=? AND id=?').get(book, id)
    return row && rowValue<Mark>(row)
  }
  canvas(book: string, mark: string, key: string) {
    this.book(book)
    const row = this.db
      .prepare(
        'SELECT canvases.data FROM canvases JOIN marks ON marks.id=canvases.mark WHERE book=? AND mark=? AND revision=?',
      )
      .get(book, mark, key)
    if (!row) throw new Error('This canvas changed or was removed. Reopen the note.')
    return rowValue<CanvasItem[]>(row)
  }
  // A saved note must survive deletion of the chat its image came from.
  resolveMarkImage(mark: Mark) {
    return mark.image?.startsWith('rillo:')
      ? { ...mark, image: this.readImage(mark.image, mark.bookId) }
      : mark
  }
  putMark(mark: Mark, expectedCanvas?: string | null) {
    this.sync.invalidateRecords()
    this.book(mark.bookId)
    mark = this.resolveMarkImage(mark)
    // Keep original images and vectors out of the reader's initial marks query.
    // A book or note deletion cascades to its artwork. Recoloring a highlight
    // updates the metadata without replacing the row and losing that artwork.
    const canvas = mark.canvas
    const objects = canvas?.items
    if (canvas) {
      if (
        !rasterImage(canvas.preview) ||
        typeof canvas.key !== 'string' ||
        !canvas.key ||
        canvas.key.length > 128 ||
        typeof canvas.label !== 'string' ||
        !canvas.label ||
        canvas.label.length > 2000 ||
        typeof canvas.description !== 'string' ||
        canvas.description.length > 12000
      )
        throw new Error('Invalid canvas preview.')
      if (objects) {
        checkCanvas(objects)
        if (!objects.length) throw new Error('Cannot save a blank canvas.')
        mark = { ...mark, canvas: { ...canvas, items: undefined } }
      }
    }
    this.db.exec('BEGIN IMMEDIATE')
    try {
      const current =
        this.db.prepare('SELECT revision FROM canvases WHERE mark=?').get(mark.id)?.revision ?? null
      if (
        (expectedCanvas !== undefined && current !== expectedCanvas) ||
        (expectedCanvas === undefined && current && (objects || !canvas)) ||
        (!objects && canvas && current !== canvas.key)
      )
        throw new Error('This canvas has changed. Reopen the note before saving.')
      const result = this.db
        .prepare(
          'INSERT INTO marks VALUES (?,?,?,?) ON CONFLICT(id) DO UPDATE SET data=excluded.data WHERE book=excluded.book',
        )
        .run(mark.id, mark.bookId, mark.created, JSON.stringify(mark))
      if (!result.changes) throw new Error('This note belongs to a different book.')
      if (canvas && objects)
        this.db
          .prepare('INSERT OR REPLACE INTO canvases VALUES (?,?,?)')
          .run(mark.id, canvas.key, JSON.stringify(objects))
      else if (!canvas && current) this.db.prepare('DELETE FROM canvases WHERE mark=?').run(mark.id)
      this.db.exec('COMMIT')
    } catch (error) {
      this.db.exec('ROLLBACK')
      throw error
    }
  }
  removeMark(id: string) {
    this.sync.invalidateRecords()
    this.db.prepare('DELETE FROM marks WHERE id=?').run(id)
  }
  // New chats inherit preferences from the selected conversation in this
  // book, even when it has no messages yet. Existing chats keep their own
  // settings. Never transfer text, a folder, or a live CLI capability.
  private inheritChatSettings(book: string, chat: string) {
    this.sync.invalidateRecords()
    const previous = this.book(book).chatId
    if (!previous || previous === chat) return
    const { access, draft } = this.chatState(book, previous)
    if (!draft && access?.kind !== 'full') return
    this.db
      .prepare('INSERT OR IGNORE INTO chat_state (book,chat,access,draft) VALUES (?,?,?,?)')
      .run(
        book,
        chat,
        access?.kind === 'full' ? JSON.stringify({ kind: 'full' }) : null,
        draft
          ? JSON.stringify({ text: '', sharePage: draft.sharePage, options: draft.options })
          : null,
      )
  }
  chatState(book: string, chat: string): { access?: AccessChoice; draft?: ChatDraft } {
    this.book(book)
    const row = this.db
      .prepare('SELECT access,draft FROM chat_state WHERE book=? AND chat=?')
      .get(book, chat)
    return {
      access: row?.access ? JSON.parse(String(row.access)) : undefined,
      draft: row?.draft ? JSON.parse(String(row.draft)) : undefined,
    }
  }
  saveAccess(book: string, chat: string, access?: AccessChoice) {
    this.book(book)
    this.db
      .prepare(
        'INSERT INTO chat_state (book,chat,access) VALUES (?,?,?) ON CONFLICT(book,chat) DO UPDATE SET access=excluded.access',
      )
      .run(book, chat, access ? JSON.stringify(access) : null)
  }
  saveDraft(book: string, chat: string, draft: ChatDraft) {
    this.sync.invalidateRecords()
    this.book(book)
    if (
      !/^[a-zA-Z0-9_-]{1,120}$/.test(chat) ||
      typeof draft.text !== 'string' ||
      draft.text.length > 30000 ||
      typeof draft.sharePage !== 'boolean'
    )
      throw new Error('Invalid chat draft.')
    const options = draft.options
    if (
      options &&
      [options.model, options.effort, options.speed].some(
        (value) => typeof value !== 'string' || value.length > 512,
      )
    )
      throw new Error('Invalid model choice.')
    this.db
      .prepare(
        'INSERT INTO chat_state (book,chat,draft) VALUES (?,?,?) ON CONFLICT(book,chat) DO UPDATE SET draft=excluded.draft',
      )
      .run(
        book,
        chat,
        JSON.stringify({
          text: draft.text,
          sharePage: draft.sharePage,
          options: options && {
            model: options.model,
            effort: options.effort,
            speed: options.speed,
          },
        }),
      )
  }
  // An empty chat is reserved before the first question. Abandoning it
  // must not leave an unreachable permission or unsent draft behind.
  discardEmptyChats(book: string, except: string) {
    this.sync.invalidateRecords()
    this.db
      .prepare(
        'DELETE FROM chat_state WHERE book=? AND chat!=? AND NOT EXISTS (SELECT 1 FROM chats WHERE id=chat_state.chat AND book=chat_state.book)',
      )
      .run(book, except)
  }
  chats(id: string) {
    return this.db
      .prepare('SELECT data FROM chats WHERE book=? ORDER BY updated DESC')
      .all(id)
      .map(rowValue<Chat>)
  }
  saveChat(chat: Chat) {
    this.sync.invalidateRecords()
    this.book(chat.bookId)
    this.db
      .prepare(
        'INSERT INTO chats VALUES (?,?,?,?) ON CONFLICT(id) DO UPDATE SET data=excluded.data, updated=excluded.updated WHERE book=excluded.book',
      )
      .run(chat.id, chat.bookId, chat.updated, JSON.stringify(chat))
  }
  history(id: string) {
    return this.db
      .prepare('SELECT data FROM messages WHERE chat=? ORDER BY time,rowid')
      .all(id)
      .map((row) => {
        const message = rowValue<Message>(row)
        // Synced or imported messages can have a previous app origin. Only
        // rebase a media reference owned by this exact book and conversation.
        for (const clip of message.clips ?? []) {
          const image = clip.image
          if (!image || image.startsWith('rillo:')) continue
          const path = image.slice(image.indexOf(':'))
          if (
            path.startsWith('://app/media/' + message.bookId + '/' + id + '/') &&
            /^:\/\/app\/media\/[a-f0-9]{64}\/[A-Za-z0-9_-]{1,120}\/[a-f0-9]{64}$/.test(path)
          )
            clip.image = 'rillo' + path
        }
        return message
      })
  }
  // Keep image bytes out of ordinary chat history reads. A reference can be
  // pinned over many questions, but is stored only once per conversation.
  chatImage(book: string, chat: string, hash: string) {
    const row = this.db
      .prepare(
        `SELECT mime, chat_media.data FROM chat_media
      INNER JOIN chats ON chat_media.chat=chats.id
      WHERE book=? AND chat=? AND hash=?`,
      )
      .get(book, chat, hash)
    if (!row || !(row.data instanceof Uint8Array))
      throw new Error('This image is no longer available.')
    return { mime: String(row.mime), data: Buffer.from(row.data) }
  }
  private readImage(url: string, book: string) {
    const match = url.match(
      /^rillo:\/\/app\/media\/([a-f0-9]{64})\/([A-Za-z0-9_-]{1,120})\/([a-f0-9]{64})$/,
    )
    if (!match || match[1] !== book) throw new Error('This reference belongs to a different book.')
    const { mime, data } = this.chatImage(book, match[2], match[3])
    return 'data:' + mime + ';base64,' + data.toString('base64')
  }
  resolveClips(book: string, clips: Clip[]) {
    return clips.map((clip) =>
      clip.image?.startsWith('rillo:')
        ? { ...clip, image: this.readImage(clip.image, book) }
        : clip,
    )
  }
  inlineChatMedia(book: string, markdown: string) {
    return markdown.replace(
      /!\[Attached image\]\((rillo:\/\/app\/media\/[a-f0-9]{64}\/[A-Za-z0-9_-]{1,120}\/[a-f0-9]{64})\)/g,
      (_, url) => '![Attached image](' + this.readImage(url, book) + ')',
    )
  }
  chatDocument(book: string, chat: string, hash: string) {
    const row = this.db
      .prepare(
        'SELECT chat_documents.data FROM chat_documents INNER JOIN chats ON chat_documents.chat=chats.id WHERE book=? AND chat=? AND hash=?',
      )
      .get(book, chat, hash)
    if (!(row?.data instanceof Uint8Array)) throw new Error('This document is no longer available.')
    return row.data
  }
  private storeDocument(m: Message, clip: Clip): Clip {
    const doc = clip.document
    if (!doc) return clip
    if (
      clip.kind !== 'file' ||
      !Number.isSafeInteger(doc.pages) ||
      doc.pages < 1 ||
      (doc.kind !== 'pdf' && doc.kind !== 'text')
    )
      throw new Error('Invalid attachment.')
    let hash = doc.hash
    if (doc.bytes) {
      if (
        !(doc.bytes instanceof Uint8Array) ||
        !doc.bytes.length ||
        doc.bytes.length > 32 * 1024 * 1024
      )
        throw new Error('Choose a nonempty document up to 32 MB.')
      hash = createHash('sha256').update(doc.bytes).digest('hex')
      this.db
        .prepare('INSERT OR IGNORE INTO chat_documents(chat,hash,data) VALUES (?,?,?)')
        .run(m.chatId, hash, doc.bytes)
    } else if (
      !hash ||
      !this.db.prepare('SELECT 1 FROM chat_documents WHERE chat=? AND hash=?').get(m.chatId, hash)
    ) {
      throw new Error('This document is no longer available in this chat.')
    }
    return { ...clip, document: { kind: doc.kind, pages: doc.pages, hash } }
  }
  private storeImage(m: Message, clip: Clip) {
    if (!clip.image) return clip
    const uri = clip.image.startsWith('rillo:') ? this.readImage(clip.image, m.bookId) : clip.image
    const match =
      uri.length <= 13_000_000 &&
      uri.match(/^data:(image\/(?:jpeg|png|webp));base64,([A-Za-z0-9+/=]+)$/)
    if (!match) throw new Error('The image could not be attached. Try a smaller selection.')
    const data = Buffer.from(match[2], 'base64')
    const hash = createHash('sha256').update(data).digest('hex')
    this.db
      .prepare('INSERT OR IGNORE INTO chat_media (chat,hash,mime,data) VALUES (?,?,?,?)')
      .run(m.chatId, hash, match[1], data)
    return { ...clip, image: 'rillo://app/media/' + m.bookId + '/' + m.chatId + '/' + hash }
  }
  saveMessage(m: Message, conversation?: Chat) {
    this.sync.invalidateRecords()
    if (!/^[A-Za-z0-9_-]{1,120}$/.test(m.chatId))
      throw new Error('Invalid conversation identifier.')
    if (
      conversation &&
      (m.role !== 'user' || conversation.id !== m.chatId || conversation.bookId !== m.bookId)
    )
      throw new Error('The question belongs to another conversation.')
    // A new conversation and its first references must succeed together.
    this.db.exec('BEGIN IMMEDIATE')
    try {
      if (conversation) this.saveChat(conversation)
      if (!this.db.prepare('SELECT id FROM chats WHERE id=? AND book=?').get(m.chatId, m.bookId))
        throw new Error('Conversation not found.')
      const saved = m.clips
        ? { ...m, clips: m.clips.map((c) => this.storeImage(m, this.storeDocument(m, c))) }
        : m
      this.db
        .prepare('INSERT INTO messages VALUES (?,?,?,?)')
        .run(m.id, m.chatId, m.time, JSON.stringify(saved))
      this.db.exec('COMMIT')
      return saved
    } catch (error) {
      this.db.exec('ROLLBACK')
      throw error
    }
  }
  deleteChat(id: string) {
    this.sync.invalidateRecords()
    this.db.prepare('DELETE FROM chat_state WHERE chat=?').run(id)
    this.db.prepare('DELETE FROM chats WHERE id=?').run(id)
  }
  close() {
    this.db.close()
  }
}
