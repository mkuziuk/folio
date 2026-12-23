import { afterEach, beforeEach, describe, it, expect } from 'vitest'
import { mkdtemp, readFile, writeFile, mkdir, rm, readdir, symlink } from 'node:fs/promises'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { DatabaseSync } from 'node:sqlite'
import type { Chat, Mark, Message, OCRLine } from '../src/shared/model'
import { strToU8, zipSync, unzipSync } from 'fflate'
import { WritingSession } from '../src/main/writing'
import { Storage } from '../src/main/storage'

let temp: string, db: Storage, source: string
const connect = () => new Storage(join(temp, 'profile'), join(temp, 'shelf'))
beforeEach(async () => {
  temp = await mkdtemp(join(tmpdir(), 'rillo-storage-'))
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
  it('stores canvas objects separately, protects newer saves and removes them with the note', async () => {
    const { id: bookId } = await add()
    const mark: Mark = {
      id: 'canvas',
      type: 'note',
      bookId,
      page: 3,
      chapter: '',
      note: '',
      quote: '',
      color: 'mint',
      created: 32,
      canvas: {
        key: 'version1',
        label: 'Wave',
        description: 'A test label',
        preview: 'data:image/webp;base64,QQ==',
        items: [{ type: 'text', x: 10, y: 15, text: 'Wave', color: 'blue', size: 24 }],
      },
    }
    db.putMark(mark, null)
    db.close()
    db = connect()
    const [listed] = db.marks(bookId)
    expect(listed.canvas?.preview).toBe(mark.canvas?.preview)
    expect(listed.canvas?.items).toBeUndefined()
    db.putMark({ ...listed, color: 'purple' })
    expect(db.canvas(bookId, mark.id, 'version1')).toEqual(mark.canvas?.items)
    expect(() => db.canvas(bookId, mark.id, 'other')).toThrow()
    expect(() => db.putMark({ ...mark, canvas: undefined }, null)).toThrow('changed')
    expect(() => db.putMark({ ...mark, canvas: undefined })).toThrow('changed')
    expect(() => db.putMark(mark)).toThrow('changed')
    db.putMark({ ...mark, canvas: { ...mark.canvas!, key: 'version2' } }, 'version1')
    expect(() => db.putMark(mark, 'version1')).toThrow('changed')
    expect(() => db.putMark(listed)).toThrow('changed')
    expect(() => db.putMark({ ...mark, canvas: { ...mark.canvas!, items: [] } })).toThrow()
    expect(db.canvas(bookId, mark.id, 'version2')).toEqual(mark.canvas?.items)
    db.removeMark(mark.id)
    expect(() => db.canvas(bookId, mark.id, 'version2')).toThrow()
    db.putMark(mark, null)
    db.putMark({ ...listed, canvas: undefined }, 'version1')
    expect(() => db.canvas(bookId, mark.id, 'version1')).toThrow()
    db.putMark(mark)
    db.update({ type: 'remove', ids: [bookId] })
    await add()
    expect(() => db.canvas(bookId, mark.id, 'version1')).toThrow()
  })
  it('saves an explicit spoiler choice on the book and rejects non-boolean values', async () => {
    const { id } = await add()
    db.update({ type: 'edit', ids: [id], changes: { preventSpoilers: false } })
    expect(() =>
      db.update({ type: 'edit', ids: [id], changes: { preventSpoilers: 'false' as never } }),
    ).toThrow('spoiler')
    db.close()
    db = connect()
    expect(db.book(id).preventSpoilers).toBe(false)
    expect(db.library.settings).not.toHaveProperty('preventSpoilers')
  })
  it('persists book navigation separately and rejects ephemeral or invalid panel settings', async () => {
    const { id } = await add()
    const navigation = { tab: 'bookmarks' as const, open: true }
    db.update({ type: 'edit', ids: [id], changes: { navigation } })
    for (const invalid of [null, { tab: 'search', open: false }, { tab: 'notes', open: 'no' }])
      expect(() =>
        db.update({ type: 'edit', ids: [id], changes: { navigation: invalid as never } }),
      ).toThrow('navigation')
    db.close()
    db = connect()
    expect(db.book(id).navigation).toEqual(navigation)
  })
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
  it('restores imported clip URLs only for the owning book and chat', async () => {
    const { id: bookId } = await add()
    const chat = { id: 'existing', bookId, title: 'Review', updated: 1 }
    db.saveChat(chat)
    const image = 'data:image/png;base64,Zm9v'
    const saved = db.saveMessage({
      id: 'imported',
      chatId: chat.id,
      role: 'user',
      bookId,
      time: 1,
      text: 'Keep my wording.',
      clips: [{ image, page: 1, kind: 'area', text: '', label: 'Area' }],
    })
    const clip = saved.clips![0]
    const original = clip.image!.replace('rillo:', 'previous:')
    const other = original.replace('/existing/', '/different/')
    const catalog = new DatabaseSync(join(temp, 'profile', 'Rillo.sqlite3'))
    try {
      const clips = [original, other].map((image) => ({ ...clip, image }))
      catalog
        .prepare('UPDATE messages SET data=? WHERE id=?')
        .run(JSON.stringify({ ...saved, clips, text: original }), saved.id)
    } finally {
      catalog.close()
    }
    const [message] = db.history(chat.id)
    expect(message.text).toBe(original)
    expect(message.clips).toEqual([clip, { ...clip, image: other }])
    expect(db.resolveClips(bookId, [message.clips![0]])[0].image).toBe(image)
  })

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
    expect(url).toMatch(/^rillo:\/\/app\/media\//)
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

describe('in-place edits', () => {
  async function draft(bookId: string, text: string) {
    const file = join(temp, 'edit.txt')
    await writeFile(file, text)
    const result = await db.stageRevision(bookId, file, new AbortController().signal, true)
    if (!result.info) throw new Error(result.error ?? 'Missing edit')
    return result.info.id
  }
  it('switches file versions without moving the book, losing notes or using stale OCR', async () => {
    const book = await add()
    const { id } = book
    const position = { page: 2, pages: 6, chapter: 'River', fraction: 0.25, offset: 20 }
    db.update({ type: 'edit', ids: [id], changes: { favorite: true, position } })
    const mark: Mark = {
      id: 'remember',
      bookId: id,
      page: 2,
      type: 'note',
      color: 'mint',
      quote: 'boat',
      note: 'Study this',
      chapter: 'North',
      created: 20,
    }
    db.putMark(mark)
    db.saveChat({ bookId: id, id: 'c', title: 'Question', updated: 40 })
    db.saveMessage({ role: 'user', text: 'Question', bookId: id, chatId: 'c', time: 42, id: 'm' })
    db.saveRecognition(id, 2, [])
    const edit = await draft(id, 'Second version.')
    expect(await readFile(db.file(id, 'content'), 'utf8')).toContain('copper')
    await expect(db.finish(edit, { title: 'Duplicate', author: '' }, null)).rejects.toThrow(
      'pending',
    )
    db.commitBookEdit(id, edit)
    expect(() => db.commitBookEdit(id, edit)).toThrow()
    db.close()
    db = connect()
    expect(db.library.books).toHaveLength(1)
    expect(db.book(id)).toMatchObject({
      title: book.title,
      author: book.author,
      position,
      favorite: true,
      editId: edit,
    })
    expect(db.marks(id)).toEqual([mark])
    expect(db.history('c')[0].text).toBe('Question')
    expect(db.recognized(id)).toEqual([])
    expect(await readFile(db.file(id, 'original'), 'utf8')).toBe('Second version.')
    expect(await readFile(source, 'utf8')).toContain('copper')
    const third = await draft(id, 'Third version.')
    db.commitBookEdit(id, third)
    expect(() => db.undoBookEdit(id, edit)).toThrow()
    db.undoBookEdit(id, third)
    expect(await readFile(db.file(id, 'content'), 'utf8')).toBe('Second version.')
    expect(db.book(id).previousFile).toBeUndefined()
    expect(db.marks(id)).toEqual([mark])
  })
  it('deduplicates the live content and can import the unedited source separately', async () => {
    const { id } = await add()
    const edit = await draft(id, 'A new passage.')
    db.commitBookEdit(id, edit)
    const [same] = await db.import([join(temp, 'edit.txt')])
    expect(same.duplicate?.id).toBe(id)
    const [old] = await db.import([source])
    expect(old.info?.id).not.toBe(id)
    expect(await readFile(db.file(id, 'content'), 'utf8')).toBe('A new passage.')
    const other = await db.finish(old.info!.id, { title: 'Separate import', author: '' }, null)
    const [duplicate] = await db.import([source])
    expect(duplicate.duplicate?.id).toBe(other.id)
    db.update({ type: 'remove', ids: [id] })
    expect(await readFile(db.file(other.id, 'original'), 'utf8')).toContain('copper')
  })
  it('refuses stale, revoked or cross-book writes and never publishes an unfinished draft', async () => {
    const { id } = await add()
    const stale = await draft(id, 'Outdated')
    const current = await draft(id, 'Keep this')
    db.commitBookEdit(id, current)
    expect(() => db.commitBookEdit(id, stale)).toThrow('changed')
    await db.abandon(stale)
    const session = new WritingSession(db, id, 'c', join(temp, 'drafts'))
    const path = await session.prepare('turn')
    await writeFile(path, 'Interrupted')
    const staged = await session.stage(true, 'turn')
    if (staged.name !== 'save_book_in_place') throw Error('Missing in-place tool')
    await session.revoke()
    expect(() => session.commit(staged.info.id)).toThrow()
    const other = await add()
    expect(() => db.commitBookEdit(other.id, staged.info.id)).toThrow('changed')
    db.close()
    db = connect()
    expect(await readFile(db.file(id, 'content'), 'utf8')).toBe('Keep this')
    expect(await readFile(db.file(other.id, 'content'), 'utf8')).toContain('copper')
    expect(await readdir(join(temp, 'profile', 'Imports'))).toEqual([])
  })
  it('keeps illustrated Markdown, restores converted content and reopens the latest bytes for each request', async () => {
    const path = join(temp, 'Note.md')
    await writeFile(path, '![Original](plot.png)')
    await writeFile(join(temp, 'plot.png'), 'picture')
    const [item] = await db.import([path])
    const { id } = await db.finish(item.info!.id, { title: 'Note', author: '' }, null)
    await rm(join(temp, 'plot.png'))
    const session = new WritingSession(db, id, 'c', join(temp, 'draft'))
    const edit = await session.prepare('one')
    const newText = 'Updated\n\n![New](plot.png)'
    await writeFile(edit, newText)
    const request = await session.stage(true, 'one')
    if (request.name !== 'save_book_in_place') throw Error('Missing in-place tool')
    session.commit(request.info.id)
    const packed = unzipSync(await readFile(db.file(id, 'content')))
    expect(packed['plot.png']).toEqual(strToU8('picture'))
    expect(packed['index.md']).toEqual(strToU8(newText))
    await writeFile(edit, 'Unsaved text')
    const next = await session.prepare('two')
    expect(await readFile(next, 'utf8')).toBe(newText)
    db.undoBookEdit(id, request.info.id)
    expect(await readFile(db.file(id, 'original'), 'utf8')).toBe('![Original](plot.png)')
    await expect(session.stage(true, 'two')).rejects.toThrow('changed')
    await session.revoke()
  })
})

describe('saved workspaces', () => {
  it('starts fresh chats with preferences from this book and leaves older chats alone', async () => {
    const { id } = await add()
    const select = (chatId: string) => db.update({ type: 'edit', ids: [id], changes: { chatId } })
    const options = { model: 'active', effort: 'high', speed: 'fast' }
    const save = (chatId: string) =>
      db.saveChat({ id: chatId, bookId: id, title: chatId, updated: 1 })
    save('legacy')
    select('first')
    db.saveDraft(id, 'first', { text: 'Keep this private', sharePage: false, options })
    db.saveAccess(id, 'first', { kind: 'full' })
    save('first')
    select('second')
    const inherited = { access: { kind: 'full' }, draft: { text: '', sharePage: false, options } }
    expect(db.chatState(id, 'second')).toEqual(inherited)
    // New chat again before typing or sending a message.
    select('third')
    db.discardEmptyChats(id, 'third')
    db.close()
    db = connect()
    expect(db.chatState(id, 'third')).toEqual(inherited)
    expect(db.history('third')).toEqual([])
    save('third')
    select('legacy')
    expect(db.chatState(id, 'legacy')).toEqual({})
    select('third')
    db.saveAccess(id, 'third')
    select('after-revocation')
    expect(db.chatState(id, 'after-revocation').access).toBeUndefined()
    select('first')
    expect(db.chatState(id, 'first')).toMatchObject({
      access: { kind: 'full' },
      draft: { text: 'Keep this private' },
    })
    db.saveAccess(id, 'first', { kind: 'folder', root: temp, ino: 1, dev: 1 })
    select('after-folder')
    expect(db.chatState(id, 'after-folder')).toEqual({ draft: inherited.draft })
    db.deleteChat('first')
    expect(db.chatState(id, 'third').access).toBeUndefined()
  })

  it('does not re-enable access when the last conversation is deleted', async () => {
    const { id } = await add()
    db.update({ type: 'edit', ids: [id], changes: { chatId: 'old' } })
    db.saveChat({ id: 'old', bookId: id, title: 'Later', updated: 1 })
    db.saveAccess(id, 'old', { kind: 'full' })
    db.deleteChat('old')
    db.update({ type: 'edit', ids: [id], changes: { chatId: 'fresh' } })
    expect(db.chatState(id, 'fresh').access).toBeUndefined()
  })

  it('scopes permissions, drafts and options to the book and chat and forgets them on deletion', async () => {
    const { id: book } = await add()
    const chat = { id: 'lesson', bookId: book, title: 'Course', updated: 1 }
    const draft = {
      text: 'Read this next',
      sharePage: false,
      options: { model: 'fixture', effort: 'low', speed: 'default' },
    }
    db.saveChat(chat)
    db.saveAccess(book, chat.id, { kind: 'full' })
    db.saveDraft(book, chat.id, draft)
    db.saveAccess(book, 'abandoned', { kind: 'full' })
    db.discardEmptyChats(book, 'blank')
    db.close()
    db = connect()
    expect(db.chatState(book, chat.id)).toEqual({ access: { kind: 'full' }, draft })
    expect(db.chatState(book, 'abandoned').access).toBeUndefined()
    expect(db.chatState(book, 'blank').access).toBeUndefined()
    expect(JSON.stringify(db.library)).not.toContain('Read this next')
    expect(JSON.stringify(db.chats(book))).not.toContain('full')
    db.saveAccess(book, chat.id)
    expect(db.chatState(book, chat.id)).toMatchObject({ draft })
    expect(db.chatState(book, chat.id).access).toBeUndefined()
    db.deleteChat(chat.id)
    expect(db.chatState(book, chat.id).draft).toBeUndefined()
    db.saveAccess(book, 'blank', { kind: 'full' })
    db.update({ type: 'remove', ids: [book] })
    expect((await add()).id).toBe(book)
    expect(db.chatState(book, 'blank').access).toBeUndefined()
  })

  it('keeps document bytes out of history and only serves them to the owning conversation', async () => {
    const { id: bookId } = await add()
    const chat = { id: 'lesson', bookId, title: 'Course', updated: 1 }
    const bytes = Buffer.from('Пример'.repeat(3200))
    const message: Message = {
      id: 'question',
      role: 'user',
      text: 'Question',
      time: 200,
      bookId,
      chatId: chat.id,
      clips: [
        {
          kind: 'file',
          page: 0,
          text: 'Пример',
          label: 'Lecture.txt',
          document: { kind: 'text', pages: 5, bytes },
        },
      ],
    }
    const saved = db.saveMessage(message, chat)
    const doc = saved.clips![0].document!
    expect(doc.hash).toMatch(/^[a-f0-9]{64}$/)
    expect(doc.bytes).toBeUndefined()
    db.saveMessage({ ...saved, id: 'next' })
    expect(JSON.stringify(db.history(chat.id)).length).toBeLessThan(1600)
    db.close()
    db = connect()
    expect(Buffer.from(db.chatDocument(bookId, chat.id, doc.hash!))).toEqual(bytes)
    expect(() => db.chatDocument(bookId, 'other', doc.hash!)).toThrow('no longer')
    expect(() => db.chatDocument('0'.repeat(64), chat.id, doc.hash!)).toThrow('no longer')
    expect(() =>
      db.saveMessage({ ...saved, id: 'bad', chatId: 'other' }, { ...chat, id: 'other' }),
    ).toThrow('no longer')
    expect(db.chats(bookId)).toHaveLength(1)
    db.deleteChat(chat.id)
    expect(() => db.chatDocument(bookId, chat.id, doc.hash!)).toThrow('no longer')
  })

  it('restores a shelf position but returns to All books when that folder is removed', async () => {
    db.update({ type: 'folder', folder: { id: 'math', name: 'Math', color: 'gold' } })
    db.update({ type: 'settings', settings: { shelf: { filter: 'math', top: 480 } } })
    db.close()
    db = connect()
    expect(db.library.settings.shelf).toEqual({ filter: 'math', top: 480 })
    db.update({ type: 'deleteFolder', id: 'math' })
    expect(db.library.settings.shelf).toBeUndefined()
  })
})
