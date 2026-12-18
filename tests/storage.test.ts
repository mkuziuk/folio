import { afterEach, beforeEach, describe, it, expect } from 'vitest'
import { mkdtemp, readFile, writeFile, mkdir, rm, readdir, symlink } from 'node:fs/promises'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import type { Chat, Mark, Message, OCRLine } from '../src/shared/model'
import { strToU8, zipSync, unzipSync } from 'fflate'
import { WritingSession } from '../src/main/writing'
import { Storage } from '../src/main/storage'

let temp: string, db: Storage, source: string
const connect = () => new Storage(join(temp, 'profile'), join(temp, 'shelf'))
beforeEach(async () => {
  temp = await mkdtemp(join(tmpdir(), 'folio-storage-'))
  await mkdir(join(temp, 'shelf'))
  await writeFile(join(temp, 'shelf', 'catalog.json'), '[]')
  source = join(temp, 'The_River.txt')
  await writeFile(source, 'Water flows west.\n\nThe boat is copper.')
  db = connect()
})
afterEach(async () => {
  db.close()
  await rm(temp, { recursive: true, force: true })
})
async function add() {
  const [file] = await db.import([source])
  expect(file.error).toBeUndefined()
  expect(file.info?.id).toMatch(/^[a-f0-9]{64}$/)
  return db.finish(file.info!.id, { title: '  The  River\n', author: 'A. Gray' }, null)
}

describe('library storage', () => {
  it('revises Markdown while retaining the imported illustrations, even if the source moved', async () => {
    const path = join(temp, 'Notes.md')
    const original = '![Illustration](diagram.png)'
    await writeFile(path, original)
    await writeFile(join(temp, 'diagram.png'), 'original picture')
    const [item] = await db.import([path])
    expect(item.info?.packed).toBe(true)
    const source = await db.finish(item.info!.id, { title: 'Notes', author: '' }, null)
    await rm(join(temp, 'diagram.png'))
    const session = new WritingSession(db, source.id, 'conversation', join(temp, 'draft'))
    const copy = await session.prepare()
    expect(await session.prepare()).toBe(copy)
    await expect(session.stage()).rejects.toThrow('unchanged')
    await writeFile(copy, 'Added text.\n' + original)
    const tool = await session.stage()
    if (tool.name !== 'save_book_revision') throw new Error('Expected a revision')
    const added = await db.finish(tool.info.id, { title: 'Revision', author: '' }, null)
    const files = unzipSync(await readFile(db.file(added.id, 'content')))
    expect(files['diagram.png']).toEqual(strToU8('original picture'))
    expect(files['index.md']).toEqual(strToU8('Added text.\n' + original))
    expect(await readFile(path, 'utf8')).toBe(original)
    expect(await readFile(db.file(source.id, 'original'), 'utf8')).toBe(original)
    await session.revoke()
    expect(await readdir(temp)).not.toContain('draft')
    await expect(session.prepare()).rejects.toThrow()
  })

  it('rejects empty or redirected drafts before staging a new edition', async () => {
    const book = await add()
    const session = new WritingSession(db, book.id, 'c', join(temp, 'editing'))
    await expect(session.stage()).rejects.toThrow('Prepare')
    const draft = await session.prepare()
    await writeFile(draft, '')
    await expect(session.stage()).rejects.toThrow('regular')
    await rm(draft)
    await symlink(join(temp, 'shelf'), draft, 'junction')
    await expect(session.stage()).rejects.toThrow('regular')
    await session.revoke()
    expect(await readdir(temp)).not.toContain('editing')
    expect(await readFile(db.file(book.id, 'original'), 'utf8')).toContain('copper')
  })

  it('revokes an in-flight book copy immediately and waits for draft cleanup', async () => {
    const book = await add()
    const session = new WritingSession(db, book.id, 'c', join(temp, 'editing'))
    const copying = session.prepare()
    const cleanup = session.revoke()
    await expect(session.prepare()).rejects.toThrow()
    await expect(copying).rejects.toThrow()
    await cleanup
    expect(await readdir(temp)).not.toContain('editing')
    expect(await readFile(db.file(book.id, 'original'), 'utf8')).toContain('copper')
  })

  it('stops folder and archive imports without deleting previous staging or original files', async () => {
    const [existing] = await db.import([source])
    const folder = join(temp, 'Dropped')
    await mkdir(folder)
    const entries = Object.fromEntries(
      Array.from({ length: 10 }, (_, i) => [`Paper ${i}.pdf`, strToU8('A different paper ' + i)]),
    )
    for (const [file, bytes] of Object.entries(entries)) await writeFile(join(folder, file), bytes)
    const zip = join(temp, 'Dropped.zip')
    await writeFile(zip, zipSync(entries))
    for (const input of [folder, zip]) {
      const cancel = new AbortController()
      const events: number[] = []
      const results = await db.import([input], cancel.signal, (count) => {
        events.push(count)
        if (count === 3) cancel.abort()
      })
      expect(events).toEqual([1, 2, 3])
      expect(results).toEqual([])
      expect(await readdir(join(temp, 'profile', 'Imports'))).toEqual([existing.info!.id])
    }
    expect(await readdir(folder)).toHaveLength(10)
    expect(await readFile(join(folder, 'Paper 0.pdf'), 'utf8')).toBe('A different paper 0')
    const book = await db.finish(existing.info!.id, { title: 'The River', author: '' }, null)
    expect(db.book(book.id).title).toBe('The River')
    const retry = await db.import([folder])
    expect(retry.every((r) => r.info && !r.pendingId)).toBe(true)
    await db.abandonPending()
    expect(await readdir(join(temp, 'profile', 'Imports'))).toEqual([])
    expect(await readFile(db.file(book.id, 'original'), 'utf8')).toContain('copper')
  })
  it('keeps original files, deduplicates by content and preserves state across launches', async () => {
    const b = await add()
    expect(b.title).toBe('The River')
    const copy = join(temp, 'Another name.txt')
    await writeFile(copy, await readFile(source))
    const [existing] = await db.import([copy])
    expect(existing.duplicate?.id).toBe(b.id)
    expect(db.library.books.length).toBe(1)
    db.update({ type: 'folder', folder: { id: 'field', name: 'Field notes', color: 'clay' } })
    db.update({ type: 'move', ids: [b.id], folder: 'field' })
    db.update({
      type: 'edit',
      ids: [b.id],
      changes: {
        favorite: true,
        position: { page: 12, pages: 24, fraction: 0.49, chapter: 'North', offset: 8121 },
      },
    })
    await writeFile(source, 'Changed original')
    db.close()
    db = connect()
    expect(db.book(b.id)).toMatchObject({
      folder: 'field',
      favorite: true,
      position: { offset: 8121 },
    })
    expect(await readFile(db.file(b.id, 'content'), 'utf8')).toContain('copper')
    db.update({ type: 'remove', ids: [b.id] })
    expect(await readFile(source, 'utf8')).toBe('Changed original')
    expect(await readdir(join(temp, 'profile', 'Books'))).toHaveLength(0)
    expect(() => db.file(b.id, 'original')).toThrow()
  })
  it('keeps annotations, chat messages and recognized text scoped to the book', async () => {
    const { id: bookId } = await add()
    const mark: Mark = {
      id: 'n',
      bookId,
      type: 'note',
      page: 4,
      quote: 'boat',
      note: 'Study this',
      chapter: 'North',
      created: 20,
      color: 'mint',
    }
    const chat: Chat = { id: 'c', bookId, title: 'Why?', updated: 210 }
    const message: Message = {
      id: 'm',
      bookId,
      role: 'user',
      text: 'Question',
      time: 220,
      chatId: 'c',
    }
    const lines: OCRLine[] = [{ text: 'Tide', box: { x: 0.5, y: 0.6, w: 0.2, h: 0.08 } }]
    db.putMark(mark)
    db.saveChat(chat)
    db.saveChat({ ...chat, updated: 230 })
    db.saveMessage(message)
    db.saveMessage({ ...message, id: 'second', time: 240, role: 'assistant', text: 'Answer' })
    db.saveRecognition(bookId, 5, lines)
    db.close()
    db = connect()
    expect(db.marks(bookId)).toEqual([mark])
    expect(db.recognized(bookId)).toEqual([{ page: 5, lines }])
    expect(db.chats(bookId)).toEqual([{ ...chat, updated: 230 }])
    expect(db.history(chat.id).map((m) => m.text)).toEqual(['Question', 'Answer'])
    expect(() => db.saveMessage({ ...message, bookId: 'another' })).toThrow('Conversation')
    db.update({ type: 'remove', ids: [bookId] })
    expect(db.marks(bookId)).toEqual([])
    expect(db.chats(bookId)).toEqual([])
    expect(db.history(chat.id)).toEqual([])
    await add()
    expect(db.recognized(bookId)).toEqual([])
  })
  it('cleans abandoned imports and handles malformed files without a partial entry', async () => {
    const empty = join(temp, 'Empty.epub')
    const unsupported = join(temp, 'story.bin')
    await writeFile(empty, '')
    await writeFile(unsupported, 'Unknown')
    const files = await db.import([source, empty, unsupported])
    expect(files[1].error).toMatch(/empty/)
    expect(files[2].error).toMatch(/Unsupported/)
    const id = files[0].info!.id
    await expect(
      db.finish(id, { title: 'book', author: '', cover: 'file:///invalid' }, null),
    ).rejects.toThrow('Invalid book cover')
    await db.abandon(id)
    expect(db.library.books).toEqual([])
    expect(await readdir(join(temp, 'profile', 'Imports'))).toEqual([])
    expect(() => db.file('../bad', 'original')).toThrow('Invalid book')
  })
  it('imports supported files in nested folders without following links', async () => {
    const folder = join(temp, 'incoming')
    await mkdir(join(folder, 'set'), { recursive: true })
    await writeFile(join(folder, 'set', 'Page.md'), '# Waves')
    await writeFile(join(folder, '.hidden.txt'), 'not a book')
    await writeFile(join(folder, 'misc.ini'), 'unrelated')
    await symlink(source, join(folder, 'redirect.txt'))
    const items = await db.import([folder])
    expect(items.map((m) => m.name)).toEqual(['Page.md'])
  })
  it('unpacks independent books under private names and rejects unsafe ZIP paths', async () => {
    const file = join(temp, 'Delivery.zip')
    const data = strToU8('A long text. '.repeat(70000))
    await writeFile(
      file,
      zipSync({
        'Chapter/Volume.pdf': data,
        'Book/Other.epub': strToU8('a volume'),
        '__MACOSX/._test.txt': data,
      }),
    )
    const [one, two] = await db.import([file])
    expect([one.name, two.name]).toEqual(['Volume.pdf', 'Other.epub'])
    expect(one.error).toBeUndefined()
    expect(await readFile(db.file(one.info!.id, 'original'))).toEqual(Buffer.from(data))
    const invalid = join(temp, 'Unsafe.zip')
    await writeFile(invalid, zipSync({ '../escaped.pdf': data }))
    expect((await db.import([invalid]))[0].error).toMatch(/unsafe/i)
    expect(await readdir(temp)).not.toContain('escaped.pdf')
  })
  it('recognizes duplicates in the same selection before metadata is ready', async () => {
    const [first, again] = await db.import([source, source])
    expect(again.pendingId).toBe(first.info?.id)
    const b = await db.finish(first.info!.id, { title: 'The River', author: '' }, null)
    expect(db.book(b.id).title).toBe('The River')
    expect(db.library.books).toHaveLength(1)
  })
})

describe('conversation images', () => {
  it('stores repeated images once, serves and exports them only for the owning book, and removes them with the chat', async () => {
    const { id: bookId } = await add()
    const chat = { id: 'chat', bookId, title: 'Ships', updated: 40 }
    db.saveChat(chat)
    const image = 'data:image/jpeg;base64,' + Buffer.alloc(50000, 23).toString('base64')
    const question: Message = {
      id: 'one',
      bookId,
      role: 'user',
      text: 'Question',
      time: 22,
      chatId: 'chat',
      clips: [{ image, page: 1, kind: 'area', text: '', label: 'Area' }],
    }
    const saved = db.saveMessage(question)
    db.saveMessage({ ...question, id: 'two' })
    db.saveMessage({ ...saved, id: 'three' })
    db.close()
    db = connect()
    const messages = db.history('chat')
    const url = saved.clips![0].image!
    expect(url).toMatch(/^folio:\/\/app\/media\//)
    expect(messages.map((m) => m.clips![0].image)).toEqual([url, url, url])
    expect(JSON.stringify(messages).length).toBeLessThan(1800)
    expect(db.resolveClips(bookId, messages[0].clips!)[0].image).toBe(image)
    expect(() => db.resolveClips('a'.repeat(64), messages[0].clips!)).toThrow('different book')
    expect(db.inlineChatMedia(bookId, '![Attached image](' + url + ')')).toBe(
      '![Attached image](' + image + ')',
    )
    expect(() =>
      db.saveMessage({
        ...question,
        id: 'bad',
        clips: [{ ...question.clips![0], image: 'https://invalid.invalid/' }],
      }),
    ).toThrow('image')
    expect(db.history('chat')).toHaveLength(3)
    db.deleteChat(chat.id)
    expect(() => db.resolveClips(bookId, saved.clips!)).toThrow('no longer')
  })
})

it('creates a conversation atomically with the question and its attachments', async () => {
  const { id: bookId } = await add()
  const chat = { id: 'first', bookId, title: 'Which page?', updated: 200 }
  const message: Message = {
    id: 'question',
    role: 'user',
    text: 'Question',
    time: 200,
    bookId,
    chatId: chat.id,
  }
  expect(() =>
    db.saveMessage(
      {
        ...message,
        clips: [{ image: 'missing', kind: 'image', label: 'Illustration', page: 1, text: '' }],
      },
      chat,
    ),
  ).toThrow('image')
  expect(db.chats(bookId)).toHaveLength(0)
  expect(() => db.saveMessage({ ...message, chatId: 'other' }, chat)).toThrow(
    'another conversation',
  )
  db.saveMessage(message, chat)
  expect(db.chats(bookId)).toEqual([chat])
  expect(db.history(chat.id)).toEqual([message])
})

it('publishes a batch in order while isolating invalid covers and stale folders', async () => {
  const files = await Promise.all(
    ['One', 'Two', 'Three', 'Four'].map(async (name) => {
      const file = join(temp, name + '.txt')
      await writeFile(file, 'A text about ' + name)
      return file
    }),
  )
  const items = await db.import(files)
  db.update({ type: 'folder', folder: { id: 'journal', name: 'Journal', color: 'ocean' } })
  const batch = items.map((item, i) => ({
    id: item.info!.id,
    metadata: {
      title: item.name,
      author: 'Example',
      cover: i === 2 ? 'file:///invalid' : undefined,
    },
  }))
  const results = await db.finishImports(batch, 'journal')
  expect(results[2]).toMatchObject({ error: 'Invalid book cover.' })
  await db.abandon(batch[2].id)
  expect(db.library.books.map((b) => b.title)).toEqual(['Four.txt', 'Two.txt', 'One.txt'])
  expect(db.library.books.every((b) => b.folder === 'journal')).toBe(true)
  expect(await readdir(join(temp, 'profile', 'Imports'))).toEqual([])
  expect(await readdir(join(temp, 'profile', 'Books'))).toHaveLength(3)
  const [last] = await db.import([source])
  db.update({ type: 'deleteFolder', id: 'journal' })
  const [fresh] = await db.finishImports(
    [{ id: last.info!.id, metadata: { title: 'The River', author: '' } }],
    'journal',
  )
  expect(fresh).toMatchObject({ book: { title: 'The River', folder: null } })
  db.close()
  db = connect()
  expect(db.library.books.map((b) => b.title)).toEqual([
    'The River',
    'Four.txt',
    'Two.txt',
    'One.txt',
  ])
})
