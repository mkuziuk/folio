import { mkdir, readFile, readdir } from 'node:fs/promises'
import { test, expect, type ReaderApp } from './app'

async function requestAccess(reader: ReaderApp) {
  // A single deliberate click is the entire action, even in a packaged build.
  await reader.app.evaluate(({ dialog }) => {
    dialog.showMessageBox = async () => {
      throw new Error('Unexpected access modal')
    }
  })
  await expect(reader.button('Full access')).toHaveAttribute('aria-pressed', 'false')
  await reader.button('Full access').click()
  await expect(reader.button('Full access')).toHaveAttribute('aria-pressed', 'true')
}

test('reconnects if access changes while the CLI is still loading models', async ({
  reader: r,
}) => {
  await r.app.evaluate(() => {
    process.env.FOLIO_TEST_HOLD_MODELS = '1'
  })
  await r.pdf()
  await r.button('Ask Codex').click()
  const pending = async () =>
    (await r.audit()).filter((e) => e.type === 'listing').map((e) => e.shell)
  await expect.poll(pending).toEqual([false])
  await requestAccess(r)
  await expect.poll(pending).toEqual([false, true])
  await r.app.evaluate(() => {
    delete process.env.FOLIO_TEST_HOLD_MODELS
  })
  await r.button('Full access').click()
  await expect(r.button('Full access')).toHaveAttribute('aria-pressed', 'false')
  await expect(r.button('Model, Test One')).toBeVisible()
  await r.ask('Can you read this page?')
  const thread = (await r.audit()).find((e) => e.type === 'thread')
  expect(thread).toMatchObject({ shell: false, turnsOffShell: true })
})

test('keeps Full access beside the attachment button and leaves only references in the menu', async ({
  reader: r,
}) => {
  await r.open('Meditations')
  await r.button('Ask Codex').click()
  const toggle = r.button('Full access')
  await expect(toggle).toHaveAttribute('aria-pressed', 'false')
  await expect(r.page.locator('.compose-actions .add-reference + button')).toHaveText('Full access')
  const rows = r.page.locator('.add-context > button')
  const items = [
    'Current page',
    'Add pages…',
    'Attach files…',
    'Select an area',
    /Notes & bookmarks/,
  ]
  await r.button('Add a reference').click()
  await expect(rows).toHaveText([...items, 'Connect folder…'])
  await r.page.keyboard.press('Escape')
  await requestAccess(r)
  await expect(r.page.locator('.book-access, .add-context, [role=dialog]')).toHaveCount(0)
  await r.button('Add a reference').click()
  await expect(rows).toHaveText(items)
  await r.page.keyboard.press('Escape')
  await r.button('Book access').click()
  await expect(r.page.getByRole('switch', { name: 'Search the open book' })).toBeVisible()
  await expect(r.page.getByRole('switch', { name: 'Avoid spoilers' })).toBeVisible()
  await r.page.keyboard.press('Escape')
  await toggle.click()
  await expect(toggle).toHaveAttribute('aria-pressed', 'false')
})

test('starts with book access, saves a real note and carries only settings into new conversations', async ({
  reader: r,
}) => {
  await r.pdf()
  await r.go(2)
  const book = (await r.shelf()).books.find((b) => b.title === 'Harbor Almanac')!
  await r.button('Ask Codex').click()
  await expect(r.button('Book access')).toBeVisible()
  await r.ask('Save a page note')
  expect(await r.marks(book.id)).toEqual([])
  expect((await r.audit())[0]).toMatchObject({
    sandbox: 'read-only',
    shell: false,
    turnsOffShell: true,
    environment: [],
  })
  await requestAccess(r)
  await r.ask('Save a page note')
  await r.button('Note saved · p. 2').click()
  await expect(r.page.locator('.note-editor')).toContainText('Независимые приращения')
  await r.page.keyboard.press('Escape')
  await expect(r.page.locator('.note-editor')).toHaveCount(0)
  expect(await r.marks(book.id)).toMatchObject([
    { type: 'note', page: 2, note: 'Независимые приращения $W_t$' },
  ])
  const thread = (await r.audit()).filter((e) => e.type === 'thread').at(-1)
  expect(thread).toMatchObject({
    sandbox: 'danger-full-access',
    shell: true,
    turnsOffShell: false,
    policy: 'never',
    ephemeral: true,
  })
  expect(thread.environment).toBeUndefined()
  expect(thread.methods).toContain('add_note')
  expect(thread.methods).not.toContain('find_references')
  await r.button('Book access').click()
  const spoiler = r.page.getByRole('switch', { name: 'Avoid spoilers' })
  if ((await spoiler.getAttribute('aria-checked')) !== 'true') await spoiler.click()
  await r.page.keyboard.press('Escape')
  await r.ask('Save a future note')
  expect((await r.audit()).at(-1).success).toBe(false)
  expect(await r.marks(book.id)).toHaveLength(1)
  await r.button('New chat').click()
  await expect(r.button('Full access')).toHaveAttribute('aria-pressed', 'true')
  await expect(r.button('Book access')).toContainText('No spoilers')
  await r.ask('Check new conversation')
  const fresh = await r.audit()
  expect(fresh.filter((e) => e.type === 'thread').at(-1)).toMatchObject({
    sandbox: 'danger-full-access',
    shell: true,
    ephemeral: true,
  })
  expect(fresh.filter((e) => e.type === 'question').at(-1)).toMatchObject({
    earlierConversation: [],
  })
  await r.button('Full access').click()
  await expect(r.button('Full access')).toHaveAttribute('aria-pressed', 'false')
  await r.button('New chat').click()
  await expect(r.button('Full access')).toHaveAttribute('aria-pressed', 'false')
  await r.ask('Save a page note')
  expect((await r.audit()).at(-3)).toMatchObject({
    sandbox: 'read-only',
    shell: false,
    environment: [],
  })
  expect(await r.marks(book.id)).toHaveLength(1)
  await r.restart()
  expect(await r.marks(book.id)).toHaveLength(1)
  await r.open('Harbor Almanac')
  await expect(r.button('Close chat')).toBeVisible()
  await expect(r.button('Full access')).toHaveAttribute('aria-pressed', 'false')
})

test('opens a validated revision, retaining the original book, source and chat', async ({
  reader: r,
}) => {
  const file = await r.newDocument('A passage before editing.', 'Lesson.txt')
  await r.import(file)
  const original = (await r.shelf()).books.find((b) => b.name === 'Lesson.txt')!
  await r.open(original.title)
  await r.button('Ask Codex').click()
  await requestAccess(r)
  await r.ask('Revise the open document')
  await expect(
    r.page.locator('.chat-answer').getByRole('button', { name: 'Open revision' }),
  ).toBeVisible()
  const { books } = await r.shelf()
  const revised = books.find((b) => b.title === original.title + ' — Revised')!
  expect(revised.id).not.toBe(original.id)
  expect(await readFile(file, 'utf8')).toBe('A passage before editing.')
  expect(await readFile(r.path('data', 'Books', original.id, 'original.txt'), 'utf8')).toBe(
    'A passage before editing.',
  )
  expect(await readFile(r.path('data', 'Books', revised.id, 'original.txt'), 'utf8')).toBe(
    'A newly revised paragraph.',
  )
  const [chat] = await r.page.evaluate((id) => window.folio.chats(id), original.id)
  const history = await r.page.evaluate((id) => window.folio.history(id), chat.id)
  expect(history.at(-1)?.revisionId).toBe(revised.id)
  expect(JSON.stringify(history)).not.toContain('fullAccess')
  await r.page.locator('.chat-answer').getByRole('button', { name: 'Open revision' }).click()
  await expect(r.page).toHaveTitle(revised.title + ' — Rillo')
  await expect(r.page.locator('.flow-host[data-ready=true]')).toBeVisible()
  await expect.poll(() => readdir(r.path('data', 'Imports'))).toEqual([])
})

test('discards an unreadable revision and stops a full access turn on revocation', async ({
  reader: r,
}) => {
  await r.pdf()
  const original = (await r.shelf()).books.map((b) => b.id)
  await r.button('Ask Codex').click()
  await requestAccess(r)
  await r.ask('Break the PDF')
  expect((await r.audit()).at(-1).success).toBe(false)
  expect((await r.shelf()).books.map((b) => b.id)).toEqual(original)
  await r.ask('Hold reply')
  await r.button('Full access').click()
  await expect(r.button('Full access')).toHaveAttribute('aria-pressed', 'false')
  await expect(r.page.locator('.chat-problem')).toContainText('Reply stopped')
  await expect.poll(() => readdir(r.path('data', 'Imports'))).toEqual([])
  await r.ask('Revise the open document')
  expect((await r.audit()).at(-1).success).toBe(false)
  expect((await r.shelf()).books.map((b) => b.id)).toEqual(original)
})

test('full access replaces a folder in one click and can be forgotten permanently', async ({
  reader: r,
}) => {
  await mkdir(r.path('CU'))
  await r.pdf()
  await r.button('Ask Codex').click()
  await r.picker([r.path('CU')])
  await r.button('Add a reference').click()
  await r.button('Connect folder…').click()
  await r.button('Choose folder…').click()
  await expect(r.page.locator('.folder-ref')).toBeVisible()
  await requestAccess(r)
  await expect(r.page.locator('.folder-ref')).toHaveCount(0)
  await r.ask('Save a page note')
  await r.page.reload()
  await r.open('Harbor Almanac')
  await expect(r.button('Full access')).toHaveAttribute('aria-pressed', 'true')
  await expect(r.button('Note saved · p. 1')).toBeVisible()
  await r.button('Full access').click()
  await expect(r.button('Full access')).toHaveAttribute('aria-pressed', 'false')
  await r.restart()
  await r.open('Harbor Almanac')
  await expect(r.button('Book access')).toBeVisible()
  await r.ask('Save a page note')
  expect((await r.audit()).at(-1).success).toBe(false)
})

test('updates the live Markdown book in place, keeps its chat and notes, and undoes after restart', async ({
  reader: r,
}) => {
  const before = '# Семинар\n\nСтандартный винеровский процесс.'
  const file = await r.newDocument(before, 'Lesson.md')
  await r.import(file)
  const shelf = await r.shelf()
  const original = shelf.books.find((b) => b.name === 'Lesson.md')!
  await r.open(original.title)
  await r.button('Ask Codex').click()
  await requestAccess(r)
  await r.ask('Save a page note')
  await r.ask('Update this book in place')
  await expect(r.page.locator('.flow-book')).toContainText('Независимые приращения.')
  await expect(r.button('Full access')).toHaveAttribute('aria-pressed', 'true')
  await expect(r.button('Undo edit')).toBeVisible()
  await expect(r.button('Note saved · p. 1')).toBeVisible()
  expect((await r.shelf()).books.map((b) => b.id)).toEqual(shelf.books.map((b) => b.id))
  expect(await readFile(file, 'utf8')).toBe(before)
  await r.ask('Check this edit')
  const last = (await r.audit()).filter((e) => e.type === 'question').at(-1)
  expect(last.references[0].text).toContain('Независимые приращения.')
  expect(last.earlierConversation.at(-1).saved).toContain('Open book updated in place')
  expect(await r.marks(original.id)).toHaveLength(1)
  await r.restart()
  await r.open(original.title)
  await expect(r.page.locator('.flow-book')).toContainText('Независимые приращения.')
  await expect(r.button('Full access')).toHaveAttribute('aria-pressed', 'true')
  await r.button('Undo edit').click()
  await expect(r.page.locator('.flow-book')).toContainText('Стандартный винеровский процесс.')
  await expect(r.page.locator('.flow-book')).not.toContainText('Независимые приращения.')
  await expect(r.button('Undo edit')).toHaveCount(0)
  await expect(r.button('Note saved · p. 1')).toBeVisible()
  expect(await r.marks(original.id)).toHaveLength(1)
})

test('applies a separately saved revision to the same book and never adds a third copy', async ({
  reader: r,
}) => {
  const file = await r.newDocument('A passage before editing.', 'Lesson.txt')
  await r.import(file)
  const original = (await r.shelf()).books.find((b) => b.name === 'Lesson.txt')!
  await r.open(original.title)
  await r.button('Ask Codex').click()
  await requestAccess(r)
  await r.ask('Revise the open document')
  const ids = (await r.shelf()).books.map((b) => b.id)
  await r.restart()
  await r.open(original.title)
  await expect(r.button('Full access')).toHaveAttribute('aria-pressed', 'true')
  await r.ask('Apply the previous revision here')
  await expect(r.page.locator('.flow-book')).toContainText('A newly revised paragraph.')
  await expect(r.button('Undo edit')).toBeVisible()
  const last = (await r.audit()).filter((e) => e.type === 'question').at(-1)
  expect(last.earlierConversation.at(-1).saved).toContain('Separate revision saved to the shelf')
  expect((await r.shelf()).books.map((b) => b.id)).toEqual(ids)
  await r.button('Undo edit').click()
  await expect(r.page.locator('.flow-book')).toContainText('A passage before editing.')
  await r.ask('Update this book in place')
  await expect(r.page.locator('.flow-book')).toContainText('Независимые приращения.')
  await expect(r.page.locator('.flow-book')).toContainText('A passage before editing.')
  await expect(r.page.locator('.flow-book')).not.toContainText('A newly revised paragraph.')
})

test('rejects a damaged in-place PDF edit before publishing it', async ({ reader: r }) => {
  await r.pdf()
  await r.go(2)
  const original = (await r.shelf()).books.find((b) => b.title === 'Harbor Almanac')!
  await r.button('Ask Codex').click()
  await requestAccess(r)
  await r.ask('Break this book in place')
  expect((await r.audit()).at(-1).success).toBe(false)
  const stored = (await r.shelf()).books.find((b) => b.id === original.id)!
  expect(stored.editId).toBeUndefined()
  await expect(r.sheet(2)).toBeVisible()
  await expect(r.button('Undo edit')).toHaveCount(0)
  await expect(r.button('Full access')).toHaveAttribute('aria-pressed', 'true')
})
