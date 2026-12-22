import type { Book, Chat, ChatDraft, FileInfo, Mark, Message, Position } from '../../shared/model'
import { clean } from '../../shared/model'
import type { CanvasItem } from '../../shared/canvas'
import { digest, isObjectId } from './vault'

// A book's file set, each reader preference, each annotation and each
// conversation are separate records. A page turn doesn't serialize a PDF,
// image, or chat history. The empty group holds shelf order and settings.
export type Sheet = Map<string, string>
export type Catalog = Map<string, Sheet>
export interface Asset {
  bytes: number
  parts: string[]
}
export interface Edition {
  info: FileInfo & Pick<Book, 'editId' | 'previousFile' | 'starter'>
  files: { revision?: string; original: Asset; converted?: Asset }[]
}
export interface Cover {
  stamp: number
  image?: Asset
}
export interface Annotation {
  mark: Mark
  items?: CanvasItem[]
  artwork?: { hash: string; file: Asset }
}
export interface Conversation {
  chat?: Chat
  draft?: ChatDraft
  messages: Message[]
  attachments: { hash: string; mime?: string; file: Asset }[]
}
type Change = { key: string; before: string | null; value: string | null }
type Group = { book: string; created?: boolean; removed?: string; changes: Change[] }
export interface Batch {
  version: 1
  parents: string[]
  depth: number
  time: number
  changes: Group[]
}
export interface History {
  catalog: Catalog
  deleted: Catalog
  heads: Set<string>
  depth: number
  conflicts: number
}

export function record<T>(sheet: Sheet | undefined, key: string) {
  const value = sheet?.get(key)
  return value === undefined ? undefined : (JSON.parse(value) as T)
}

function signature(sheet: Sheet) {
  return digest(JSON.stringify([...sheet].sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))))
}

export function changesSince(previous: History, current: Catalog): Batch | undefined {
  const changes: Group[] = []
  for (const [book, sheet] of current) {
    const source = previous.catalog.get(book)
    const fields: Change[] = []
    const keys = new Set([...(source?.keys() ?? []), ...sheet.keys()])
    for (const key of keys) {
      const old = source?.get(key)
      const value = sheet.get(key)
      if (value !== old)
        fields.push({ key, before: old === undefined ? null : digest(old), value: value ?? null })
    }
    if (fields.length) changes.push({ book, changes: fields, created: !source || undefined })
  }
  for (const [book, sheet] of previous.catalog) {
    if (book && !current.has(book)) changes.push({ book, removed: signature(sheet), changes: [] })
  }
  if (!changes.length) return undefined
  return {
    version: 1,
    parents: [...previous.heads].sort(),
    depth: previous.depth + 1,
    time: Date.now(),
    changes,
  }
}

function forkChat(value: string, id: string, book: string) {
  const previous = JSON.parse(value) as Conversation
  const alternate = (source: string) => digest(id + '/' + source)
  const messages = previous.messages.map((m) => ({
    ...m,
    id: alternate(m.id),
    chatId: id,
    clips: m.clips?.map((clip) => ({
      ...clip,
      image: clip.image?.replace(
        'folio://app/media/' + book + '/' + m.chatId + '/',
        'folio://app/media/' + book + '/' + id + '/',
      ),
      reply: clip.reply && { ...clip.reply, id: alternate(clip.reply.id) },
    })),
  }))
  const chat = {
    id,
    bookId: book,
    title: (previous.chat?.title ?? 'Draft') + ' (other version)',
    updated: previous.chat?.updated ?? 0,
  }
  return JSON.stringify({
    chat,
    draft: previous.draft,
    messages,
    attachments: previous.attachments,
  })
}

// Rillo normally gives an unsent first question a title when the reader
// switches chats. A remote change of selection bypasses that UI, so keep
// the displaced draft reachable in the conversation list here as well.
function keepDraft(sheet: Sheet, book: string, id: string, time: number) {
  const key = 'chat/' + id
  const thread = record<Conversation>(sheet, key)
  if (!thread?.draft?.text.trim() || thread.chat) return
  const chat = { id, bookId: book, title: clean(thread.draft.text).slice(0, 100), updated: time }
  sheet.set(key, JSON.stringify({ chat, ...thread }))
}

// Replay may interleave two offline branches as A1, B1, A2. B1 forks A1,
// but A2 supersedes A1 on its own branch. Retire only that exact copy,
// and only while nobody has edited it independently.
type Copies = Map<
  string,
  { book: string; key: string; value: string } | { book: string; signature: string }
>

function retireCopy(history: History, copies: Copies, source: string) {
  const copy = copies.get(source)
  if (!copy) return
  copies.delete(source)
  const sheet = history.catalog.get(copy.book)
  if (!sheet) return
  if ('key' in copy) {
    if (sheet.get(copy.key) !== copy.value) return
    sheet.delete(copy.key)
  } else {
    if (signature(sheet) !== copy.signature) return
    // A later batch may refer to this edition by its own ID.
    history.deleted.set(copy.book, sheet)
    history.catalog.delete(copy.book)
  }
  history.conflicts--
}

// Concurrent changes to the same item are replayed in the same order on
// every machine. Give the other copy a stable ID, including any nested IDs
// that must be unique in SQLite. An edit also wins against a concurrent delete.
function saveAlternative(
  history: History,
  copies: Copies,
  sheet: Sheet,
  book: string,
  change: Change,
  existing: string,
  time: number,
) {
  const { key } = change
  const prefix = book + '/' + key + '/'
  const id = digest(prefix + existing)
  const save = (key: string, value: string) => {
    sheet.set(key, value)
    copies.set(prefix + digest(existing), { book, key, value })
  }
  if (key.startsWith('mark/')) {
    const annotation = JSON.parse(existing) as Annotation
    annotation.mark.id = id
    save('mark/' + id, JSON.stringify(annotation))
  } else if (key.startsWith('chat/')) {
    save('chat/' + id, forkChat(existing, id, book))
  } else if (key === 'file') {
    const edition = JSON.parse(existing) as Edition
    const next = JSON.parse(change.value!) as Edition
    if ((edition.info.contentHash ?? book) === (next.info.contentHash ?? book)) return
    const copy: Sheet = new Map()
    for (const [name, value] of sheet)
      if (!name.includes('/') && name !== 'chatId') copy.set(name, value)
    const info = edition.info
    info.id = id
    info.contentHash ??= book
    if (info.previousFile) info.previousFile.contentHash ??= book
    delete info.starter
    copy.set('file', JSON.stringify(edition))
    copy.set(
      'title',
      JSON.stringify((record<string>(sheet, 'title') ?? info.name) + ' (other version)'),
    )
    history.catalog.set(id, copy)
    copies.set(prefix + digest(existing), { book: id, signature: signature(copy) })
  } else if (key === 'position') {
    const pos = JSON.parse(existing) as Position
    const other = JSON.parse(change.value!) as Position
    if (pos.page === other.page && pos.offset === other.offset) return
    const mark: Mark = {
      id,
      bookId: book,
      page: pos.page,
      offset: pos.offset,
      type: 'bookmark',
      color: 'yellow',
      quote: '',
      chapter: pos.chapter,
      note: 'Reading position on another computer',
      created: time,
    }
    save('mark/' + id, JSON.stringify({ mark }))
  } else return
  history.conflicts++
}

function apply(history: History, copies: Copies, group: Group, time: number) {
  const { book, created, removed, changes } = group
  if (book !== '' && !isObjectId(book)) throw new Error('Invalid sync book.')
  const current = history.catalog.get(book)
  if (removed !== undefined) {
    if (!book || !isObjectId(removed)) throw new Error('Invalid book removal.')
    if (current && signature(current) === removed) {
      history.deleted.set(book, current)
      history.catalog.delete(book)
    } else if (current) history.conflicts++
    return
  }
  const recovered = current || created ? undefined : history.deleted.get(book)
  if (recovered) history.conflicts++
  const sheet = current ?? recovered ?? new Map<string, string>()
  const priorSelection = record<string>(sheet, 'chatId')
  history.deleted.delete(book)
  history.catalog.set(book, sheet)
  for (const change of changes) {
    const { key, before, value } = change
    const actual = sheet.get(key)
    const conflict = before !== (actual === undefined ? null : digest(actual))
    if (conflict && before && copies.size)
      retireCopy(history, copies, book + '/' + key + '/' + before)
    if (value === (actual ?? null)) continue
    if (value === null) {
      if (!conflict) sheet.delete(key)
      else history.conflicts++
      continue
    }
    if (conflict && actual !== undefined) {
      // The same edition may have been imported independently on both devices.
      if (created && (key === 'added' || key === 'opened') && Number(actual) > Number(value))
        continue
      if (created && (key === 'favorite' || key === 'finished') && actual === 'true') continue
      if (created && (value === 'null' || value === '""')) continue
      if (
        created &&
        key === 'file' &&
        !JSON.parse(value).info.editId &&
        JSON.parse(actual).info.editId
      )
        continue
      saveAlternative(history, copies, sheet, book, change, actual, time)
    }
    sheet.set(key, value)
  }
  const selected = record<string>(sheet, 'chatId')
  if (priorSelection && priorSelection !== selected) keepDraft(sheet, book, priorSelection, time)
  if (selected)
    for (const { key } of changes) {
      if (key.startsWith('chat/') && key.slice(5) !== selected)
        keepDraft(sheet, book, key.slice(5), time)
    }
}

// A local batch was computed against every current head. Its result is
// exactly the captured catalog, even when the network is unavailable.
export function advance(previous: History, id: string, batch: Batch, catalog: Catalog): History {
  const deleted = new Map(previous.deleted)
  for (const group of batch.changes) {
    if (group.removed) deleted.set(group.book, previous.catalog.get(group.book)!)
    else deleted.delete(group.book)
  }
  return {
    catalog,
    deleted,
    heads: new Set([id]),
    depth: batch.depth,
    conflicts: previous.conflicts,
  }
}

// A complete, immutable batch names every head the author had integrated.
// Depth is checked against the actual parents, never inferred from clocks.
// Late arrivals may sort before an already applied branch, so replay the
// authenticated local cache in a deterministic topological order.
export function replay(batches: Map<string, Batch>): History {
  const copies: Copies = new Map()
  const result: History = {
    catalog: new Map([['', new Map()]]),
    deleted: new Map(),
    heads: new Set(),
    depth: 0,
    conflicts: 0,
  }
  const ordered = [...batches].sort(
    ([a, x], [b, y]) => x.depth - y.depth || x.time - y.time || (a < b ? -1 : 1),
  )
  for (const [id, batch] of ordered) {
    if (
      batch.version !== 1 ||
      !Array.isArray(batch.parents) ||
      !Array.isArray(batch.changes) ||
      !Number.isSafeInteger(batch.time)
    )
      throw new Error('This library needs a newer version of Rillo.')
    let depth = 1
    for (const parent of batch.parents) {
      const item = batches.get(parent)
      if (!item) throw new Error('Waiting for earlier library changes to finish syncing.')
      depth = Math.max(depth, item.depth + 1)
      result.heads.delete(parent)
    }
    if (depth !== batch.depth) throw new Error('Invalid sync history.')
    for (const group of batch.changes) apply(result, copies, group, batch.time)
    result.heads.add(id)
    result.depth = depth
  }
  return result
}
