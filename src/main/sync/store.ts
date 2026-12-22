import type { DatabaseSync } from 'node:sqlite'
import { rmSync } from 'node:fs'
import { dirname, join } from 'node:path'
import type { Storage } from '../storage'
import { capture, libraryFrom } from './catalog'
import { Install } from './install'
import type { Catalog } from './journal'
import type { Objects } from './objects'
import { isObjectId } from './vault'

export type Packet = { id: string; sealed: Buffer }
export type CanApply = (books: Set<string>) => boolean

export class SyncStore {
  private records = 0

  // Page turns and shelf changes only touch the library row. Track the
  // separate notes and chat tables so a large library stays cheap to read.
  invalidateRecords() {
    this.records++
  }
  get recordVersion() {
    return this.records
  }

  constructor(
    private db: DatabaseSync,
    private books: string,
    private storage: Storage,
    private starter: (id: string) => string,
  ) {
    db.exec(
      'CREATE TABLE IF NOT EXISTS sync_install(id INTEGER PRIMARY KEY CHECK(id=1), token TEXT NOT NULL);' +
        'CREATE TABLE IF NOT EXISTS sync_batches(library TEXT NOT NULL, id TEXT NOT NULL, sealed BLOB NOT NULL, pending INTEGER NOT NULL, PRIMARY KEY(library,id));',
    )
    new Install(db, books).recover()
  }

  get version() {
    return Number(this.db.prepare('SELECT total_changes() AS n').get()!.n)
  }

  estimate() {
    let size = 0
    for (const book of this.storage.library.books) {
      size += book.size + (book.contentSize ?? 0)
      if (book.previousFile) size += book.previousFile.size + (book.previousFile.contentSize ?? 0)
    }
    for (const table of [
      'library',
      'chat_documents',
      'chat_media',
      'messages',
      'canvases',
      'marks',
      'chats',
    ])
      size += Number(this.db.prepare('SELECT sum(length(data)) AS n FROM ' + table).get()!.n)
    return size
  }

  *packets(library: string, pendingOnly = false) {
    const select = this.db.prepare(
      'SELECT id,sealed FROM sync_batches WHERE library=?' + (pendingOnly ? ' AND pending=1' : ''),
    )
    for (const row of select.iterate(library))
      yield { id: String(row.id), sealed: Buffer.from(row.sealed as Uint8Array) }
  }

  private save(library: string, packet: Packet, pending: boolean) {
    this.db
      .prepare('INSERT INTO sync_batches VALUES(?,?,?,?)')
      .run(library, packet.id, packet.sealed, Number(pending))
  }

  queue(library: string, packet: Packet) {
    this.save(library, packet, true)
  }

  sent(library: string, id: string) {
    this.db.prepare('UPDATE sync_batches SET pending=0 WHERE library=? AND id=?').run(library, id)
  }

  clearDownloads(library: string) {
    // Keep the encrypted checkpoint and outbox for this library. Rejoining
    // without them would replay the local copy as a second, unrelated history.
    rmSync(this.downloads(library), { force: true, recursive: true })
  }

  downloads(library: string) {
    if (!isObjectId(library)) throw new Error('Invalid sync library.')
    return join(dirname(this.books), 'Sync downloads', library)
  }

  capture(base: Catalog, objects: Objects, reuseRecords: boolean) {
    return capture(this.storage, this.db, this.books, this.starter, base, objects, reuseRecords)
  }

  async install(
    library: string,
    local: Catalog,
    next: Catalog,
    packets: Packet[],
    objects: Objects,
    version: number,
    canApply: CanApply,
    signal: AbortSignal,
  ) {
    const changed = new Set<string>()
    for (const [book, sheet] of local) {
      const after = next.get(book)
      if (
        book &&
        (!after ||
          after.size !== sheet.size ||
          [...sheet].some(([key, value]) => after.get(key) !== value))
      )
        changed.add(book)
    }
    for (const book of next.keys()) if (book && !local.has(book)) changed.add(book)
    const ready = () => this.version === version && !this.storage.busyForSync && canApply(changed)
    if (!ready()) return false
    const catalog = libraryFrom(next, this.storage.library)
    const install = new Install(this.db, this.books)
    try {
      await install.prepare(local, next, objects)
      signal.throwIfAborted()
      // No awaits between this check and COMMIT. Reader callbacks and a
      // new import cannot interleave with publication of the staged files.
      if (!ready()) return false
      this.db.exec('BEGIN IMMEDIATE')
      try {
        install.rows(local, next)
        install.publish(next)
        this.db.prepare('UPDATE library SET data=? WHERE id=1').run(JSON.stringify(catalog))
        for (const packet of packets) this.save(library, packet, false)
        this.db.exec('COMMIT')
        this.storage.library = catalog
        this.invalidateRecords()
        return true
      } catch (e) {
        this.db.exec('ROLLBACK')
        throw e
      }
    } finally {
      install.recover()
    }
  }
}
