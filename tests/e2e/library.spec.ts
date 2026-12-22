import { mkdir, readFile, readdir, writeFile } from 'node:fs/promises'
import { test, expect } from './app'
import { otherFormats } from '../fixtures/books'

test('stops a large folder, keeps completed books and respects the next Finder request', async ({
  reader: r,
}) => {
  const folder = r.path('Archive')
  await mkdir(folder)
  const count = 550
  for (let n = 0; n < count; n += 25)
    await Promise.all(
      Array.from({ length: 25 }, (_, j) =>
        writeFile(
          r.path('Archive', `Issue ${n + j}.txt`),
          'Issue ' + (n + j) + '\n\n' + 'Seasonal tide reports. '.repeat(400),
        ),
      ),
    )
  const next = await r.newDocument('A new Finder request.', 'Fresh.txt')
  await r.picker([folder])
  await r.button('Add books').first().click()
  await r.page
    .locator('.import-job')
    .getByText(/Preparing file/)
    .waitFor()
  await r.button('Stop import').click()
  await expect(r.page.locator('.toast')).toContainText('Import stopped')
  await expect(r.page.locator('.import-job')).toBeHidden()
  expect((await r.shelf()).books).toHaveLength(10)
  expect(await readdir(r.path('data', 'Imports'))).toEqual([])
  await r.button('Add books').first().click()
  await r.page.locator('.book-card').nth(10).waitFor({ state: 'attached' })
  await r.app.evaluate(
    ({ app }, file) => app.emit('open-file', { preventDefault() {} }, file),
    next,
  )
  await r.button('Stop import').click()
  await r.page.locator('.flow-host[data-ready=true]').waitFor()
  await expect(r.page.locator('.flow-host')).toContainText('A new Finder request.')
  const stored = (await r.shelf()).books.filter((b) => !b.starter)
  expect(stored.length).toBeGreaterThan(1)
  expect(stored.length).toBeLessThan(count + 1)
  expect(await readdir(r.path('data', 'Imports'))).toEqual([])
  expect(await readdir(r.path('data', 'Books'))).toHaveLength(stored.length)
  expect(await readdir(folder)).toHaveLength(count)
  await r.restart()
  expect((await r.shelf()).books).toHaveLength(10 + stored.length)
  await expect(r.button('Open Fresh')).toBeVisible()
})

test('organize a shelf, undo a move, select several books, and relaunch', async ({ reader: r }) => {
  const p = r.page
  const grid = p.locator('.book-card')
  await expect(grid).toHaveCount(10)
  await expect(p.locator('.book-count')).toHaveText('10 books')
  await r.button('New folder').click()
  await r.label('Folder name').fill('Fieldwork')
  await r.button('sage').click()
  await r.button('Create Folder').click()
  const folder = r.button('Fieldwork')
  await r.drag(r.button('Open Moby Dick'), folder)
  await expect(p.locator('.toast')).toContainText('Moved to Fieldwork')
  await r.button('Undo').click()
  expect((await r.shelf()).books[0].folder).toBe('novels')
  await r.button('Open Moby Dick').click({ modifiers: ['Meta'] })
  await r.button('Select Meditations').click()
  await expect(p.locator('.selection-bar')).toContainText('2 selected')
  await r.drag(r.button('Select Moby Dick'), folder)
  await folder.click()
  await expect(grid).toHaveCount(2)
  await r.drag(r.button('Open Meditations'), r.button('Open Moby Dick'), 0.05)
  await expect(grid.first().locator('.book-title')).toHaveText('Meditations')
  await r.button('All books').click()
  await r.label('Search library').fill('melville')
  await expect(grid).toHaveCount(1)
  await r.button('Open Moby Dick').click({ button: 'right' })
  await r.menu('Add to Favorites').click()
  await r.button('Favorites').click()
  await expect(grid).toHaveCount(1)
  await r.button('View options').click()
  await r.menu('List').click()
  await expect(p.locator('.book-row')).toHaveCount(1)
  await r.restart()
  await expect(r.button('Favorites')).toHaveAttribute('aria-pressed', 'true')
  await expect(r.page.locator('.book-row')).toHaveCount(1)
  await r.button('Fieldwork').click()
  await expect(r.page.locator('.book-row')).toHaveCount(2)
  await expect(r.page.locator('.book-row').first().locator('.book-title')).toHaveText('Meditations')
  await r.restart()
  await expect(r.button('Fieldwork')).toHaveAttribute('aria-pressed', 'true')
  await expect(r.page.locator('.book-row')).toHaveCount(2)
  await r.button('Edit Fieldwork').click()
  await r.button('Delete folder').click()
  await r.button('Delete Folder').click()
  await expect(r.page.locator('.book-row')).toHaveCount(10)
  expect((await r.shelf()).books.find((b) => b.title === 'Moby Dick')).toMatchObject({
    favorite: true,
    folder: null,
  })
})

test('import, deduplicate, edit a cover, export a copy, and remove safely', async ({
  reader: r,
}) => {
  const path = await r.newDocument('A new perspective on water.', 'Water.txt')
  await r.button('New folder').click()
  await r.label('Folder name').fill('Science')
  await r.button('Create Folder').click()
  await r.button('Science').click()
  await r.import(path)
  await expect(r.button('Open Water')).toBeVisible()
  expect((await r.shelf()).books[0].folder).toBeTruthy()
  await r.import(path)
  await expect(r.page.locator('.toast')).toContainText('already in your library')
  await expect(r.page.locator('.book-card')).toHaveCount(1)
  await r.button('Options for Water').click()
  await r.menu('Book details…').click()
  await r.label('Title').fill('Living Water')
  await r.label('Author').fill('The Naturalist')
  await r.picker([process.cwd() + '/resources/shelf/walden.jpg'])
  await r.button('Change cover').click()
  await expect(r.page.locator('.book-form img')).toBeVisible()
  await r.button('Save').click()
  const out = r.path('Copy.txt')
  await r.saveTo(out)
  await r.button('Options for Living Water').click()
  await r.menu('Save a copy…').click()
  await expect
    .poll(() => readFile(out, 'utf8').catch(() => undefined))
    .toBe('A new perspective on water.')
  await r.button('Options for Living Water').click()
  await r.menu('Remove from library…').click()
  await r.button('Remove').click()
  await expect(r.page.locator('.shelf-empty')).toBeVisible()
  expect(await readFile(path, 'utf8')).toBe('A new perspective on water.')
  await r.button('Settings').click()
  await r.button('Remove').click()
  await r.button('Remove').click()
  await expect(r.page.locator('.book-count')).toHaveText('0 books')
  await r.button('Settings').click()
  await r.button('Restore').click()
  await r.button('All books').click()
  await expect(r.page.locator('.book-count')).toHaveText('10 books')
})

test('reads mixed folders, Word, text, comics and zipped FictionBook without external requests', async ({
  reader: r,
}) => {
  const dir = r.path('imports')
  const files = await otherFormats(dir)
  await r.import(dir)
  await expect(r.page.locator('.book-card')).toHaveCount(10 + Object.keys(files).length)
  const list = (await r.shelf()).books.filter((b) => !b.starter)
  for (const book of list) {
    await r.page.locator('[data-book-id="' + book.id + '"] .book-hit').click()
    if (book.format === 'comic' || book.format === 'image') {
      await expect(r.sheet(1)).toBeVisible()
      if (book.extension === 'cbz') {
        await expect(r.button('Go to page')).toHaveText('1 of 3')
        await r.go(3)
        await expect(r.sheet(3)).toBeVisible()
      }
    } else {
      const body = r.page.locator('.flow-host[data-ready=true]')
      await expect(body).toBeVisible()
      if (book.format === 'ebook') await expect(body).toContainText('На берегу стоял маяк')
      if (book.format === 'html') {
        await expect(body).toContainText('Twelve stars')
        await expect(
          body.locator('iframe,script,style,[href^="javascript:"],[src^="http"]'),
        ).toHaveCount(0)
      }
      if (book.format === 'word' || book.format === 'rich' || book.format === 'text')
        await expect(body).toContainText('red fox')
      if (book.format === 'markdown') await expect(body.locator('strong')).toHaveText('harbor')
    }
    await r.button('Back to library').click()
  }
})

test('isolates damaged imports and still opens good files from Finder', async ({ reader: r }) => {
  const damaged = await r.newDocument('Not a PDF', 'Damaged.pdf')
  const empty = await r.newDocument('', 'Missing.epub')
  const story = await r.newDocument('A lighthouse on the shore.', 'Good.txt')
  await r.import(damaged, empty, story)
  const warning = r.page.locator('.import-error')
  await expect(warning).toContainText('Damaged.pdf')
  await expect(warning).toContainText('Missing.epub')
  await r.button('Done').click()
  await expect(r.page.locator('.book-card')).toHaveCount(11)
  await r.finder(story)
  await expect(r.page.locator('.flow-book')).toContainText('A lighthouse')
  expect((await r.shelf()).books).toHaveLength(11)
})

test('opens PalmDOC, TCR, zipped text, illustrated HTMLZ and mixed ZIP deliveries', async ({
  reader: r,
}) => {
  const { compressedBooks } = await import('../fixtures/books')
  const dir = r.path('archives')
  await compressedBooks(dir)
  await r.import(dir)
  const imported = (await r.shelf()).books.filter((b) => !b.starter)
  // The EPUB inside the collection is a byte-for-byte duplicate of Walden.
  expect(imported.map((b) => b.title).sort()).toEqual([
    'Seabirds',
    'Small',
    'The Lighthouse',
    'The clouds',
    'West Wind',
  ])
  expect(imported.find((b) => b.title === 'West Wind')?.author).toBe('Max Rose')
  for (const name of ['Small', 'The Lighthouse', 'West Wind', 'The clouds']) {
    await r.open(name)
    await expect(r.page.locator('.flow-book')).toContainText(
      name === 'The clouds' ? 'Heavy rain' : 'red fox',
    )
    await r.button('Back to library').click()
  }
  await r.open('Seabirds')
  await expect(r.page.locator('.flow-book img')).toHaveJSProperty('naturalWidth', 1000)
  await r.page.getByText('See the diagram').click()
  await expect(r.button('Go to page')).toHaveText(/^2 of [0-9]+$/)
})

test('drops local files onto Favorites and new or existing folders, and cancels a cover preview', async ({
  reader: r,
}) => {
  const page = r.page
  const path = await r.newDocument('A lighthouse on the shore.', 'North.txt')
  const drop = async (target: string) => {
    const input = await page.evaluateHandle(() => {
      const input = document.createElement('input')
      input.type = 'file'
      return input
    })
    await input.setInputFiles(path)
    await r.button(target).evaluate((el, input) => {
      const dataTransfer = new DataTransfer()
      dataTransfer.items.add((input as HTMLInputElement).files![0])
      el.dispatchEvent(new DragEvent('dragover', { dataTransfer, bubbles: true, cancelable: true }))
      el.dispatchEvent(new DragEvent('drop', { dataTransfer, bubbles: true, cancelable: true }))
    }, input)
    await input.dispose()
    await page.locator('.import-job').waitFor({ state: 'hidden', timeout: 45000 })
  }
  await drop('Favorites')
  await r.button('Favorites').click()
  await expect(r.button('Open North')).toBeVisible()
  expect((await r.shelf()).books[0].favorite).toBe(true)
  await drop('New folder')
  await r.label('Folder name').fill('Nautical')
  await r.button('Create & Move').click()
  await r.button('Nautical').click()
  await expect(r.button('Open North')).toBeVisible()
  await drop('Nonfiction')
  await expect(r.button('Open North')).toHaveCount(0)
  await r.button('Nonfiction').click()
  await r.button('Options for North').click()
  await r.menu('Book details…').click()
  await r.picker([process.cwd() + '/resources/shelf/walden.jpg'])
  await r.button('Change cover').click()
  await expect(page.locator('.book-form img')).toBeVisible()
  await r.button('Cancel').click()
  const book = (await r.shelf()).books[0]
  expect(book).toMatchObject({ title: 'North', favorite: true, folder: 'nonfiction', cover: 0 })
  expect((await r.shelf()).books).toHaveLength(11)
})

test('keeps new folders accessible in a narrow window and opens a multi-word search from the keyboard', async ({
  reader: r,
}) => {
  const p = r.page
  await r.size(760, 560)
  for (const name of ['Science & nature', 'Long novels to read next', 'Literary essays']) {
    await expect(r.button('New folder')).toBeInViewport()
    await r.button('New folder').click()
    await r.label('Folder name').fill(name)
    await r.button('Create Folder').click()
    await expect(r.button(name)).toBeInViewport()
  }
  await expect(r.button('New folder')).toBeInViewport()
  const folders = p.getByRole('navigation', { name: 'Folders' })
  await expect.poll(() => folders.evaluate((el) => el.scrollTop)).toBeGreaterThan(0)
  expect(await folders.evaluate((el) => el.scrollWidth <= el.clientWidth)).toBe(true)
  await expect(r.button('All books')).toBeInViewport()
  await r.size(1280, 875)
  await r.button('Literary essays').click()
  const edit = r.button('Edit Literary essays')
  await expect(edit).toBeVisible()
  await r.size(760, 560)
  await expect(edit).toBeInViewport({ ratio: 1 })
  await edit.click()
  await expect(r.label('Folder name')).toHaveValue('Literary essays')
  await r.button('Cancel').click()
  await r.button('All books').click()
  await r.button('Open Frankenstein').scrollIntoViewIfNeeded()
  await r.drag(r.button('Open Frankenstein'), r.button('Favorites'))
  await expect(p.locator('.toast')).toContainText('Added to Favorites')
  await r.button('Favorites').click()
  await expect(r.button('Open Frankenstein')).toBeVisible()
  await r.button('All books').click()
  await r.button('Settings').click()
  await r.button('Dark').click()
  await r.button('Close').click()
  await expect(p.locator('html')).toHaveAttribute('data-dark', 'true')
  await r.label('Search library').fill('Shelley Franken')
  await expect(p.locator('.book-card')).toHaveCount(1)
  await r.label('Search library').press('Enter')
  await expect(p.locator('.reader-title')).toHaveText('Frankenstein')
  await r.button('Back to library').click()
  await expect(r.label('Search library')).toHaveValue('Shelley Franken')
  await r.restart()
  await expect(r.page.locator('html')).toHaveAttribute('data-dark', 'true')
  expect((await r.shelf()).folders).toHaveLength(6)
})

test('imports a Finder EPUB package as one portable book, skips symlinks and deduplicates it', async ({
  reader: r,
}) => {
  const { mkdir, symlink, writeFile, readFile } = await import('node:fs/promises')
  const { unzipSync } = await import('fflate')
  const folder = r.path('My Book.epub')
  await mkdir(r.path('My Book.epub', 'META-INF'), { recursive: true })
  await writeFile(
    r.path('My Book.epub', 'META-INF', 'container.xml'),
    `<container xmlns="urn:oasis:names:tc:opendocument:xmlns:container" version="1.0"><rootfiles><rootfile full-path="package.opf" media-type="application/oebps-package+xml"/></rootfiles></container>`,
  )
  await writeFile(
    r.path('My Book.epub', 'package.opf'),
    `<package xmlns="http://www.idpf.org/2007/opf" version="3.0" unique-identifier="id"><metadata xmlns:dc="http://purl.org/dc/elements/1.1/"><dc:identifier id="id">234</dc:identifier><dc:title>Salt water</dc:title><dc:language>en</dc:language></metadata><manifest><item id="a" href="start.xhtml" media-type="application/xhtml+xml"/></manifest><spine><itemref idref="a"/></spine></package>`,
  )
  await writeFile(
    r.path('My Book.epub', 'start.xhtml'),
    `<html xmlns="http://www.w3.org/1999/xhtml"><body><p>We untied the blue boat from the wharf.</p></body></html>`,
  )
  const external = await r.newDocument('Skip me', 'Outside.txt')
  await symlink(external, r.path('My Book.epub', 'private.txt'))
  await r.import(folder)
  await r.import(folder)
  expect((await r.shelf()).books.filter((b) => !b.starter)).toHaveLength(1)
  await r.open('Salt water')
  await expect(r.page.locator('.flow-book')).toContainText('blue boat')
  const book = (await r.shelf()).books.find((b) => b.title === 'Salt water')!
  const files = unzipSync(await readFile(r.path('data', 'Books', book.id, 'original.epub')))
  expect(Object.keys(files)).toEqual([
    'mimetype',
    'META-INF/container.xml',
    'package.opf',
    'start.xhtml',
  ])
})
