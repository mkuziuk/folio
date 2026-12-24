import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { mkdtemp, mkdir, writeFile, readFile, readdir, rm, rename } from 'node:fs/promises'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { DatabaseSync } from 'node:sqlite'
import { strFromU8, unzipSync } from 'fflate'
import type { Chat, Mark, Message } from '../src/shared/model'
import { defaultWidths } from '../src/shared/canvas'
import { Storage } from '../src/main/storage'
import { Engine, createLibrary, inspect, testConnection } from '../src/main/sync/engine'
import { FolderRemote, type Remote } from '../src/main/sync/remote'
import { Vault, approveRequest, acceptApproval, makeRequest, digest } from '../src/main/sync/vault'

let tmp: string, remote: FolderRemote, vault: Vault
const open: Storage[] = []
const allow = () => true
const quiet = () => {}
function device(name: string) {
  const db = new Storage(join(tmp, name), join(tmp, 'shelf'))
  open.push(db)
  const engine = new Engine(db.sync, vault)
  return { db, sync: (cloud: Remote = remote) => engine.run(cloud, allow, quiet), engine }
}
async function add(db: Storage, title = 'Proofs', contents = 'A proof by induction') {
  const path = join(tmp, title + '.txt')
  await writeFile(path, contents)
  const [book] = await db.import([path])
  return db.finish(
    book.info!.id,
    { title, author: 'Ada', cover: 'data:image/jpeg;base64,Y292ZXI=' },
    null,
  )
}
function note(bookId: string, id = 'note', note = 'The first proof'): Mark {
  return {
    id,
    bookId,
    type: 'note',
    page: 1,
    color: 'yellow',
    chapter: '',
    created: 1,
    quote: '',
    note,
  }
}

beforeEach(async () => {
  tmp = await mkdtemp(join(tmpdir(), 'rillo-sync-'))
  await mkdir(join(tmp, 'shelf'))
  await writeFile(join(tmp, 'shelf', 'catalog.json'), '[]')
  await mkdir(join(tmp, 'cloud'))
  remote = new FolderRemote(join(tmp, 'cloud'), new AbortController().signal)
  vault = new Vault()
  await createLibrary(remote, vault)
})
afterEach(async () => {
  vi.useRealTimers()
  for (const storage of open.splice(0)) storage.close()
  await rm(tmp, { recursive: true, force: true })
})

describe('encrypted library handoff', () => {
  it('keeps app scale, book access and drawing preferences on their own computer during sync', async () => {
    const a = device('A'),
      b = device('B')
    const { id } = await add(a.db)
    const local = {
      preventSpoilers: false,
      canvasWidths: { ...defaultWidths, pen: 7 },
      tabletTools: {
        pen: 'blue' as const,
        highlighter: 'yellow' as const,
        touch: true,
        widths: { ...defaultWidths, pen: 5 },
      },
    }
    a.db.update({ type: 'edit', ids: [id], changes: local })
    a.db.update({ type: 'settings', settings: { tabletWriting: true, appScale: 140 } })
    await a.sync()
    await b.sync()
    for (const key of Object.keys(local)) expect(b.db.book(id)).not.toHaveProperty(key)
    expect(b.db.library.settings.tabletWriting).toBe(false)
    expect(b.db.library.settings.appScale).toBe(100)
    b.db.update({ type: 'edit', ids: [id], changes: { favorite: true } })
    await b.sync()
    await a.sync()
    expect(a.db.book(id)).toMatchObject({ ...local, favorite: true })
    expect(a.db.library.settings.tabletWriting).toBe(true)
    expect(a.db.library.settings.appScale).toBe(140)
    expect(await remote.list('changes')).toHaveLength(2)
  })

  // Closing the source, moving it offline and restoring all attachments can
  // exceed five seconds on the hosted Windows Arm disk.
  it('restores book bytes, notes, vectors, preferences, chat media and drafts but no local capabilities', async () => {
    const a = device('A')
    const { id } = await add(a.db)
    a.db.update({ type: 'folder', folder: { id: 'math', name: 'Mathematics', color: 'ocean' } })
    a.db.update({ type: 'move', ids: [id], folder: 'math' })
    a.db.update({
      type: 'settings',
      settings: { appearance: 'dark', allowBookSearch: false, checkForUpdates: false },
    })
    a.db.update({
      type: 'edit',
      ids: [id],
      changes: {
        chatId: 'abc',
        favorite: true,
        position: { page: 2, pages: 3, fraction: 0.4, offset: 12, chapter: 'II' },
      },
    })
    const mark: Mark = {
      ...note(id),
      canvas: {
        key: 'original',
        label: 'Sine',
        description: '',
        preview: 'data:image/webp;base64,QQ==',
        items: [{ type: 'text', x: 1, y: 2, size: 18, color: 'blue', text: '$x^2$' }],
      },
    }
    a.db.putMark(mark)
    a.db.saveAccess(id, 'abc', { kind: 'folder', root: '/private/secret', ino: 1, dev: 1 })
    a.db.saveAccess(id, 'full', { kind: 'full' })
    a.db.saveDraft(id, 'abc', { text: 'follow-up', sharePage: false })
    a.db.saveChat({ bookId: id, id: 'full', title: 'Private', updated: 1 })
    const chat: Chat = { bookId: id, id: 'abc', title: 'Sums', updated: 2 }
    const msg: Message = {
      bookId: id,
      id: 'q',
      chatId: chat.id,
      role: 'user',
      text: 'Explain the theorem',
      time: 2,
      clips: [
        { kind: 'image', page: 1, label: 'Fig.', text: '', image: 'data:image/png;base64,QUJD' },
        {
          kind: 'file',
          page: 1,
          label: 'Paper',
          text: '',
          document: { kind: 'pdf', pages: 1, bytes: Buffer.from('attached') },
        },
      ],
    }
    const saved = a.db.saveMessage(msg, chat)
    a.db.saveRecognition(id, 1, [])
    await a.sync()
    const files = await remote.list('objects')
    expect(files.length).toBe(4)
    for (const kind of ['changes', 'objects'] as const) {
      for (const name of await remote.list(kind)) {
        const bytes = await remote.read(kind + '/' + name, 100000)
        for (const word of [
          'induction',
          'secret',
          'Explain',
          'theorem',
          'follow-up',
          'attached',
          'Mathematics',
          'Sine',
          vault.key,
        ])
          expect(bytes!.includes(word)).toBe(false)
      }
    }
    open.splice(open.indexOf(a.db), 1)
    a.db.close()
    await rename(join(tmp, 'A'), join(tmp, 'offline'))
    vault = new Vault(vault.key, (await inspect(remote))!)
    const b = device('B')
    expect((await b.sync()).applied).toBe(true)
    expect(b.db.book(id)).toMatchObject({
      folder: 'math',
      chatId: 'abc',
      favorite: true,
      position: { page: 2, offset: 12 },
    })
    expect(b.db.library.settings).toMatchObject({
      appearance: 'dark',
      allowBookSearch: true,
      checkForUpdates: true,
    })
    expect(await readFile(b.db.file(id, 'cover'), 'utf8')).toBe('cover')
    expect(await readFile(b.db.file(id, 'original'), 'utf8')).toBe('A proof by induction')
    expect(b.db.canvas(id, 'note', 'original')).toEqual(mark.canvas!.items)
    expect(b.db.chatState(id, 'abc')).toEqual({ draft: { text: 'follow-up', sharePage: false } })
    expect(b.db.chatState(id, 'full').access).toBeUndefined()
    expect(b.db.recognized(id)).toEqual([])
    expect(b.db.history('abc')).toEqual([saved])
    expect(b.db.resolveClips(id, saved.clips!)[0].image).toBe('data:image/png;base64,QUJD')
    expect(
      Buffer.from(b.db.chatDocument(id, 'abc', saved.clips![1].document!.hash!)).toString(),
    ).toBe('attached')
    const again = new Engine(b.db.sync, vault)
    await again.run(remote, allow, quiet)
    expect(await remote.list('changes')).toHaveLength(1)
    b.db.update({ type: 'edit', ids: [id], changes: { opened: 123 } })
    await b.sync()
    expect(await remote.list('changes')).toHaveLength(2)
    expect(await remote.list('objects')).toEqual(files)
  }, 15000)

  // Ten sync passes across three on-disk libraries can exceed the five-second
  // default on Windows runners, particularly when closing and deleting files.
  it('keeps both libraries and merges independent and conflicting edits, even on a late join', async () => {
    const a = device('A'),
      b = device('B')
    const { id } = await add(a.db)
    await add(b.db)
    const other = await add(b.db, 'Other', 'A second book')
    a.db.putMark(note(id))
    b.db.putMark(note(id, 'local', 'single'))
    const chat: Chat = { id: 'chat', bookId: id, title: 'A question', updated: 1 }
    const message: Message = {
      id: 'start',
      bookId: id,
      chatId: 'chat',
      role: 'user',
      time: 1,
      text: 'Why?',
    }
    a.db.saveMessage(message, chat)
    await a.sync()
    await b.sync()
    await a.sync()
    for (const { db } of [a, b]) {
      expect(db.library.books).toHaveLength(2)
      expect(db.marks(id)).toHaveLength(2)
    }
    a.db.putMark(note(id, 'note', 'A'))
    b.db.putMark(note(id, 'note', 'B'))
    a.db.update({ type: 'edit', ids: [id], changes: { title: 'A new title' } })
    b.db.update({ type: 'edit', ids: [id], changes: { favorite: true } })
    a.db.saveMessage({ ...message, id: 'first', time: 2, text: 'First continuation' })
    b.db.saveMessage({ ...message, id: 'second', time: 3, text: 'Second continuation' })
    await Promise.all([a.sync(), b.sync()])
    await a.sync()
    await b.sync()
    const c = device('C')
    await c.sync()
    for (const { db } of [a, b, c]) {
      expect(db.book(id)).toMatchObject({ favorite: true, title: 'A new title' })
      expect(
        db
          .marks(id)
          .map((m) => m.note)
          .sort(),
      ).toEqual(['A', 'B', 'single'])
      expect(db.chats(id)).toHaveLength(2)
      expect(
        db
          .chats(id)
          .map((x) => db.history(x.id).at(-1)?.text)
          .sort(),
      ).toEqual(['First continuation', 'Second continuation'])
    }
    a.db.removeMark('local')
    a.db.update({ type: 'remove', ids: [other.id] })
    await a.sync()
    await b.sync()
    expect(b.db.marks(id)).toHaveLength(2)
    expect(b.db.library.books.map((b) => b.id)).toEqual([id])
    await expect(readFile(join(tmp, 'B', 'Books', other.id, 'original.txt'))).rejects.toMatchObject(
      { code: 'ENOENT' },
    )
  }, 15000)

  it('holds back partial restores, detects missing history and never rolls back a local edit during download', async () => {
    const a = device('A'),
      b = device('B')
    const first = await add(a.db)
    await a.sync()
    const files = await readdir(join(tmp, 'cloud', 'Rillo', 'objects'))
    const file = join(tmp, 'cloud', 'Rillo', 'objects', files[0])
    const original = await readFile(file)
    await writeFile(file, original.subarray(0, 12))
    await expect(b.sync()).rejects.toThrow('incomplete')
    expect(b.db.library.books).toHaveLength(0)
    expect(await readdir(join(tmp, 'B', 'Books'))).toEqual([])
    await writeFile(file, original)
    const result = await b.engine.run(remote, allow, (message) => {
      if (message.startsWith('Downloading'))
        b.db.update({ type: 'settings', settings: { view: 'list' } })
    })
    expect(result.pending).toBe(true)
    expect(b.db.library.books).toHaveLength(0)
    await b.sync()
    expect(b.db.library.settings.view).toBe('list')
    expect(b.db.book(first.id)).toBeTruthy()
    await rm(join(tmp, 'cloud', 'Rillo', 'changes', (await remote.list('changes'))[0]))
    await expect(b.sync()).rejects.toThrow('missing')
    expect(b.db.book(first.id)).toBeTruthy()
  })

  // This handoff also writes and reopens the book across three libraries.
  it('keeps unsent first questions reachable when two devices select different conversations offline', async () => {
    const a = device('A'),
      b = device('B')
    const { id } = await add(a.db)
    await a.sync()
    await b.sync()
    for (const [db, chatId] of [
      [a.db, 'one'],
      [b.db, 'two'],
    ] as const) {
      db.update({ type: 'edit', ids: [id], changes: { chatId } })
      db.saveDraft(id, chatId, { text: 'Draft ' + chatId, sharePage: false })
    }
    await a.sync()
    await b.sync()
    await a.sync()
    const c = device('C')
    await c.sync()
    for (const { db } of [a, b, c]) {
      const selected = db.book(id).chatId!
      db.discardEmptyChats(id, selected)
      const other = selected === 'one' ? 'two' : 'one'
      expect(db.chats(id)).toContainEqual(
        expect.objectContaining({ id: other, title: 'Draft ' + other }),
      )
      for (const chat of ['one', 'two'])
        expect(db.chatState(id, chat).draft?.text).toBe('Draft ' + chat)
    }
  }, 15000)

  // Both revision merges write book files across three libraries. On hosted
  // Windows Arm disks each can take longer than the default five seconds.
  it('keeps divergent book edits and their own undo versions after an offline merge', async () => {
    const a = device('A'),
      b = device('B')
    const { id } = await add(a.db)
    const edit = async (db: Storage, version: string) => {
      const file = join(tmp, 'edit.txt')
      await writeFile(file, version)
      const changed = await db.stageRevision(id, file, new AbortController().signal, true)
      db.commitBookEdit(id, changed.info!.id)
    }
    await edit(a.db, 'Version 1')
    await a.sync()
    await b.sync()
    await edit(a.db, 'A version 2')
    await edit(b.db, 'B version 2')
    await a.sync()
    await b.sync()
    await a.sync()
    const c = device('C')
    await c.sync()
    for (const { db } of [a, b, c]) {
      expect(db.library.books).toHaveLength(2)
      const bytes = await Promise.all(
        db.library.books.map((book) => readFile(db.file(book.id, 'original'), 'utf8')),
      )
      expect(bytes.sort()).toEqual(['A version 2', 'B version 2'])
    }
    for (const book of c.db.library.books) {
      c.db.undoBookEdit(book.id, book.editId!)
      expect(await readFile(c.db.file(book.id, 'original'), 'utf8')).toBe('Version 1')
    }
    await c.sync()
    await a.sync()
    for (const book of a.db.library.books)
      expect(await readFile(a.db.file(book.id, 'original'), 'utf8')).toBe('Version 1')
  }, 15000)

  it('keeps only the latest edits when one computer syncs several times before the other reconnects', async () => {
    vi.useFakeTimers({ toFake: ['Date'] })
    const a = device('A'),
      b = device('B')
    const { id } = await add(a.db)
    for (const key of ['note', 'deleted', 'same']) a.db.putMark(note(id, key))
    a.db.saveChat({ id: 'chat', bookId: id, title: 'Initial', updated: 1 })
    await a.sync()
    await b.sync()
    const edit = async (db: Storage, title: string, page: number) => {
      db.putMark(note(id, 'note', title))
      db.putMark(note(id, 'same', page === 10 ? 'Obsolete' : 'Agreed'))
      if (page === 20) db.removeMark('deleted')
      else db.putMark(note(id, 'deleted', title + ' vs deletion'))
      db.saveChat({ id: 'chat', bookId: id, title, updated: page })
      db.update({
        type: 'edit',
        ids: [id],
        changes: { position: { page, pages: 100, chapter: 'Proofs', fraction: page / 100 } },
      })
      const file = join(tmp, 'revision.txt')
      await writeFile(file, title)
      const revision = await db.stageRevision(id, file, new AbortController().signal, true)
      db.commitBookEdit(id, revision.info!.id)
    }
    await edit(a.db, 'Obsolete', 10)
    await a.sync()
    await edit(a.db, 'A', 20)
    await a.sync()
    vi.setSystemTime(Date.now() + 1000)
    await edit(b.db, 'B', 30)
    await b.sync()
    await a.sync()
    const c = device('C')
    await c.sync()
    for (const { db } of [a, b, c]) {
      const marks = db.marks(id)
      expect(
        marks
          .filter((m) => m.type === 'note')
          .map((m) => m.note)
          .sort(),
      ).toEqual(['A', 'Agreed', 'B', 'B vs deletion'])
      const pages = marks.filter((m) => m.type === 'bookmark').map((m) => m.page)
      expect([...pages, db.book(id).position!.page].sort()).toEqual([20, 30])
      expect(
        db
          .chats(id)
          .map((chat) => chat.updated)
          .sort(),
      ).toEqual([20, 30])
      const files = await Promise.all(
        db.library.books.map((book) => readFile(db.file(book.id, 'original'), 'utf8')),
      )
      expect(files.sort()).toEqual(['A', 'B'])
    }
  }, 15000)

  it('keeps a reader’s edit to a conflict copy when its original branch advances', async () => {
    vi.useFakeTimers({ toFake: ['Date'] })
    const a = device('A'),
      b = device('B')
    const { id } = await add(a.db)
    a.db.putMark(note(id))
    await a.sync()
    await b.sync()
    a.db.putMark(note(id, 'note', 'Early edit'))
    await a.sync()
    vi.setSystemTime(Date.now() + 1000)
    b.db.putMark(note(id, 'note', 'B'))
    await b.sync()
    const copy = b.db.marks(id).find((m) => m.note === 'Early edit')!
    b.db.putMark({ ...copy, note: 'Edited copy' })
    await b.sync()
    vi.setSystemTime(Date.now() + 1000)
    a.db.putMark(note(id, 'note', 'A'))
    await a.sync()
    await b.sync()
    for (const { db } of [a, b]) {
      expect(
        db
          .marks(id)
          .map((m) => m.note)
          .sort(),
      ).toEqual(['A', 'B', 'Edited copy'])
    }
  })

  it('keeps the previous page as a bookmark and a concurrently edited book after deletion', async () => {
    const a = device('A'),
      b = device('B')
    const { id } = await add(a.db)
    await a.sync()
    await b.sync()
    for (const [db, page] of [
      [a.db, 40],
      [b.db, 120],
    ] as const) {
      db.update({
        type: 'edit',
        ids: [id],
        changes: {
          position: { page, pages: 200, chapter: 'Series', fraction: page / 200, offset: 2 },
        },
      })
    }
    await a.sync()
    await b.sync()
    await a.sync()
    for (const { db } of [a, b]) {
      const marks = db.marks(id)
      expect(marks).toHaveLength(1)
      expect(marks[0].type).toBe('bookmark')
      expect([marks[0].page, db.book(id).position!.page].sort((a, b) => a - b)).toEqual([40, 120])
    }
    a.db.update({ type: 'remove', ids: [id] })
    b.db.putMark(note(id))
    await a.sync()
    await b.sync()
    await a.sync()
    expect(a.db.book(id)).toBeTruthy()
    expect(a.db.marks(id).find((m) => m.id === 'note')).toEqual(note(id))
    expect(await readFile(a.db.file(id, 'original'), 'utf8')).toBe('A proof by induction')
  })

  it('retries the same outgoing change after a connection loss and a restart', async () => {
    const a = device('A')
    const { id } = await add(a.db)
    const put = remote.put.bind(remote)
    remote.put = async (path, data) => {
      const sent = await put(path, data)
      if (path.startsWith('changes/')) throw new Error('upload interrupted')
      return sent
    }
    await expect(a.sync()).rejects.toThrow('interrupted')
    const changes = await remote.list('changes')
    expect(changes).toHaveLength(1)
    remote.put = put
    a.db.close()
    open.splice(open.indexOf(a.db), 1)
    const again = device('A')
    await again.sync()
    expect(await remote.list('changes')).toEqual(changes)
    const b = device('B')
    await b.sync()
    expect(b.db.book(id).title).toBe('Proofs')
    expect([...again.db.sync.packets(vault.header.id, true)]).toHaveLength(0)
  })

  it('waits for the reader to leave a modified book without blocking unrelated books', async () => {
    const a = device('A'),
      b = device('B')
    const first = await add(a.db)
    await a.sync()
    await b.sync()
    const stillReading = (changed: Set<string>) => !changed.has(first.id)
    const other = await add(a.db, 'Algebra', 'New material')
    await a.sync()
    expect((await b.engine.run(remote, stillReading, quiet)).applied).toBe(true)
    expect(b.db.book(other.id).title).toBe('Algebra')
    a.db.putMark(note(first.id))
    await a.sync()
    expect((await b.engine.run(remote, stillReading, quiet)).pending).toBe(true)
    expect(b.db.marks(first.id)).toHaveLength(0)
    await b.sync()
    expect(b.db.marks(first.id)).toHaveLength(1)
  })

  it('resumes authenticated blocks across restarts without making a partial book visible', async () => {
    const a = device('A'),
      b = device('B')
    const block = 4 * 1024 * 1024
    const text = 'a'.repeat(block) + 'b'.repeat(block) + 'tail'
    const { id } = await add(a.db, 'Big book', text)
    await a.sync()
    const original = remote.read.bind(remote)
    const paths: string[] = []
    remote.read = async (path, max) => {
      if (path.startsWith('objects/')) {
        paths.push(path)
        if (paths.length === 3) throw new Error('offline')
      }
      return original(path, max)
    }
    await expect(b.sync()).rejects.toThrow('offline')
    expect(b.db.library.books).toHaveLength(0)
    expect(await readdir(join(tmp, 'B', 'Books'))).toEqual([])
    const downloads = b.db.sync.downloads(vault.header.id)
    expect(await readdir(downloads)).toHaveLength(1)
    b.db.close()
    open.splice(open.indexOf(b.db), 1)
    const again = device('B')
    await again.sync()
    expect(paths.filter((path) => path === paths[0])).toHaveLength(1)
    expect(paths.filter((path) => path === paths[1])).toHaveLength(1)
    expect(paths.filter((path) => path === paths[2])).toHaveLength(2)
    expect(await readFile(again.db.file(id, 'original'), 'utf8')).toEqual(text)
    await expect(readdir(downloads)).rejects.toMatchObject({ code: 'ENOENT' })
  })

  it('keeps large clippings and editable sketches separate from text-only note changes', async () => {
    const a = device('A'),
      b = device('B')
    const { id } = await add(a.db)
    const image = 'data:image/png;base64,' + Buffer.alloc(100000, 42).toString('base64')
    const mark: Mark = {
      ...note(id),
      image,
      canvas: {
        key: 'large',
        label: 'Illustrated diagram',
        description: '',
        preview: image,
        items: [
          {
            type: 'image',
            src: image,
            x: 80,
            y: 0,
            width: 320,
            height: 200,
            crop: { left: 0.2, top: 0, right: 1, bottom: 1 },
          },
        ],
      },
    }
    a.db.putMark(mark)
    await a.sync()
    const assets = await remote.list('objects')
    expect(assets).toHaveLength(3)
    await b.sync()
    expect(b.db.marks(id)[0].image === image).toBe(true)
    expect(b.db.canvas(id, 'note', 'large')).toEqual(mark.canvas!.items)
    expect(b.db.marks(id)[0].canvas?.preview === image).toBe(true)
    const again = new Engine(b.db.sync, vault)
    await again.run(remote, allow, quiet)
    expect(await remote.list('changes')).toHaveLength(1)
    b.db.putMark({ ...b.db.marks(id)[0], note: 'New caption' })
    await b.sync()
    await a.sync()
    expect(a.db.marks(id)[0].note).toBe('New caption')
    expect(await remote.list('objects')).toEqual(assets)
  })

  it('restores illustrated Markdown revisions and the original embedded image without source files', async () => {
    const a = device('A'),
      b = device('B')
    const file = join(tmp, 'Equations.md'),
      plot = join(tmp, 'plot.png')
    await writeFile(file, '![Original](plot.png)')
    await writeFile(plot, 'sine graph')
    const [item] = await a.db.import([file])
    const { id } = await a.db.finish(item.info!.id, { title: 'Equations', author: '' }, null)
    await rm(plot)
    const update = 'Updated\n\n![Sine](plot.png)'
    await writeFile(file, update)
    const edit = await a.db.stageRevision(id, file, new AbortController().signal, true)
    a.db.commitBookEdit(id, edit.info!.id)
    await rm(file)
    await a.sync()
    await b.sync()
    const content = () => readFile(b.db.file(id, 'content')).then((bytes) => unzipSync(bytes))
    const after = await content()
    expect(strFromU8(after['index.md'])).toBe(update)
    expect(strFromU8(after['plot.png'])).toBe('sine graph')
    b.db.undoBookEdit(id, edit.info!.id)
    expect(strFromU8((await content())['plot.png'])).toBe('sine graph')
    expect(await readFile(b.db.file(id, 'original'), 'utf8')).toBe('![Original](plot.png)')
    await b.sync()
    await a.sync()
    expect(await readFile(a.db.file(id, 'original'), 'utf8')).toBe('![Original](plot.png)')
  })

  it('transfers starter books to a computer without the matching bundled samples', async () => {
    const id = digest('sample text')
    const shelf = join(tmp, 'shelf')
    await writeFile(join(shelf, 'example.epub'), 'sample text')
    await writeFile(join(shelf, 'example.jpg'), 'cover image')
    await writeFile(
      join(shelf, 'catalog.json'),
      JSON.stringify([
        { id: 'example', hash: id, title: 'Sample', author: 'A', folder: 'novels', size: 11 },
      ]),
    )
    const a = device('A')
    a.db.samplesVisible(true)
    await a.sync()
    await writeFile(join(shelf, 'catalog.json'), '[]')
    const b = device('B')
    await b.sync()
    expect(await readFile(b.db.file(id, 'content'), 'utf8')).toBe('sample text')
    expect(await readFile(b.db.file(id, 'cover'), 'utf8')).toBe('cover image')
    b.db.samplesVisible(false)
    await b.sync()
    await a.sync()
    expect(a.db.library.books).toHaveLength(0)
  })

  it.each(['before swap', 'between renames', 'after swap', 'after commit'])(
    'recovers complete files on startup following a crash %s',
    async (phase) => {
      const a = device('A')
      const { id } = await add(a.db)
      a.db.close()
      open.splice(open.indexOf(a.db), 1)
      const profile = join(tmp, 'A')
      const root = join(profile, 'Books'),
        stage = join(root, '.receiving')
      const old = join(stage, 'old', id),
        next = join(stage, 'new', id),
        target = join(root, id)
      await mkdir(join(stage, 'old'), { recursive: true })
      await mkdir(next, { recursive: true })
      await writeFile(join(next, 'cover.jpg'), 'new cover')
      await writeFile(join(next, 'original.txt'), 'A proof by induction')
      await writeFile(
        join(stage, 'publish.json'),
        JSON.stringify({ token: 'restoring', books: [id] }),
      )
      if (phase !== 'before swap') await rename(target, old)
      if (phase === 'after swap' || phase === 'after commit') await rename(next, target)
      if (phase === 'after commit') {
        const db = new DatabaseSync(join(profile, 'Rillo.sqlite3'))
        db.exec("INSERT INTO sync_install VALUES(1,'restoring')")
        db.close()
      }
      const restored = device('A')
      expect(await readdir(root)).toEqual([id])
      expect(await readFile(restored.db.file(id, 'original'), 'utf8')).toBe('A proof by induction')
      expect(await readFile(restored.db.file(id, 'cover'), 'utf8')).toBe(
        phase === 'after commit' ? 'new cover' : 'cover',
      )
    },
  )

  it('links computers asynchronously and rejects a different recovery key or fingerprint', async () => {
    const header = (await inspect(remote))!
    await testConnection(remote, vault)
    expect(() => new Vault(new Vault().key, header)).toThrow('doesn’t match')
    const { request, pairing } = await makeRequest(header.id)
    expect(() => approveRequest(vault, 'wrong', request)).toThrow('code')
    const envelope = approveRequest(vault, pairing.code, request)
    expect(acceptApproval(header, pairing, envelope).key).toBe(vault.key)
    expect(() => acceptApproval(header, { ...pairing, expires: 0 }, envelope)).toThrow('expired')
  })
})
