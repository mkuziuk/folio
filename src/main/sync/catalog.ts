import type { DatabaseSync } from 'node:sqlite'
import { existsSync } from 'node:fs'
import { join } from 'node:path'
import { promisify } from 'node:util'
import { gzip } from 'node:zlib'
import { restoreSettings } from '../../shared/library'
import {
  defaultSettings,
  formats,
  supportedExtensions,
  type Book,
  type Folder,
  type Library,
} from '../../shared/model'
import type { Storage } from '../storage'
import {
  record,
  type Annotation,
  type Catalog,
  type Conversation,
  type Edition,
  type Sheet,
  type Cover,
} from './journal'
import { digest, isObjectId } from './vault'
import type { Objects } from './objects'

const properties = [
  'title',
  'author',
  'added',
  'opened',
  'favorite',
  'finished',
  'position',
  'folder',
  'reader',
  'chatOpen',
  'chatId',
  'navigation',
  'document',
] as const
const portable = [
  'reader',
  'appearance',
  'view',
  'sort',
  'bookSize',
  'chat',
  'chatWidth',
  'chatFontSize',
  'showMetadata',
  'highlightColor',
] as const
export const isItemId = (id: unknown): id is string =>
  typeof id === 'string' && /^[a-zA-Z0-9_-]{1,120}$/.test(id)
export const invalid =
  'This library contains an invalid book or attachment. No changes were applied.'
const compress = promisify(gzip)

function info(book: Book): Edition['info'] {
  const {
    id,
    name,
    size,
    extension,
    format,
    contentSize,
    contentHash,
    packed,
    editId,
    previousFile,
    starter,
  } = book
  return {
    id,
    name,
    size,
    extension,
    format,
    contentSize,
    contentHash,
    packed,
    editId,
    previousFile,
    starter,
  }
}

export function checkEdition(id: string, edition: Edition) {
  const { info: book, files } = edition
  if (
    !isObjectId(id) ||
    book.id !== id ||
    typeof book.format !== 'string' ||
    !Object.hasOwn(formats, book.format) ||
    !supportedExtensions.some((ext) => ext === book.extension) ||
    typeof book.name !== 'string' ||
    !Number.isSafeInteger(book.size) ||
    book.size <= 0 ||
    !Array.isArray(files) ||
    files.length > 3 ||
    !files.some((f) => f.revision === book.editId)
  )
    throw new Error(invalid)
  const revisions = new Set([undefined, book.editId, book.previousFile?.editId])
  for (const file of files) {
    if (
      !revisions.delete(file.revision) ||
      (file.revision !== undefined && !isObjectId(file.revision))
    )
      throw new Error(invalid)
  }
  if (revisions.size) throw new Error(invalid)
  for (const part of [book, book.previousFile]) {
    if (!part) continue
    const file = files.find((f) => f.revision === part.editId)
    if (
      typeof part.format !== 'string' ||
      !Object.hasOwn(formats, part.format) ||
      !file ||
      file.original.bytes !== part.size ||
      (part.packed && !file.converted) ||
      (part.contentSize !== undefined && part.contentSize !== file.converted?.bytes) ||
      (part.contentHash !== undefined && !isObjectId(part.contentHash))
    )
      throw new Error(invalid)
  }
}

async function editionFor(
  book: Book,
  previous: Edition | undefined,
  booksPath: string,
  starter: (id: string) => string,
  objects: Objects,
): Promise<Edition> {
  const metadata = info(book)
  if (previous && JSON.stringify(previous.info) === JSON.stringify(metadata)) return previous
  const files: Edition['files'] = []
  for (const revision of new Set([undefined, book.editId, book.previousFile?.editId])) {
    if (revision !== undefined && !isObjectId(revision)) throw new Error(invalid)
    const known = previous?.files.find((f) => f.revision === revision)
    if (known) {
      files.push(known)
      continue
    }
    const dir = join(booksPath, book.id, revision ?? '')
    const target = join(dir, 'original.' + book.extension)
    const original = !revision && book.starter && !existsSync(target) ? starter(book.id) : target
    const converted = join(dir, 'converted')
    const version =
      revision === book.editId
        ? book
        : revision === book.previousFile?.editId
          ? book.previousFile
          : undefined
    const hash = version && (version.contentHash ?? book.id)
    files.push({
      revision,
      original: await objects.putFile(original, version?.packed ? undefined : hash),
      converted: existsSync(converted)
        ? await objects.putFile(converted, version?.packed ? hash : undefined)
        : undefined,
    })
  }
  return { info: metadata, files }
}

// Capture all small records in one synchronous SQLite snapshot. Defer file
// and BLOB reads until we know which payloads the remote does not have.
// Never select chat_state.access, OCR caches, or machine-specific settings.
export async function capture(
  storage: Storage,
  db: DatabaseSync,
  booksPath: string,
  starter: (id: string) => string,
  base: Catalog,
  objects: Objects,
  reuseRecords: boolean,
) {
  const { books, folders, settings } = storage.library
  const shelf: Sheet = new Map()
  const catalog: Catalog = new Map([['', shelf]])
  for (const key of portable) {
    const value = JSON.stringify(settings[key])
    if (value !== JSON.stringify(defaultSettings[key])) shelf.set(key, value)
  }
  if (books.length) shelf.set('books', JSON.stringify(books.map((b) => b.id)))
  if (folders.length) shelf.set('folders', JSON.stringify(folders.map((f) => f.id)))
  for (const folder of folders) shelf.set('folder/' + folder.id, JSON.stringify(folder))

  const tasks: (() => Promise<void>)[] = []
  const noteQuery =
    'SELECT m.data, c.data AS items FROM marks m LEFT JOIN canvases c ON m.id=c.mark WHERE m.book=?'
  const notes = db.prepare(noteQuery)
  const noteDetails = db.prepare(noteQuery + ' AND m.id=?')
  const conversations = db.prepare('SELECT id,data FROM chats WHERE book=?')
  const drafts = db.prepare('SELECT chat,draft FROM chat_state WHERE book=? AND draft IS NOT NULL')
  const messages = db.prepare('SELECT data FROM messages WHERE chat=? ORDER BY time,rowid')
  const media = db.prepare(
    'SELECT hash,mime FROM chat_media WHERE chat=? UNION ALL SELECT hash,NULL FROM chat_documents WHERE chat=? ORDER BY hash,mime',
  )
  for (const book of books) {
    if (!isObjectId(book.id) || !supportedExtensions.some((ext) => ext === book.extension))
      throw new Error(invalid)
    const sheet: Sheet = new Map()
    const old = base.get(book.id)
    catalog.set(book.id, sheet)
    for (const key of properties) {
      if (book[key] !== undefined) sheet.set(key, JSON.stringify(book[key]))
    }
    tasks.push(async () => {
      const edition = await editionFor(
        book,
        record<Edition>(old, 'file'),
        booksPath,
        starter,
        objects,
      )
      sheet.set('file', JSON.stringify(edition))
      if (book.cover) {
        const previous = record<Cover>(old, 'cover')
        const image =
          previous?.stamp === book.cover
            ? previous.image
            : await objects.putFile(storage.file(book.id, 'cover'))
        sheet.set('cover', JSON.stringify({ stamp: book.cover, image }))
      }
    })
    if (reuseRecords && old) {
      for (const [key, value] of old)
        if (key.startsWith('mark/') || key.startsWith('chat/')) sheet.set(key, value)
      continue
    }
    for (const row of notes.iterate(book.id)) {
      const mark = JSON.parse(String(row.data))
      const key = 'mark/' + mark.id
      const items = row.items ? JSON.parse(String(row.items)) : undefined
      if (
        (mark.image || mark.canvas) &&
        String(row.data).length + String(row.items).length > 65536
      ) {
        // Keep screenshots and vector drawings out of the replay log. Keep
        // only a digest in memory while waiting for an earlier file to upload.
        const hash = digest(
          JSON.stringify({ image: mark.image, preview: mark.canvas?.preview, items }),
        )
        delete mark.image
        if (mark.canvas) mark.canvas.preview = ''
        const prior = record<Annotation>(old, key)?.artwork
        if (prior?.hash === hash) sheet.set(key, JSON.stringify({ mark, artwork: prior }))
        else
          tasks.push(async () => {
            const current = noteDetails.get(book.id, mark.id)
            if (!current) throw new Error('A note changed while syncing. Please try again.')
            const note = JSON.parse(String(current.data))
            const art = Buffer.from(
              JSON.stringify({
                image: note.image,
                preview: note.canvas?.preview,
                items: current.items ? JSON.parse(String(current.items)) : undefined,
              }),
            )
            if (digest(art) !== hash)
              throw new Error('A drawing changed while syncing. Please try again.')
            const file = await objects.putBuffer(await compress(art, { level: 3 }))
            sheet.set(key, JSON.stringify({ mark, artwork: { hash, file } }))
          })
      } else sheet.set(key, JSON.stringify({ mark, items }))
    }
    const threads = new Map<string, Conversation>()
    for (const row of conversations.iterate(book.id))
      threads.set(String(row.id), {
        chat: JSON.parse(String(row.data)),
        messages: [],
        attachments: [],
      })
    for (const { chat, draft } of drafts.iterate(book.id)) {
      const thread = threads.get(String(chat)) ?? { messages: [], attachments: [] }
      thread.draft = JSON.parse(String(draft))
      threads.set(String(chat), thread)
    }
    for (const [id, thread] of threads) {
      const key = 'chat/' + id
      thread.messages = messages.all(id).map((row) => JSON.parse(String(row.data)))
      const refs = media.all(id, id)
      tasks.push(async () => {
        const cache = record<Conversation>(old, key)
        for (const ref of refs) {
          const hash = String(ref.hash)
          const mime = ref.mime ? String(ref.mime) : undefined
          let file = cache?.attachments.find((a) => a.hash === hash && a.mime === mime)?.file
          if (!file) {
            const data = mime
              ? storage.chatImage(book.id, id, hash).data
              : storage.chatDocument(book.id, id, hash)
            file = await objects.putBuffer(data)
          }
          thread.attachments.push({ hash, mime, file })
        }
        const { chat, draft, messages, attachments } = thread
        sheet.set(key, JSON.stringify({ chat, draft, messages, attachments }))
      })
    }
  }
  for (const task of tasks) await task()
  return catalog
}

function ordered<T extends { id: string }>(items: T[], order: string[] = []) {
  const rank = new Map(order.map((id, i) => [id, i]))
  return items.sort((a, b) => (rank.get(a.id) ?? Infinity) - (rank.get(b.id) ?? Infinity))
}

export function libraryFrom(catalog: Catalog, local: Library): Library {
  const shelf = catalog.get('')!
  const settings = { ...local.settings }
  for (const key of portable)
    Object.assign(settings, { [key]: record(shelf, key) ?? defaultSettings[key] })
  const folders: Folder[] = []
  for (const [key, data] of shelf)
    if (key.startsWith('folder/')) {
      const folder: Folder = JSON.parse(data)
      if (key !== 'folder/' + folder.id || !isItemId(folder.id) || typeof folder.name !== 'string')
        throw new Error(invalid)
      folders.push(folder)
    }
  const inFolder = (id: string | null) => folders.some((f) => f.id === id)
  const localBooks = new Map(local.books.map((book) => [book.id, book]))
  const books: Book[] = []
  for (const [id, sheet] of catalog) {
    if (!id) continue
    const edition = record<Edition>(sheet, 'file')
    if (!edition) throw new Error(invalid)
    checkEdition(id, edition)
    const cover = record<Cover>(sheet, 'cover')
    if (cover && (!Number.isSafeInteger(cover.stamp) || !cover.image)) throw new Error(invalid)
    const book = { ...info(edition.info as Book), cover: cover?.stamp ?? 0 } as Book
    // Keep book access and each device's drawing tools local, even when a
    // change elsewhere on the shelf makes us rebuild the whole catalog.
    const saved = localBooks.get(id)
    if (saved?.preventSpoilers !== undefined) book.preventSpoilers = saved.preventSpoilers
    if (saved?.canvasWidths) book.canvasWidths = saved.canvasWidths
    if (saved?.tabletTools) book.tabletTools = saved.tabletTools
    for (const key of properties)
      if (sheet.has(key)) Object.assign(book, { [key]: record(sheet, key) })
    if (!inFolder(book.folder)) book.folder = null
    if (
      !book.title ||
      typeof book.title !== 'string' ||
      typeof book.author !== 'string' ||
      !Number.isFinite(book.added) ||
      !Number.isFinite(book.opened) ||
      typeof book.favorite !== 'boolean' ||
      typeof book.finished !== 'boolean' ||
      (book.position &&
        (!Number.isSafeInteger(book.position.page) || !Number.isFinite(book.position.fraction))) ||
      (book.chatId !== undefined && !isItemId(book.chatId))
    )
      throw new Error(invalid)
    books.push(book)
  }
  return {
    books: ordered(books, record(shelf, 'books')),
    folders: ordered(folders, record(shelf, 'folders')),
    settings: restoreSettings(settings),
  }
}
