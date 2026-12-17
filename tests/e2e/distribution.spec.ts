import { expect, test } from './app'

test('opens the bundled EPUB, an imported Markdown book and a persisted page note', async ({
  reader: r,
}) => {
  await r.open('Moby Dick')
  await r.button('Back to library').click()
  const file = await r.newDocument(
    '# Field notes\n\nA measured distance is $x^2$.',
    'Field notes.md',
  )
  await r.import(file)
  await r.open('Field notes')
  await expect(r.page.locator('.flow-book math').first()).toBeVisible()
  await r.button('Table of contents').click()
  await r.button('Notes').click()
  await r.button('Add page note').click()
  await r.page.keyboard.insertText('**Area** $x^2$')
  await expect(r.label('Note').locator('.active-formula math')).toHaveCount(1)
  await r.button('Read').click()
  await expect(r.page.locator('.note-reading strong')).toHaveText('Area')
  await r.button('Save').click()
  const book = (await r.shelf()).books.find((b) => b.title === 'Field notes')!
  await r.restart()
  expect((await r.marks(book.id))[0].note).toBe('**Area** $x^2$')
  await r.open('Field notes')
})

test('loads PDF assets, receives math from the CLI fixture and follows a citation', async ({
  reader: r,
}) => {
  await r.pdf()
  await r.button('Ask Codex').click()
  await r.ask('Refine the partitions')
  const answer = r.page.locator('.chat-answer')
  await expect(answer.locator('math')).toHaveCount(8)
  await expect(answer.locator('.katex-error')).toHaveCount(0)
  await r.button('Go to cited page 2').click()
  await expect(r.sheet(2)).toBeVisible()
})

test('recognizes a scan from the bundled offline engine', async ({ reader: r }) => {
  test.setTimeout(150000)
  await r.pdf()
  await r.go(3)
  await r.sheet(3).waitFor()
  await r.button('Recognize text').click()
  await expect(r.sheet(3).locator('.scan-word').first()).toBeVisible({ timeout: 115000 })
  await expect(r.sheet(3)).toContainText(/tide markers|gulls|inlet|Survey station/i)
})

test('opens files forwarded to an existing desktop instance', async ({ reader: r }) => {
  test.skip(process.platform === 'darwin', 'Finder sends open-file instead of command line paths')
  const file = await r.newDocument('A new desktop request.', 'A book with spaces.txt')
  await r.app.evaluate(({ app }, filename) => {
    const argv = app.isPackaged ? ['Folio'] : ['electron', '.']
    app.emit('second-instance', {}, [...argv, '--log-file=a.log', filename], process.cwd(), {})
  }, file)
  await expect(r.page.locator('.flow-host')).toContainText('A new desktop request.')
})
