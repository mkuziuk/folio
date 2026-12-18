import { mkdir, readFile, readdir } from 'node:fs/promises'
import { test, expect, type ReaderApp } from './app'

async function requestAccess(reader: ReaderApp, allow = true, viaPlus = false) {
  // Native consent is always mocked on the hidden test desktop.
  await reader.app.evaluate(({ dialog }, allow) => {
    dialog.showMessageBox = async (...args: unknown[]) => {
      const options = args.at(-1) as Electron.MessageBoxOptions
      if (
        options.defaultId !== 0 ||
        options.cancelId !== 0 ||
        options.buttons?.[0] !== 'Cancel' ||
        options.buttons[1] !== 'Allow Full Access' ||
        !options.detail?.includes('delete files')
      )
        throw new Error('Invalid full access warning')
      return { response: allow ? 1 : 0, checkboxChecked: false }
    }
  }, allow)
  await reader.button(viaPlus ? 'Add a reference' : 'Book access').click()
  await reader.button('Enable full access…').click()
  await expect(reader.button(allow ? 'Full access' : 'Book access')).toBeVisible()
}

test('requires native consent, saves a real note and revokes full access when changing chats', async ({
  reader: r,
}) => {
  await r.pdf()
  await r.go(2)
  const book = (await r.shelf()).books.find((b) => b.title === 'Harbor Almanac')!
  await r.button('Ask Codex').click()
  await requestAccess(r, false)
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
  await expect(r.button('Book access')).toHaveCount(0)
  await r.button('Full access').click()
  const spoiler = r.page.getByRole('switch', { name: 'Avoid spoilers' })
  if ((await spoiler.getAttribute('aria-checked')) !== 'true') await spoiler.click()
  await r.page.keyboard.press('Escape')
  await r.ask('Save a future note')
  expect((await r.audit()).at(-1).success).toBe(false)
  expect(await r.marks(book.id)).toHaveLength(1)
  await r.button('New chat').click()
  await expect(r.button('Book access')).toBeVisible()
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
  await r.button('Ask Codex').click()
  await expect(r.button('Book access')).toBeVisible()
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
  await expect(r.page).toHaveTitle(revised.title + ' — Folio')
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
  await r.button('Turn off full access').click()
  await expect(r.page.locator('.chat-problem')).toContainText('Reply stopped')
  await expect.poll(() => readdir(r.path('data', 'Imports'))).toEqual([])
  await r.ask('Revise the open document')
  expect((await r.audit()).at(-1).success).toBe(false)
  expect((await r.shelf()).books.map((b) => b.id)).toEqual(original)
})

test('full access replaces a folder only on approval and does not survive reopening the book', async ({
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
  await requestAccess(r, false, true)
  await expect(r.page.locator('.folder-ref')).toBeVisible()
  await requestAccess(r, true, true)
  await expect(r.page.locator('.folder-ref')).toHaveCount(0)
  await r.ask('Save a page note')
  await r.page.reload()
  await r.open('Harbor Almanac')
  await r.button('Ask Codex').click()
  await expect(r.button('Book access')).toBeVisible()
  await expect(r.button('Note saved · p. 1')).toBeVisible()
  await r.ask('Save a page note')
  expect((await r.audit()).at(-1).success).toBe(false)
})
