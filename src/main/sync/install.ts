import type { DatabaseSync, StatementSync } from 'node:sqlite'
import { existsSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs'
import { copyFile, link, lstat, mkdir, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { randomUUID } from 'node:crypto'
import { promisify } from 'node:util'
import { gunzip } from 'node:zlib'
import { checkCanvas, rasterImage } from '../../shared/canvas'
import { invalid, isItemId } from './catalog'
import {
  record,
  type Annotation,
  type Catalog,
  type Conversation,
  type Cover,
  type Edition,
  type Sheet,
} from './journal'
import { digest, isObjectId } from './vault'
import type { Objects } from './objects'

interface Plan {
  token: string
  books: string[]
}
const expand = promisify(gunzip)
const maxArtwork = 64 * 1024 * 1024

// The old directories and a small swap journal survive a process crash.
// The same SQLite transaction that publishes the catalog records the token.
// On restart the token decides which complete set of files to retain.
export class Install {
  private stage: string
  private plan: Plan = { token: randomUUID(), books: [] }
  private attachments = new Map<string, string>()
  private statements = new Map<string, StatementSync>()

  constructor(
    private db: DatabaseSync,
    private books: string,
  ) {
    this.stage = join(books, '.receiving')
  }

  // A restore can insert thousands of notes in one transaction. Prepare
  // each query once for this install, then release it with the staging plan.
  private statement(sql: string) {
    let statement = this.statements.get(sql)
    if (!statement) {
      statement = this.db.prepare(sql)
      this.statements.set(sql, statement)
    }
    return statement
  }

  recover() {
    if (!existsSync(this.stage)) return
    const path = join(this.stage, 'publish.json')
    if (existsSync(path)) {
      const plan: Plan = JSON.parse(readFileSync(path, 'utf8'))
      const committed = this.statement('SELECT token FROM sync_install WHERE id=1').get()?.token
      if (committed !== plan.token) {
        for (const id of plan.books) {
          if (!isObjectId(id)) throw new Error(invalid)
          const target = join(this.books, id)
          const old = join(this.stage, 'old', id)
          const next = join(this.stage, 'new', id)
          if (existsSync(target) && !existsSync(next)) renameSync(target, next)
          if (existsSync(old)) renameSync(old, target)
        }
      }
      // Retire the plan before removing the rollback placeholders. A crash
      // during cleanup must never turn a restored directory into a new one.
      rmSync(path)
    }
    rmSync(this.stage, { recursive: true, force: true })
  }

  // Every replaced or removed book has a "new" directory, even when it
  // is only a placeholder for a deletion. This makes rollback idempotent.
  publish(next: Catalog) {
    if (!this.plan.books.length) return
    const tmp = join(this.stage, 'plan.tmp')
    writeFileSync(tmp, JSON.stringify(this.plan), { mode: 0o600, flush: true })
    renameSync(tmp, join(this.stage, 'publish.json'))
    for (const id of this.plan.books) {
      const target = join(this.books, id)
      if (existsSync(target)) renameSync(target, join(this.stage, 'old', id))
      if (next.has(id)) renameSync(join(this.stage, 'new', id), target)
      this.statement('DELETE FROM recognized WHERE book=?').run(id)
    }
    this.statement('INSERT OR REPLACE INTO sync_install VALUES(1,?)').run(this.plan.token)
  }

  async prepare(local: Catalog, next: Catalog, objects: Objects) {
    this.recover()
    await mkdir(join(this.stage, 'new'), { recursive: true, mode: 0o700 })
    await mkdir(join(this.stage, 'old'), { mode: 0o700 })
    for (const [id, sheet] of local)
      if (id && !next.has(id) && sheet.has('file')) {
        this.plan.books.push(id)
        await mkdir(join(this.stage, 'new', id), { mode: 0o700 })
      }
    for (const [id, sheet] of next) {
      if (!id) continue
      const old = local.get(id)
      if (old?.get('file') !== sheet.get('file') || old?.get('cover') !== sheet.get('cover')) {
        this.plan.books.push(id)
        await this.stageFiles(id, old, sheet, objects)
      }
      for (const [key, data] of sheet) {
        if (data === old?.get(key)) continue
        if (key.startsWith('mark/')) {
          const { artwork } = JSON.parse(data) as Annotation
          if (!artwork) continue
          if (!isObjectId(artwork.hash)) throw new Error(invalid)
          if (!this.attachments.has(artwork.hash)) {
            const bytes = await expand(await objects.getBuffer(artwork.file, maxArtwork), {
              maxOutputLength: maxArtwork,
            })
            if (digest(bytes) !== artwork.hash) throw new Error(invalid)
            const path = join(this.stage, artwork.hash)
            await writeFile(path, bytes, { flag: 'wx', mode: 0o600 })
            this.attachments.set(artwork.hash, path)
          }
          continue
        }
        if (!key.startsWith('chat/')) continue
        const thread = JSON.parse(data) as Conversation
        const previous = record<Conversation>(old, key)
        for (const { hash, mime, file } of thread.attachments) {
          if (!isObjectId(hash) || (mime !== undefined && !/^image\/(jpeg|png|webp)$/.test(mime)))
            throw new Error(invalid)
          if (
            previous?.attachments.some((a) => a.hash === hash && a.mime === mime) ||
            this.attachments.has(hash)
          )
            continue
          if (file.bytes > 32 * 1024 * 1024) throw new Error(invalid)
          const path = join(this.stage, hash)
          await objects.getFile(path, file, hash)
          this.attachments.set(hash, path)
        }
      }
    }
  }

  private async stageFiles(id: string, old: Sheet | undefined, sheet: Sheet, objects: Objects) {
    const { info, files } = record<Edition>(sheet, 'file')!
    const before = record<Edition>(old, 'file')
    const root = join(this.stage, 'new', id)
    await mkdir(root, { mode: 0o700 })
    for (const file of files) {
      const dir = join(root, file.revision ?? '')
      if (file.revision) await mkdir(dir, { mode: 0o700 })
      const prior = before?.files.find((f) => f.revision === file.revision)
      const version =
        info.editId === file.revision
          ? info
          : info.previousFile?.editId === file.revision
            ? info.previousFile
            : undefined
      const hash = version && (version.contentHash ?? id)
      for (const kind of ['original', 'converted'] as const) {
        const asset = file[kind]
        if (!asset) continue
        const name = kind === 'original' ? 'original.' + info.extension : 'converted'
        const target = join(dir, name)
        const source = join(this.books, id, file.revision ?? '', name)
        if (JSON.stringify(prior?.[kind]) === JSON.stringify(asset) && existsSync(source)) {
          if (!(await lstat(source)).isFile()) throw new Error(invalid)
          // Replacing a cover or advancing undo must not copy a large PDF.
          try {
            await link(source, target)
          } catch {
            await copyFile(source, target)
          }
        } else
          await objects.getFile(
            target,
            asset,
            (version?.packed ? 'converted' : 'original') === kind ? hash : undefined,
          )
      }
    }
    const cover = record<Cover>(sheet, 'cover')
    if (cover?.image) {
      const path = join(root, 'cover.jpg')
      const previous = join(this.books, id, 'cover.jpg')
      if (old?.get('cover') === sheet.get('cover') && existsSync(previous))
        await copyFile(previous, path)
      else await objects.getFile(path, cover.image)
    }
  }

  rows(local: Catalog, next: Catalog) {
    for (const [book, sheet] of local) {
      if (!book) continue
      const target = next.get(book)
      if (!target) {
        this.statement('DELETE FROM marks WHERE book=?').run(book)
        this.statement('DELETE FROM chats WHERE book=?').run(book)
        this.statement('DELETE FROM chat_state WHERE book=?').run(book)
        continue
      }
      for (const key of sheet.keys()) {
        if (target.has(key)) continue
        if (key.startsWith('mark/'))
          this.statement('DELETE FROM marks WHERE book=? AND id=?').run(book, key.slice(5))
        if (key.startsWith('chat/')) {
          this.statement('DELETE FROM chats WHERE book=? AND id=?').run(book, key.slice(5))
          this.statement('DELETE FROM chat_state WHERE book=? AND chat=?').run(book, key.slice(5))
        }
      }
    }
    for (const [book, sheet] of next) {
      if (!book) continue
      const old = local.get(book)
      for (const [key, data] of sheet) {
        if (old?.get(key) === data) continue
        if (key.startsWith('mark/')) this.annotation(book, key.slice(5), JSON.parse(data))
        if (key.startsWith('chat/')) this.conversation(book, key.slice(5), JSON.parse(data))
      }
    }
  }

  private annotation(book: string, id: string, { mark, items, artwork }: Annotation) {
    if (artwork) {
      const values = JSON.parse(readFileSync(this.attachments.get(artwork.hash)!, 'utf8'))
      if (values.image) mark.image = values.image
      if (mark.canvas) mark.canvas.preview = values.preview
      items = values.items
    }
    if (
      !isItemId(id) ||
      mark.id !== id ||
      mark.bookId !== book ||
      !Number.isSafeInteger(mark.page) ||
      typeof mark.note !== 'string' ||
      typeof mark.quote !== 'string'
    )
      throw new Error(invalid)
    if (mark.canvas) {
      if (!items?.length || !rasterImage(mark.canvas.preview) || !mark.canvas.key)
        throw new Error(invalid)
      checkCanvas(items)
    }
    const result = this.statement(
      'INSERT INTO marks VALUES(?,?,?,?) ON CONFLICT(id) DO UPDATE SET created=excluded.created,data=excluded.data WHERE book=excluded.book',
    ).run(id, book, mark.created, JSON.stringify(mark))
    if (!result.changes) throw new Error(invalid)
    if (mark.canvas)
      this.statement('INSERT OR REPLACE INTO canvases VALUES(?,?,?)').run(
        id,
        mark.canvas.key,
        JSON.stringify(items),
      )
    else this.statement('DELETE FROM canvases WHERE mark=?').run(id)
  }

  private conversation(
    book: string,
    id: string,
    { chat, draft, messages, attachments }: Conversation,
  ) {
    if (
      !isItemId(id) ||
      (chat && (chat.id !== id || chat.bookId !== book)) ||
      (!chat && (messages.length || attachments.length))
    )
      throw new Error(invalid)
    if (chat) {
      const result = this.statement(
        'INSERT INTO chats VALUES(?,?,?,?) ON CONFLICT(id) DO UPDATE SET updated=excluded.updated,data=excluded.data WHERE book=excluded.book',
      ).run(id, book, chat.updated, JSON.stringify(chat))
      if (!result.changes) throw new Error(invalid)
      this.statement('DELETE FROM messages WHERE chat=?').run(id)
      const add = this.statement('INSERT INTO messages VALUES(?,?,?,?)')
      for (const message of messages) {
        if (
          message.chatId !== id ||
          message.bookId !== book ||
          !isItemId(message.id) ||
          !['user', 'assistant'].includes(message.role) ||
          typeof message.text !== 'string'
        )
          throw new Error(invalid)
        add.run(message.id, id, message.time, JSON.stringify(message))
      }
      // When a conversation forks, some media now belong exclusively to
      // the other version. Do not silently attach them to both on recapture.
      for (const table of ['chat_media', 'chat_documents']) {
        const keep = new Set(
          attachments.filter((a) => !!a.mime === (table === 'chat_media')).map((a) => a.hash),
        )
        for (const row of this.statement('SELECT hash FROM ' + table + ' WHERE chat=?').all(id)) {
          if (!keep.has(String(row.hash)))
            this.statement('DELETE FROM ' + table + ' WHERE chat=? AND hash=?').run(
              id,
              String(row.hash),
            )
        }
      }
      for (const { hash, mime } of attachments) {
        const path = this.attachments.get(hash)
        if (!path) continue
        const bytes = readFileSync(path)
        if (mime)
          this.statement('INSERT OR IGNORE INTO chat_media VALUES(?,?,?,?)').run(
            id,
            hash,
            mime,
            bytes,
          )
        else
          this.statement('INSERT OR IGNORE INTO chat_documents VALUES(?,?,?)').run(id, hash, bytes)
      }
    } else this.statement('DELETE FROM chats WHERE book=? AND id=?').run(book, id)
    // A remote conversation cannot supply a grant. A local grant, if any,
    // remains bound to its original book and conversation only.
    if (draft)
      this.statement(
        'INSERT INTO chat_state (book,chat,draft) VALUES(?,?,?) ON CONFLICT(book,chat) DO UPDATE SET draft=excluded.draft',
      ).run(book, id, JSON.stringify(draft))
    else this.statement('UPDATE chat_state SET draft=NULL WHERE book=? AND chat=?').run(book, id)
  }
}
