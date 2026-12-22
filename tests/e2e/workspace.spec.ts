import { mkdir, readFile, rename } from 'node:fs/promises'
import { strToU8, zipSync } from 'fflate'
import { test, expect, type ReaderApp } from './app'

test.describe.configure({ timeout: 120000 })

async function allow(reader: ReaderApp) {
  await reader.button('Full access').click()
  await expect(reader.button('Full access')).toHaveAttribute('aria-pressed', 'true')
}

test('uses the active chat settings for a new conversation and still restores the original draft', async ({
  reader: r,
}) => {
  await r.button('Nonfiction').click()
  await r.open('Meditations')
  await r.button('Ask Codex').click()
  await allow(r)
  await r.button('Model, Test One').click()
  await r.page.getByRole('menuitem', { name: /Test Two/ }).click()
  await r.button('Reasoning, Low').click()
  await r.menu('Extra high').click()
  await r.button('Speed, Standard').click()
  await r.page.getByRole('menuitem', { name: /Ultrafast/ }).click()
  await r.ask('First seminar')
  await r.button('Remove current page').click()
  await r.label('Question for Codex').fill('Compare this to the lecture')
  await r.button('New chat').click()
  await expect(r.button('Full access')).toHaveAttribute('aria-pressed', 'true')
  await expect(r.label('Question for Codex')).toHaveValue('')
  await expect(r.button('Remove current page')).toHaveCount(0)
  await expect(r.button('Reasoning, Extra high')).toBeVisible()
  await expect(r.button('Speed, Ultrafast')).toBeVisible()
  await r.button('Full access').click()
  await expect(r.button('Full access')).toHaveAttribute('aria-pressed', 'false')
  await r.button('Model, Test Two').click()
  await r.page.getByRole('menuitem', { name: /Test One/ }).click()
  await r.ask('Second seminar')
  await r.button('Chat history').click()
  await r.page.locator('.history-entry button.grow').filter({ hasText: 'First seminar' }).click()
  await expect(r.button('Full access')).toHaveAttribute('aria-pressed', 'true')
  await expect(r.label('Question for Codex')).toHaveValue('Compare this to the lecture')
  await r.restart()
  await expect(r.button('Nonfiction')).toHaveAttribute('aria-pressed', 'true')
  await r.open('Meditations')
  await expect(r.button('Full access')).toHaveAttribute('aria-pressed', 'true')
  await expect(r.page.locator('.chat-question')).toHaveText(/First seminar/)
  await expect(r.label('Question for Codex')).toHaveValue('Compare this to the lecture')
  await expect(r.button('Remove current page')).toHaveCount(0)
  await expect(r.button('Model, Test Two')).toBeVisible()
  await expect(r.button('Reasoning, Extra high')).toBeVisible()
  await expect(r.button('Speed, Ultrafast')).toBeVisible()
  await r.ask('Save a page note')
  expect((await r.audit()).at(-1)).toMatchObject({ success: true })
  // Test One was the most recent global choice. Use the displayed settings
  // of this older conversation as the starting point for its new chat.
  await r.button('New chat').click()
  await expect(r.button('Full access')).toHaveAttribute('aria-pressed', 'true')
  await expect(r.button('Model, Test Two')).toBeVisible()
  await expect(r.button('Reasoning, Extra high')).toBeVisible()
  await expect(r.button('Speed, Ultrafast')).toBeVisible()
  await expect(r.button('Remove current page')).toHaveCount(0)
  await r.ask('Third seminar')
  expect((await r.audit()).filter((e) => e.type === 'question').at(-1)).toMatchObject({
    model: 'fixture-two',
    effort: 'xhigh',
    speed: 'ultrafast',
    references: [],
    earlierConversation: [],
  })
  await r.button('Close chat').click()
  await r.button('Back to library').click()
  await r.open('Meditations')
  await expect(r.button('Ask Codex')).toBeVisible()
  await r.button('Ask Codex').click()
  await expect(r.button('Full access')).toHaveAttribute('aria-pressed', 'true')
  await expect(r.label('Question for Codex')).toHaveValue('')
})

test('moves a page note to a selected heading without duplication and handles ambiguous or missing text', async ({
  reader: r,
}) => {
  const file = await r.newDocument(
    '# Основы\n\n## Уравнение Колмогорова\n\nПереход и Переход.',
    'Lecture.md',
  )
  await r.import(file)
  const book = (await r.shelf()).books.find((b) => b.name === 'Lecture.md')!
  await r.open(book.title)
  await r.button('Ask Codex').click()
  await allow(r)
  await r.ask('Save a page note')
  const [original] = await r.marks(book.id)
  expect(original.quote).toBe('')
  await r.page
    .locator('.flow-book h2')
    .first()
    .click({ button: 'right', position: { x: 12, y: 8 } })
  await r.page.locator('.selection-menu .ask-selection').click()
  await expect(r.button('Preview Selection · p. 1')).toBeVisible()
  await r.ask('Move it to my selection')
  expect((await r.audit()).at(-1)).toMatchObject({ success: true })
  const moved = await r.marks(book.id)
  expect(moved).toHaveLength(1)
  expect(moved[0]).toMatchObject({
    id: original.id,
    created: original.created,
    note: original.note,
    quote: 'Уравнение Колмогорова',
    span: { start: expect.any(Number), end: expect.any(Number) },
  })
  await r.ask('Move to an unknown heading')
  expect((await r.audit()).at(-1)).toMatchObject({ success: false })
  await r.ask('Move to a repeated heading')
  expect((await r.audit()).at(-1)).toMatchObject({ success: false })
  expect(await r.marks(book.id)).toEqual(moved)
  await r.ask('Attach to second heading')
  const [second] = await r.marks(book.id)
  expect(second).toMatchObject({ id: original.id, quote: 'Переход', note: original.note })
  expect(second.span!.start).toBeGreaterThan(moved[0].span!.end)
  await r.ask('Recolor my note')
  expect(await r.marks(book.id)).toEqual([{ ...second, color: 'purple' }])
  await r.restart()
  await r.open(book.title)
  await r.button('Note saved · p. 1').last().click()
  await expect(r.page.locator('.note-editor')).toContainText('Независимые приращения')
})

test('moves only the attached manual note and keeps it editable after a restart', async ({
  reader: r,
}) => {
  const title = 'Уравнение Колмогорова — Чепмена'
  const note = 'Правило перехода $P(X)$'
  await r.import(await r.newDocument('# Вероятность\n\n## ' + title + '\n\nТекст.', 'Math.md'))
  const book = (await r.shelf()).books.find((b) => b.name === 'Math.md')!
  await r.open(book.title)
  await r.button('Table of contents').click()
  await r.button('Notes').click()
  for (const text of ['Keep this note private', note]) {
    await r.button('Add page note').click()
    await r.page.getByRole('textbox', { name: 'Note', exact: true }).fill(text)
    await r.button('Save').click()
    await expect(r.page.locator('.note-editor')).toHaveCount(0)
  }
  const original = await r.marks(book.id)
  const target = original.find((m) => m.note === note)!
  expect(target.quote).toBe('')
  await r.button('Close navigation').click()
  await r.button('Ask Codex').click()
  await allow(r)
  await r.page
    .locator('.flow-book h2')
    .first()
    .click({ button: 'right', position: { x: 12, y: 8 } })
  await r.page.locator('.selection-menu .ask-selection').click()
  await r.button('Add a reference').click()
  await r.page.getByRole('button', { name: /Notes & bookmarks/ }).click()
  await r.page.locator('.attach-marks button').filter({ hasText: 'Правило перехода' }).click()
  await r.ask('Move it to my selection')
  expect((await r.audit()).find((e) => e.type === 'question').savedNotes).toEqual([
    { number: 1, page: 1, quote: '', text: note },
  ])
  await r.restart()
  await r.open(book.title)
  await r.button('Note saved · p. 1').click()
  await expect(r.page.locator('.note-source')).toContainText(title)
  await expect(r.page.locator('.note-reading .katex')).toHaveCount(1)
  await r.button('Edit').click()
  await r.page.getByRole('textbox', { name: 'Note', exact: true }).fill('Edited by hand')
  await r.page
    .locator('.note-editor')
    .getByRole('button', { name: /^(Save|Done)$/ })
    .click()
  await expect(r.page.locator('.note-editor')).toHaveCount(0)
  const after = await r.marks(book.id)
  expect(after).toHaveLength(2)
  expect(after.find((m) => m.id === target.id)).toMatchObject({
    note: 'Edited by hand',
    quote: title,
    created: target.created,
    color: target.color,
  })
  expect(after.find((m) => m.id !== target.id)).toEqual(original.find((m) => m.id !== target.id))
})

test('locates real PDF text on visible and unmounted pages, then highlights a selection', async ({
  reader: r,
}) => {
  await r.pdf()
  const book = (await r.shelf()).books.find((b) => b.title === 'Harbor Almanac')!
  await r.button('Ask Codex').click()
  await allow(r)
  await r.ask('Note on first heading')
  await expect(r.sheet(1).locator('.sheet-marks span').first()).toBeVisible()
  await r.allowSpoilers()
  await r.ask('Note on distant heading')
  expect((await r.audit()).at(-1)).toMatchObject({ success: true })
  const marks = await r.marks(book.id)
  expect(marks).toHaveLength(2)
  expect(marks.find((m) => m.page === 5)).toMatchObject({
    quote: 'The return',
    boxes: [expect.objectContaining({ page: 5 })],
  })
  await expect(r.sheet(1)).toBeVisible()
  await r.go(5)
  await expect(r.sheet(5).locator('.sheet-marks span').first()).toBeVisible()
  await r
    .sheet(5)
    .locator('.textLayer span')
    .filter({ hasText: 'seventh day' })
    .first()
    .click({ button: 'right' })
  await r.page.locator('.selection-menu .ask-selection').click()
  await r.ask('Note on selection')
  const anchored = (await r.marks(book.id)).find((m) => m.color === 'mint')!
  expect(anchored.quote).toContain('seventh day')
  expect(anchored.boxes?.length).toBeGreaterThan(0)
})

test('drops a PDF only into chat, reads other pages and reuses a stored scan after restarting', async ({
  reader: r,
}) => {
  const path = await r.pdf()
  const original = await r.shelf()
  await r.button('Ask Codex').click()
  await r.button('Book access').click()
  const lookups = r.page.getByRole('switch', { name: 'Search the open book' })
  if ((await lookups.getAttribute('aria-checked')) === 'true') await lookups.click()
  await r.page.keyboard.press('Escape')
  const pane = r.page.locator('.chat-pane')
  const transfer = await r.page.evaluateHandle(
    (raw) => {
      const data = new DataTransfer()
      data.items.add(
        new File([Uint8Array.from(atob(raw), (c) => c.charCodeAt(0))], 'Lecture.pdf', {
          type: 'application/pdf',
        }),
      )
      return data
    },
    (await readFile(path)).toString('base64'),
  )
  await pane.dispatchEvent('dragover', { dataTransfer: transfer })
  await expect(pane.locator('.chat-file-drop')).toBeVisible()
  await pane.dispatchEvent('drop', { dataTransfer: transfer })
  await transfer.dispose()
  await r.button('Preview Lecture.pdf').click()
  await expect(r.page.locator('.ref-body')).toContainText('spring expedition')
  await expect(r.button('Go to reference page 0')).toHaveCount(0)
  await r.page.keyboard.press('Escape')
  await r.ask('Read attached PDF')
  const events = await r.audit()
  expect(events.at(-3)).toMatchObject({ shell: false, sandbox: 'read-only' })
  expect(events.at(-3).methods).toContain('read_attachment')
  expect(events.at(-3).methods).not.toContain('read_pages')
  expect(events.at(-2).references[0]).toMatchObject({
    name: 'Lecture.pdf',
    kind: 'file',
    reference: 1,
    document: { kind: 'pdf', pagesOrSections: 5 },
  })
  expect(events.at(-2).references[0].page).toBeUndefined()
  expect(events.at(-1)).toMatchObject({
    success: true,
    text: expect.stringContaining('seventeen seals'),
  })
  expect((await r.shelf()).books.map((b) => b.id)).toEqual(original.books.map((b) => b.id))
  await r.restart()
  await r.open('Harbor Almanac')
  await r.button('Preview Lecture.pdf').click()
  await r.button('Use in next question').click()
  await r.ask('View attached scan')
  expect((await r.audit()).at(-1)).toMatchObject({ success: true, hasImage: true })
})

test('pastes an actual PNG, picks searchable Markdown and Word files, and never saves unsent media', async ({
  reader: r,
}) => {
  await r.pdf()
  await r.button('Ask Codex').click()
  const input = r.label('Question for Codex')
  await input.fill('My draft')
  await input.evaluate(async (target) => {
    const canvas = document.createElement('canvas')
    canvas.width = 250
    canvas.height = 110
    const ctx = canvas.getContext('2d')!
    ctx.fillText('A pasted screenshot', 20, 36)
    const png = await new Promise<Blob>((resolve) => canvas.toBlob((blob) => resolve(blob!)))
    const data = new DataTransfer()
    data.items.add(new File([png], 'Screenshot.png', { type: 'image/png' }))
    target.dispatchEvent(
      new ClipboardEvent('paste', { bubbles: true, cancelable: true, clipboardData: data }),
    )
  })
  await expect(r.button('Preview Screenshot.png')).toBeVisible()
  await expect(input).toHaveValue('My draft')
  await r.ask('Inspect screenshot')
  expect((await r.audit()).at(-1)).toMatchObject({
    images: 1,
    references: [{ name: 'Screenshot.png', kind: 'file' }],
  })
  const word = Buffer.from(
    zipSync({
      '[Content_Types].xml': strToU8(
        '<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/></Types>',
      ),
      'word/document.xml': strToU8(
        '<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:body><w:p><w:r><w:t>Word lecture</w:t></w:r></w:p></w:body></w:document>',
      ),
    }),
  )
  const choose = r.page.waitForEvent('filechooser')
  await r.button('Add a reference').click()
  await r.button('Attach files…').click()
  await (
    await choose
  ).setFiles([
    {
      name: 'Notes.md',
      mimeType: 'text/markdown',
      buffer: Buffer.from('A passage. '.repeat(1800) + 'The terminal example.'),
    },
    {
      name: 'Course.docx',
      mimeType: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
      buffer: word,
    },
  ])
  await expect(r.button('Preview Notes.md')).toBeVisible()
  await r.button('Preview Course.docx').click()
  await expect(r.page.locator('.ref-body')).toContainText('Word lecture')
  await r.page.keyboard.press('Escape')
  await r.ask('Search my document')
  expect((await r.audit()).at(-1)).toMatchObject({
    success: true,
    text: expect.stringContaining('terminal example'),
  })
  await r.label('Attach chat files').setInputFiles({
    name: 'Unsent.md',
    mimeType: 'text/plain',
    buffer: Buffer.from('Local draft'),
  })
  await expect(r.button('Preview Unsent.md')).toBeVisible()
  await r.button('Back to library').click()
  await r.open('Harbor Almanac')
  await expect(r.button('Preview Screenshot.png')).toBeVisible()
  await expect(r.button('Preview Unsent.md')).toHaveCount(0)
})

test('remembers a read-only folder only by choice and rejects a different directory at its old path', async ({
  reader: r,
}) => {
  const folder = r.path('Course')
  await mkdir(folder)
  await r.pdf()
  await r.button('Ask Codex').click()
  await r.picker([folder])
  await r.button('Add a reference').click()
  await r.button('Connect folder…').click()
  await r.page.getByRole('switch', { name: 'Remember folder for this chat' }).click()
  await r.button('Choose folder…').click()
  await expect(r.page.locator('.folder-ref')).toContainText('Course')
  await r.ask('Attached course')
  await r.restart()
  await r.open('Harbor Almanac')
  await expect(r.page.locator('.folder-ref')).toContainText('Course')
  await r.button('Back to library').click()
  await rename(folder, r.path('Old course'))
  await mkdir(folder)
  await r.open('Harbor Almanac')
  await expect(r.page.locator('.toast')).toContainText('unavailable or has changed')
  await expect(r.page.locator('.folder-ref')).toHaveCount(0)
})

test('keeps unsent text in its own draft and never grants another book access', async ({
  reader: r,
}) => {
  await r.pdf()
  await r.button('Ask Codex').click()
  await allow(r)
  await r.label('Question for Codex').fill('Question in progress')
  await r.button('New chat').click()
  await expect(r.button('Full access')).toHaveAttribute('aria-pressed', 'true')
  await expect(r.label('Question for Codex')).toHaveValue('')
  await r.button('Chat history').click()
  await r.page
    .locator('.history-entry button.grow')
    .filter({ hasText: 'Question in progress' })
    .click()
  await expect(r.label('Question for Codex')).toHaveValue('Question in progress')
  await expect(r.button('Full access')).toHaveAttribute('aria-pressed', 'true')
  await r.button('Back to library').click()
  await r.open('Meditations')
  await r.button('Ask Codex').click()
  await expect(r.button('Full access')).toHaveAttribute('aria-pressed', 'false')
  await expect(r.label('Question for Codex')).toHaveValue('')
  await r.button('Back to library').click()
  await r.open('Harbor Almanac')
  await expect(r.button('Full access')).toHaveAttribute('aria-pressed', 'true')
  await expect(r.label('Question for Codex')).toHaveValue('Question in progress')
  expect(await r.audit()).toEqual([])
})
