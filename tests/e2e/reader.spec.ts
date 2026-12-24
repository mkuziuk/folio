import { readFile } from 'node:fs/promises'
import { execFileSync } from 'node:child_process'
import { test, expect } from './app'
import type { ReaderApp } from './app'
import { makePdf } from '../fixtures/books'

test('jumps to PDF page labels and sends the corresponding file positions in chat', async ({
  reader: r,
}) => {
  const file = await makePdf(r.path('Labeled.pdf'), false, true)
  await r.finder(file)
  await expect(r.sheet(1)).toBeVisible()
  await expect(r.button('Go to page')).toContainText('1 of 5 · i')
  await r.button('Go to page').click()
  await r.button('Page labels').click()
  const label = r.label('Page label')
  await label.fill('xi')
  await expect(r.button('Go')).toBeDisabled()
  await expect(r.page.locator('.number-error')).toContainText('No matching')
  await label.fill('II')
  await label.press('Enter')
  await expect(r.sheet(2)).toBeVisible()
  await r.button('Go to page').click()
  await r.button('Page labels').click()
  await label.fill('2')
  await expect(r.page.locator('.page-entry')).toContainText('PDF 4')
  await r.button('Go').click()
  await expect(r.sheet(4)).toBeVisible()
  await r.button('Ask Codex').click()
  await expect(r.button('Preview current page')).toContainText('Page 4 · 2')
  await r.button('Add a reference').click()
  await r.button('Add pages…').click()
  await r.button('Page labels').click()
  await r.label('Label or range').fill('i–ii')
  await expect(r.page.locator('.number-match')).toHaveText('PDF pages 1–2')
  await r.button('Add to question').click()
  await expect(r.button('Preview Page 2 · ii')).toBeVisible()
  await r.ask('Inspect second')
  const events = await r.audit()
  expect(events[1].contents).toContain('3–4 = "1–2"')
  expect(events[1].references.map((c: { page: number }) => c.page)).toEqual([1, 2])
  await r.button('Go to cited page 2').click()
  await expect(r.sheet(2)).toBeVisible()
  await expect(r.button('Go to page')).toContainText('2 of 5 · ii')
})

async function crop(r: ReaderApp, page: number) {
  const sheet = (await r.sheet(page).boundingBox())!
  const mouse = r.page.mouse
  await r.button('Select area').click()
  await mouse.move(sheet.x + 0.13 * sheet.width, sheet.y + 0.24 * sheet.height)
  await mouse.down()
  await mouse.move(sheet.x + 0.88 * sheet.width, sheet.y + 0.54 * sheet.height, { steps: 10 })
  await mouse.up()
  await expect(r.page.locator('.selection-menu')).toBeVisible()
}

test('reflows an EPUB and preserves a passage, note, search, and bookmark', async ({
  reader: r,
}) => {
  const p = r.page
  const getPage = () => r.button('Go to page').innerText()
  await r.open('Moby Dick')
  const book = (await r.shelf()).books.find((b) => b.title === 'Moby Dick')!
  const initial = await getPage()
  const paragraph = p.locator('.flow-book p').filter({ hasText: 'Call me Ishmael.' }).first()
  const start = await paragraph.evaluate((el) => {
    const box = el.getClientRects()[0]
    return { x: box.x + 25, y: box.y + 13 }
  })
  await p.mouse.click(start.x, start.y, { button: 'right' })
  await r.button('Add note').click()
  await r.label('Note').fill('Return to the opening line.')
  await r.button('Save').click()
  await expect
    .poll(() => r.marks(book.id))
    .toMatchObject([
      {
        type: 'note',
        quote: expect.stringContaining('Call me Ishmael.'),
        note: 'Return to the opening line.',
      },
    ])
  await r.button('Reading settings').click()
  await r.button('Sepia').click()
  await r.button('Increase text size').click()
  await r.button('Two pages').click()
  await p.keyboard.press('Escape')
  await expect(p.locator('.flow-host')).toHaveAttribute('data-mode', 'spread')
  await expect(r.button('Go to page')).toContainText('–')
  expect(await getPage()).not.toBe(initial)
  await expect(paragraph).toBeInViewport()
  await r.button('Search book').click()
  await r.label('Search in book').fill('harpoon')
  await p.locator('.search-hit').first().click()
  await expect.poll(() => p.evaluate(() => CSS.highlights.has('rillo-find'))).toBe(true)
  await r.button('Return to previous location').click()
  await expect(paragraph).toBeInViewport()
  await r.button('Table of contents').click()
  await r.button('Notes').click()
  await expect(p.locator('.saved-note')).toHaveText('Return to the opening line.')
  const out = r.path('Notes.md')
  await r.saveTo(out)
  await r.button('Export').click()
  await expect
    .poll(() => readFile(out, 'utf8').catch(() => undefined))
    .toContain('Call me Ishmael.')
  await p.keyboard.press('Escape')
  await r.go(112)
  await r.button('Bookmark page').click()
  await r.button('Back to library').click()
  await r.open('Moby Dick')
  await expect(r.button('Go to page')).toHaveText(/^112–113/)
  await expect(r.button('Remove bookmark')).toBeVisible()
  expect((await r.shelf()).settings.reader).toMatchObject({
    fontSize: 22,
    theme: 'cream',
    mode: 'spread',
  })
  await r.button('Reading settings').click()
  await r.button('Scroll').click()
  await p.keyboard.press('Escape')
  await expect(p.locator('.flow-host')).toHaveAttribute('data-mode', 'scroll')
  const clip = p.locator('.flow-clip')
  const before = await clip.evaluate((el) => el.scrollTop)
  await p.keyboard.press('PageDown')
  await expect.poll(() => clip.evaluate((el) => el.scrollTop)).toBeGreaterThan(before)
  await r.button('Table of contents').click()
  await r.button('Notes').click()
  await p.locator('.saved-main').click()
  await expect(paragraph).toBeInViewport()
})

test('opens embedded illustrations, enlarges images and attaches an image to chat', async ({
  reader: r,
}) => {
  const p = r.page
  await r.open('Alice’s Adventures in Wonderland')
  await r.button('Next page').click()
  const art = p.locator('.flow-book img[src]').filter({ visible: true })
  const point = await art.evaluateAll((els) => {
    for (const img of els) {
      const box = img.getBoundingClientRect()
      if (
        box.left > 0 &&
        box.right < innerWidth &&
        box.width > 100 &&
        box.top > 0 &&
        box.bottom < innerHeight
      )
        return {
          x: box.x + box.width / 2,
          y: box.y + box.height / 2,
          src: (img as HTMLImageElement).currentSrc,
        }
    }
  })
  expect(point).toBeTruthy()
  await p.mouse.click(point!.x, point!.y)
  await r.button('Zoom image').click()
  // The original vector stays sharp at any scale, even when its only
  // intrinsic dimensions come from an SVG viewBox.
  const picture = p.locator('.lightbox img')
  await expect(picture).toBeVisible()
  await expect(picture).toHaveAttribute('src', point!.src)
  expect(
    await picture.evaluate(async (el: HTMLImageElement) =>
      (await fetch(el.src)).headers.get('content-type'),
    ),
  ).toContain('image/svg+xml')
  await p.keyboard.press('Escape')
  await p.mouse.click(point!.x, point!.y)
  await p.locator('.ask-selection').click()
  await expect(p.locator('.composer .ref-button img')).toBeVisible()
  await r.ask('What is shown?')
  await expect(p.locator('.chat-answer')).toContainText('picture is attached')
  expect((await r.audit()).find((e) => e.type === 'question').images).toBe(1)
})

test('supports selectable PDF pages, zoom, links, notes, crops, search and OCR', async ({
  reader: r,
}) => {
  test.setTimeout(155000)
  const p = r.page
  await r.pdf()
  const id = (await r.shelf()).books[0].id
  await p.getByText('The crew studied sea birds', { exact: false }).click({ button: 'right' })
  await r.button('Highlight blue').click()
  await expect(p.locator('.sheet-marks span').first()).toBeVisible()
  expect((await r.marks(id))[0].quote).toContain('sea birds')
  await r.button('Zoom in').click()
  await expect(r.button('Page zoom')).toHaveText('125%')
  await r.button('Page zoom').click()
  await r.menu('Fit page').click()
  await p.locator('.sheet-link').click()
  await expect(r.sheet(2)).toBeVisible()
  await r.button('Next page').click()
  await expect(r.sheet(3)).toBeVisible()
  await r.button('Recognize text').click()
  await expect(p.locator('.scan-word').filter({ hasText: 'Nine gulls' })).toBeVisible({
    timeout: 95000,
  })
  await p.locator('.scan-word').filter({ hasText: 'Nine gulls' }).click({ button: 'right' })
  await r.button('Highlight mint').click()
  await crop(r, 3)
  await r.button('Save clip').click()
  await expect
    .poll(async () => (await r.marks(id)).map((m) => m.type))
    .toEqual(['clip', 'highlight', 'highlight'])
  const saved = (await r.marks(id))[0]
  expect(saved.image).toMatch(/^data:image\/jpeg;base64,/)
  await r.button('Search book').click()
  await r.label('Search in book').fill('lighthouse')
  await p.locator('.search-hit').first().click()
  await expect(r.sheet(4)).toBeVisible()
  await expect.poll(() => r.sheet(4).evaluate((el) => el.clientWidth > el.clientHeight)).toBe(true)
  await r.button('Table of contents').click()
  await p.locator('.chapter-row').filter({ hasText: 'South jetty' }).click()
  await expect(r.sheet(2)).toBeVisible()
  await r.button('Reading settings').click()
  await r.button('Two pages').click()
  await p.keyboard.press('Escape')
  await expect(p.locator('.fixed-sheet')).toHaveCount(2)
  await expect
    .poll(() => p.evaluate((book) => window.rillo.recognized(book), id), { timeout: 115000 })
    .toMatchObject([{ page: 3, lines: expect.any(Array) }])
  await r.button('Back to library').click()
  await r.open('Harbor Almanac')
  await expect(r.sheet(3).locator('.scan-word').filter({ hasText: 'Nine gulls' })).toBeVisible()
  await expect(r.sheet(3).locator('.sheet-marks span').first()).toBeVisible()
})

test('reads large PDFs in ranges and protects password prompts', async ({ reader: r }) => {
  const path = await makePdf(r.path('Atlas.pdf'), true)
  const ranges: string[] = []
  r.page.on('response', (resp) => {
    if (resp.status() === 206) ranges.push(resp.headers()['content-range'])
  })
  await r.import(path)
  await r.open('Atlas of Tides')
  await r.go(5)
  await expect(r.sheet(5)).toContainText('seventh day')
  expect(ranges.some((range) => range?.startsWith('bytes 0-'))).toBe(true)
  expect(ranges.some((range) => range?.match(/^bytes \d{7,}-/))).toBe(true)
  await r.button('Back to library').click()
  const normal = await makePdf(r.path('F.pdf'))
  const locked = r.path('Private.pdf')
  execFileSync('/usr/bin/swift', ['tests/fixtures/lock.swift', normal, locked])
  await r.import(locked)
  await r.button('Open Private').click()
  await r.label('PDF password').fill('wrong')
  await r.button('Unlock').click()
  await expect(r.page.locator('.error-text')).toContainText('didn’t work')
  await r.label('PDF password').fill('chapter')
  await r.button('Unlock').click()
  await expect(r.sheet(1)).toBeVisible()
  await r.button('Back to library').click()
  await r.button('Open Private').click()
  await r.button('Cancel').click()
  await expect(r.page.locator('.library')).toBeVisible()
})

test('recognizes only scans in a mixed PDF, updates search, and reuses the saved text', async ({
  reader: r,
}) => {
  test.setTimeout(135000)
  const p = r.page
  await r.pdf()
  await r.button('Search book').click()
  await r.label('Search in book').fill('Nine gulls')
  await expect(p.getByText('No results', { exact: true })).toBeVisible()
  await r.button('Recognize scanned pages').or(p.locator('.scan-action')).first().click()
  await expect(p.getByText('All pages checked', { exact: true })).toBeVisible({ timeout: 115000 })
  await expect(p.locator('.search-hit')).toHaveCount(1)
  await expect(p.locator('.search-hit')).toContainText('Page 3')
  await p.locator('.search-hit').click()
  await expect(r.sheet(3).locator('.scan-word').filter({ hasText: 'Nine gulls' })).toBeVisible()
  const book = (await r.shelf()).books[0]
  expect(
    (await p.evaluate((id) => window.rillo.recognized(id), book.id)).map((value) => value.page),
  ).toEqual([3])
  await r.restart()
  await r.open('Harbor Almanac')
  await r.button('Search book').click()
  await r.label('Search in book').fill('Nine gulls')
  await expect(r.page.locator('.search-hit')).toHaveCount(1)
  await r.page.locator('.scan-action').click()
  await expect(r.page.getByText('No new text found.', { exact: true })).toBeVisible()
})

test('keeps document turns and zoom with the book, maps highlights and captures source pixels', async ({
  reader: r,
}) => {
  await r.pdf()
  const controls = async (name: string) => {
    await r.button('Page zoom').click()
    await r.menu(name).click()
  }
  await controls('Rotate page right')
  const sheet = r.sheet(1)
  await expect(sheet).toHaveAttribute('data-rotation', '90')
  expect(await sheet.evaluate((el) => el.clientWidth > el.clientHeight)).toBe(true)
  const text = sheet.getByText('The crew studied sea birds', { exact: false })
  await text.click({ button: 'right' })
  await r.button('Highlight blue').click()
  const mark = sheet.locator('.sheet-marks span').first()
  await expect(mark).toBeVisible()
  expect(await mark.evaluate((el) => el.clientWidth < el.clientHeight)).toBe(true)
  await controls('Fit width')
  await expect(r.button('Page zoom')).toHaveText('Width')
  await r.button('Back to library').click()
  await r.restart()
  await r.open('Harbor Almanac')
  await expect(r.button('Page zoom')).toHaveText('Width')
  await expect(r.sheet(1)).toHaveAttribute('data-rotation', '90')
  await controls('Rotate page left')
  await controls('Fit page')
  const upright = r.sheet(1).locator('.sheet-marks span').first()
  await expect(upright).toBeVisible()
  expect(await upright.evaluate((el) => el.clientWidth > el.clientHeight)).toBe(true)
  const rect = (await upright.boundingBox())!
  const line = (await r
    .sheet(1)
    .getByText('The crew studied sea birds', { exact: false })
    .boundingBox())!
  expect(Math.abs(rect.y - line.y)).toBeLessThan(2)
  expect(Math.abs(rect.width - line.width)).toBeLessThan(2)
  await r.go(3)
  await r.sheet(3).waitFor()
  await crop(r, 3)
  await r.button('Save clip').click()
  const id = (await r.shelf()).books[0].id
  await expect.poll(async () => (await r.marks(id))[0].type).toBe('clip')
  const clip = (await r.marks(id))[0]
  expect(clip.boxes?.[0].x).toBeCloseTo(0.13, 2)
  expect(clip.boxes?.[0].w).toBeCloseTo(0.75, 2)
  const pixels = await r.page.evaluate(async (src) => {
    const img = new Image()
    img.src = src
    await img.decode()
    return img.naturalWidth
  }, clip.image!)
  expect(pixels).toBeGreaterThan(1700)
})

test('trims a PDF per book and keeps links, highlights and rotated area clips in source coordinates', async ({
  reader: r,
}) => {
  await r.size(780, 900)
  const file = await r.pdf()
  const original = await readFile(file)
  const id = (await r.shelf()).books.find((b) => b.title === 'Harbor Almanac')!.id
  const zoom = async (label: string) => {
    await r.button('Page zoom').click()
    await (
      label === 'Trim margins'
        ? r.page.getByRole('menuitemcheckbox', { name: label })
        : r.menu(label)
    ).click()
  }
  await zoom('Fit width')
  const sheet = r.sheet(1)
  const line = sheet.getByText('The crew studied sea birds', { exact: false })
  const full = (await line.boundingBox())!
  const canvas = await sheet.locator('canvas').elementHandle()
  await zoom('Trim margins')
  const enlarged = (await line.boundingBox())!
  expect(enlarged.width).toBeGreaterThan(1.1 * full.width)
  expect(
    await r.page.locator('.fixed-host').evaluate((el) => el.scrollWidth - el.clientWidth),
  ).toBe(0)
  await line.click({ button: 'right' })
  await r.button('Highlight blue').click()
  const mark = sheet.locator('.sheet-marks span').first()
  await expect(mark).toBeVisible()
  const aligned = async () => {
    const text = await line.evaluate((el) => {
      const range = document.createRange()
      range.selectNodeContents(el)
      return range.getBoundingClientRect().toJSON()
    })
    const area = (await mark.boundingBox())!
    for (const key of ['x', 'y', 'width', 'height'] as const)
      expect(Math.abs(text[key] - area[key])).toBeLessThan(2)
  }
  await aligned()
  await zoom('Trim margins')
  expect(await canvas.evaluate((el) => el.isConnected)).toBe(true)
  expect(await line.boundingBox()).toEqual(full)
  await aligned()
  await zoom('Trim margins')
  await zoom('Rotate page right')
  await aligned()
  const paper = (await sheet.locator('canvas').boundingBox())!
  const visible = (await sheet.boundingBox())!
  await crop(r, 1)
  await r.button('Save clip').click()
  await expect.poll(async () => (await r.marks(id))[0].type).toBe('clip')
  const box = (await r.marks(id))[0].boxes![0]
  expect(box.x).toBeCloseTo((visible.y + 0.24 * visible.height - paper.y) / paper.height, 2)
  expect(box.y).toBeCloseTo(1 - (visible.x + 0.88 * visible.width - paper.x) / paper.width, 2)
  expect(box.w).toBeCloseTo((0.3 * visible.height) / paper.height, 2)
  expect(box.h).toBeCloseTo((0.75 * visible.width) / paper.width, 2)
  await sheet.locator('.sheet-link').click()
  await expect(r.sheet(2)).toBeVisible()
  await r.button('Back to library').click()
  await r.restart()
  await r.open('Harbor Almanac')
  await r.go(1)
  await expect(r.sheet(1)).toHaveAttribute('data-rotation', '90')
  await expect(r.button('Page zoom')).toHaveText('Width')
  await r.button('Page zoom').click()
  await expect(r.page.getByRole('menuitemcheckbox', { name: 'Trim margins' })).toBeChecked()
  expect(await readFile(file)).toEqual(original)
})

test('fits mirrored scans together and leaves noisy borders and edge figures intact', async ({
  reader: r,
}) => {
  const { PDFDocument } = await import('pdf-lib')
  const { Resvg } = await import('@resvg/resvg-js')
  const { writeFile } = await import('node:fs/promises')
  const pdf = await PDFDocument.create()
  pdf.setTitle('Scans')
  for (const [i, left] of [40, 82, 40, 40].entries()) {
    const lines = Array.from(
      { length: 28 },
      (_, n) => `<rect x="${left}" y="${50 + 20 * n}" width="378" height="4"/>`,
    ).join('')
    const dust = Array.from(
      { length: 650 },
      (_, n) => `<circle cx="${(237 * n) % 500}" cy="${(89 * n) % 660}" r="1"/>`,
    ).join('')
    const scan = new Resvg(`<svg xmlns="http://www.w3.org/2000/svg" width="500" height="660">
      <rect width="500" height="660" fill="white"/>${lines}${i === 2 ? dust : ''}</svg>`)
      .render()
      .asPng()
    const page = pdf.addPage([500, 660])
    page.drawImage(await pdf.embedPng(scan), { x: 0, y: 0, width: 500, height: 660 })
    if (i === 3) page.drawRectangle({ x: 440, y: 310, width: 60, height: 25 })
  }
  const file = r.path('Scans.pdf')
  await writeFile(file, await pdf.save())
  await r.finder(file)
  await r.sheet(1).waitFor()
  await r.button('Reading settings').click()
  await r.button('Two pages').click()
  await r.page.keyboard.press('Escape')
  await r.button('Page zoom').click()
  await r.page.getByRole('menuitemcheckbox', { name: 'Trim margins' }).click()
  const scale = async (n: number) =>
    r
      .sheet(n)
      .evaluate((el) => el.querySelector('canvas')!.getBoundingClientRect().width / el.clientWidth)
  expect(await scale(1)).toBeGreaterThan(1.15)
  expect(await scale(2)).toBeCloseTo(await scale(1), 2)
  await r.button('Next page').click()
  expect(await scale(3)).toBe(1)
  expect(await scale(4)).toBe(1)
})

test('opens fixed-layout EPUB plates and unlocked Print Replica textbooks, rejecting protected editions', async ({
  reader: r,
}) => {
  const { writeFile } = await import('node:fs/promises')
  const { replicaBook, plateBook } = await import('../fixtures/books')
  const plates = r.path('Plates.epub'),
    replica = r.path('Textbook.azw4'),
    protectedBook = r.path('Locked.azw4')
  const pdf = await readFile(await makePdf(r.path('Source.pdf')))
  await writeFile(plates, plateBook())
  await writeFile(replica, replicaBook(pdf))
  await writeFile(protectedBook, replicaBook(pdf, true))
  await r.import(plates, replica, protectedBook)
  await expect(r.page.locator('.import-error')).toContainText('This Kindle book is protected')
  await r.button('Done').click()
  expect((await r.shelf()).books.filter((b) => !b.starter)).toHaveLength(2)
  await r.open('Three plates')
  await r.button('Page zoom').click()
  await expect(r.page.getByRole('menuitemcheckbox', { name: 'Trim margins' })).toHaveCount(0)
  await r.page.keyboard.press('Escape')
  await expect(r.sheet(1)).toBeVisible()
  await expect(r.button('Go to page')).toHaveText('1 of 3')
  await r.button('Table of contents').click()
  await r.page.locator('.chapter-row').filter({ hasText: 'The rocks' }).click()
  await expect(r.sheet(3)).toBeVisible()
  await expect(r.button('Recognize text')).toBeVisible()
  await r.button('Back to library').click()
  await r.open('Harbor Almanac')
  await r.go(2)
  await expect(r.sheet(2)).toContainText('turquoise pennant')
  const book = (await r.shelf()).books.find((b) => b.extension === 'azw4')
  expect(book?.contentSize).toBe(pdf.byteLength)
  expect(book?.size).toBeGreaterThan(pdf.byteLength)
})

test('flushes the last reading location on an immediate quit, without going back to the library', async ({
  reader: r,
}) => {
  await r.open('The Time Machine')
  await r.go(31)
  await r.restart()
  expect((await r.shelf()).books.find((b) => b.title === 'The Time Machine')?.position?.page).toBe(
    31,
  )
  await r.open('The Time Machine')
  await expect(r.button('Go to page')).toHaveText(/^31 of /)
})

test('pans a zoomed illustration and attaches just the visible detail to Codex', async ({
  reader: r,
}) => {
  const p = r.page
  await r.open('Alice’s Adventures in Wonderland')
  await r.button('Next page').click()
  const art = p.locator('.flow-book img[src]')
  const point = await art.evaluateAll((els) => {
    for (const el of els) {
      const rect = el.getBoundingClientRect()
      if (
        rect.left > 0 &&
        rect.right < innerWidth &&
        rect.top > 0 &&
        rect.bottom < innerHeight &&
        rect.width > 100
      )
        return { x: rect.x + rect.width / 2, y: rect.y + rect.height / 2 }
    }
  })
  await p.mouse.click(point!.x, point!.y)
  await r.button('Zoom image').click()
  const image = p.locator('.lightbox img')
  await expect(image).toBeVisible()
  await r.button('Zoom into image').click()
  await expect(r.button('Fit image')).toHaveText('150%')
  const box = (await p.locator('.image-frame').boundingBox())!
  const start = (await image.boundingBox())!.x
  await p.mouse.move(box.x + box.width * 0.5, box.y + box.height * 0.5)
  await p.mouse.down()
  await p.mouse.move(box.x + box.width * 0.75, box.y + box.height * 0.7, { steps: 10 })
  await p.mouse.up()
  expect((await image.boundingBox())!.x).toBeGreaterThan(start)
  await p.keyboard.press('0')
  await expect(r.button('Fit image')).toHaveText('100%')
  await p.locator('.image-frame').dblclick()
  await expect(r.button('Fit image')).toHaveText('250%')
  await r.button('Ask about detail').click()
  const ref = p.locator('.composer .ref-button')
  await expect(ref).toContainText('Detail · p.')
  const detail = await ref.locator('img').evaluate(async (img: HTMLImageElement) => {
    await img.decode()
    const canvas = document.createElement('canvas')
    canvas.width = canvas.height = 32
    const ctx = canvas.getContext('2d')!
    ctx.drawImage(img, 0, 0, 32, 32)
    const pixels = ctx.getImageData(0, 0, 32, 32).data
    const ink = pixels.filter((value, i) => i % 4 === 0 && value < 128).length
    return { ink, edge: Math.max(img.naturalWidth, img.naturalHeight) }
  })
  expect(detail.edge).toBe(1900)
  expect(detail.ink).toBeGreaterThan(20)
  expect(detail.ink).toBeLessThan(1000)
  await r.ask('Can you identify this detail?')
  await expect(p.locator('.chat-answer')).toContainText('picture is attached')
  expect((await r.audit()).find((e) => e.type === 'question').images).toBe(1)
})

test('scrolls to the rest of a magnified PDF and enables navigation at partial page boundaries', async ({
  reader: r,
}) => {
  const p = r.page
  await r.pdf()
  await r.button('Zoom in').click()
  const host = p.locator('.fixed-host')
  await p.keyboard.press('PageDown')
  await expect.poll(() => host.evaluate((el) => el.scrollTop)).toBeGreaterThan(10)
  await expect(r.button('Go to page')).toHaveText('1 of 5')
  await expect
    .poll(() => host.evaluate((el) => el.scrollTop + el.clientHeight))
    .toBeGreaterThanOrEqual(await host.evaluate((el) => el.scrollHeight - 1))
  await p.keyboard.press('PageDown')
  await expect(r.sheet(2)).toBeVisible()
  await r.go(1)
  await r.button('Reading settings').click()
  await r.button('Scroll').click()
  await p.keyboard.press('Escape')
  await expect(r.button('Previous page')).toBeDisabled()
  await host.evaluate((el) => (el.scrollTop = 115))
  await expect(r.button('Previous page')).toBeEnabled()
  await expect(r.button('Go to page')).toHaveText('1 of 5')
  await r.button('Previous page').click()
  await expect(r.button('Previous page')).toBeDisabled()
  // The navigation button disables within one pixel of the top. Wait for
  // smooth scrolling to finish before sending the next, opposite scroll.
  await expect.poll(() => host.evaluate((el) => el.scrollTop)).toBe(0)
  await host.evaluate((el) => el.scrollTo({ top: el.scrollHeight, behavior: 'instant' }))
  // Loading a landscape page widens the document. An appearing horizontal
  // scrollbar must not create another vertical step after the last page.
  await expect(r.sheet(5)).toBeVisible()
  await expect.poll(() => host.evaluate((el) => el.scrollWidth > el.clientWidth)).toBe(true)
  await expect
    .poll(() => host.evaluate((el) => el.scrollHeight - el.clientHeight - el.scrollTop))
    .toBeLessThanOrEqual(1)
  await expect(r.button('Next page')).toBeDisabled()
  await expect(r.button('Go to page')).toHaveText('5 of 5')
  await r.button('Previous page').click()
  await expect(r.button('Next page')).toBeEnabled()
})

test('keeps every page and the original file when importing a multi-page TIFF', async ({
  reader: r,
}) => {
  const file = r.path('Three scans.tiff')
  execFileSync('swift', ['tests/fixtures/scan.swift', file])
  await r.import(file)
  await r.open('Three scans')
  await expect(r.button('Go to page')).toHaveText('1 of 3')
  for (let n = 1; n <= 3; n++) {
    if (n > 1) await r.button('Next page').click()
    await expect(r.sheet(n)).toBeVisible()
    await expect
      .poll(() => r.sheet(n).evaluate((el) => el.clientWidth > el.clientHeight))
      .toBe(n === 2)
    const rgb = await r
      .sheet(n)
      .locator('canvas')
      .evaluate((canvas) => {
        const c = canvas as HTMLCanvasElement
        return [...c.getContext('2d')!.getImageData(5, 5, 1, 1).data]
      })
    expect(rgb[n - 1]).toBeGreaterThan(240)
    await expect(r.button('Recognize text')).toBeVisible()
  }
  const book = (await r.shelf()).books.find((b) => b.extension === 'tiff')!
  expect(book.format).toBe('pdf')
  expect(await readFile(r.path('data', 'Books', book.id, 'original.tiff'))).toEqual(
    await readFile(file),
  )
})

test('reads FictionBook 3 metadata, internal illustrations, linked notes and Russian chapters', async ({
  reader: r,
}) => {
  const { fictionBookPackage } = await import('../fixtures/books')
  const { writeFile } = await import('node:fs/promises')
  const path = r.path('River.fb3')
  await writeFile(path, fictionBookPackage())
  await r.import(path)
  expect((await r.shelf()).books.find((b) => b.extension === 'fb3')).toMatchObject({
    title: 'По реке',
    author: 'Ирина Северова',
    cover: 1,
  })
  await r.open('По реке')
  await expect(r.page.locator('.flow-book img')).toHaveCount(1)
  await expect
    .poll(() =>
      r.page.locator('.flow-book img').evaluate((i) => (i as HTMLImageElement).naturalWidth),
    )
    .toBe(1000)
  await r.page.locator('.flow-book a[data-noteref]').click()
  await expect(r.page.locator('.footnote-text')).toHaveText('Возле старого моста.')
  await r.button('Close footnote').click()
  await r.button('Table of contents').click()
  await r.page.locator('.chapter-row').filter({ hasText: 'Утро' }).click()
  await expect(r.page.getByText('Первые лодки вышли на рассвете.')).toBeInViewport()
})

test('drag-selects a phrase, invokes the Mac Ask Codex command and returns to the exact words', async ({
  reader: r,
}) => {
  const p = r.page
  await r.open('Moby Dick')
  const phrase = 'Call me Ishmael.'
  const line = p.locator('.flow-book p').filter({ hasText: phrase }).first()
  const bounds = await line.evaluate((el, needle) => {
    const walker = document.createTreeWalker(el, NodeFilter.SHOW_TEXT)
    let node
    while ((node = walker.nextNode())) {
      const start = node.textContent?.indexOf(needle) ?? -1
      if (start < 0) continue
      const range = document.createRange()
      range.setStart(node, start)
      range.setEnd(node, start + needle.length)
      const r = range.getBoundingClientRect()
      return { x: r.x, y: r.y + r.height * 0.5, end: r.right }
    }
    throw new Error('Opening phrase not found')
  }, phrase)
  await p.mouse.move(bounds.x + 1, bounds.y)
  await p.mouse.down()
  await p.mouse.move(bounds.end - 1, bounds.y, { steps: 10 })
  await p.mouse.up()
  await expect(r.button('Look up in Dictionary')).toBeVisible()
  expect(await p.evaluate(() => getSelection()?.toString())).toBe(phrase)
  await r.app.evaluate(({ Menu }) => {
    const command = Menu.getApplicationMenu()
      ?.items.flatMap((item) => item.submenu?.items ?? [])
      .find((item) => item.label === 'Ask Codex')
    if (!command) throw new Error('Ask Codex command not found')
    const send = command.click as unknown as () => void
    send()
  })
  await expect(p.locator('.composer .ref-button')).toContainText('Selection')
  await r.ask('Why is this sentence so short?')
  const input = (await r.audit()).find((e) => e.type === 'question')
  expect(input.references).toMatchObject([{ text: phrase, kind: 'text' }])
  await r.button('Next page').click()
  await p.locator('.chat-answer .page-link').click()
  await expect(line).toBeInViewport()
  await expect
    .poll(() => p.evaluate(() => [...(CSS.highlights.get('rillo-find') ?? [])][0]?.toString()))
    .toBe(phrase)
})

test('opens RAR and ZIP comics with issue metadata, internal bookmarks and page order intact', async ({
  reader: r,
}) => {
  const { comicBooks } = await import('../fixtures/books')
  const { rar, zip } = await comicBooks(r.folder)
  await r.import(rar, zip)
  const imported = (await r.shelf()).books.filter((b) => !b.starter)
  expect(imported).toHaveLength(2)
  expect(imported.map((b) => b.extension).sort()).toEqual(['cbr', 'cbz'])
  for (const [i, b] of imported.entries()) {
    expect(b).toMatchObject({ title: 'The Chart Room', author: 'Ada West', cover: 1 })
    await r.button('Open The Chart Room').nth(i).click()
    await expect(r.sheet(1)).toBeVisible()
    await expect(r.button('Go to page')).toHaveText('1 of 2')
    await r.button('Table of contents').click()
    await r.page.locator('.chapter-row').filter({ hasText: 'Tide markers' }).click()
    await expect(r.sheet(2)).toBeVisible()
    await r.button('Back to library').click()
  }
})

test('can keep a personal layout for one book without changing other titles', async ({
  reader: r,
}) => {
  const p = r.page
  const toggle = () => r.page.getByRole('switch', { name: 'Customize for this book' })
  await r.open('Meditations')
  await r.button('Reading settings').click()
  await toggle().click()
  await r.button('Increase text size').click()
  await r.button('Sepia').click()
  await r.button('Two pages').click()
  await p.keyboard.press('Escape')
  await expect(p.locator('.flow-host')).toHaveAttribute('data-mode', 'spread')
  await r.button('Back to library').click()
  const library = await r.shelf()
  expect(library.books.find((b) => b.title === 'Meditations')?.reader).toMatchObject({
    fontSize: 22,
    theme: 'cream',
    mode: 'spread',
  })
  expect(library.settings.reader).toMatchObject({ fontSize: 21, theme: 'paper', mode: 'single' })
  await r.open('Walden')
  await expect(p.locator('.flow-host')).toHaveAttribute('data-mode', 'single')
  await r.button('Reading settings').click()
  await expect(toggle()).not.toBeChecked()
  await r.button('Scroll').click()
  await p.keyboard.press('Escape')
  await r.restart()
  await r.open('Meditations')
  await expect(r.page.locator('.flow-host')).toHaveAttribute('data-mode', 'spread')
  await r.button('Reading settings').click()
  await expect(toggle()).toBeChecked()
  await toggle().click()
  await expect(r.page.locator('.flow-host')).toHaveAttribute('data-mode', 'scroll')
  await expect(r.page.locator('html')).toHaveAttribute('data-paper', 'paper')
})

test('right-click selects a typeset PDF paragraph without taking the heading, next paragraph or other column', async ({
  reader: r,
}) => {
  const { PDFDocument, StandardFonts } = await import('pdf-lib')
  const { writeFile } = await import('node:fs/promises')
  const pdf = await PDFDocument.create()
  const sheet = pdf.addPage([600, 720])
  const font = await pdf.embedFont(StandardFonts.TimesRoman)
  sheet.drawText('Passage on clouds', { font, size: 24, x: 40, y: 685 })
  const lines = [
    'In the middle of January the',
    'ships sailed across a calm sea.',
    'A small bridge lay to the west.',
  ]
  for (const [i, t] of lines.entries())
    sheet.drawText(t, { font, size: 14, x: 40, y: 650 - 18 * i })
  sheet.drawText('A separate paragraph follows here.', { font, size: 14, x: 40, y: 572 })
  sheet.drawText('Another column at the right.', { font, size: 14, x: 320, y: 650 })
  const file = r.path('Clouds.pdf')
  await writeFile(file, await pdf.save())
  await r.import(file)
  await r.open('Clouds')
  await r.page.getByText(lines[1], { exact: true }).click({ button: 'right' })
  await r.page.locator('.ask-selection').click()
  await r.ask('Summarize these lines')
  const audit = (await r.audit()).find((e) => e.type === 'question')
  expect(audit.references[0].text).toBe(lines.join(' '))
})

test('cycles through matches without losing the reading position and supports keyboard navigation in results', async ({
  reader: r,
}) => {
  const p = r.page
  await r.pdf()
  await r.go(3)
  await r.button('Search book').click()
  const field = r.label('Search in book')
  await field.fill('crew')
  await expect(p.locator('.search-hit')).toHaveCount(2)
  await field.press('ArrowDown')
  await expect(p.locator('.search-hit').first()).toBeFocused()
  await p.keyboard.press('Enter')
  await expect(r.sheet(1)).toBeVisible()
  await expect(r.button('Show search results')).toContainText('1 of 2')
  await r.button('Next match').click()
  await expect(r.sheet(4)).toBeVisible()
  await expect(r.button('Show search results')).toContainText('2 of 2')
  await r.size(760, 560)
  await expect(r.button('Previous match')).toBeInViewport()
  await r.button('Next match').click()
  await expect(r.sheet(1)).toBeVisible()
  await r.button('Previous match').click()
  await expect(r.sheet(4)).toBeVisible()
  await r.button('Show search results').click()
  await expect(field).toHaveValue('crew')
  await expect(p.locator('.search-hit.current')).toContainText('Page 4')
  await p.keyboard.press('Escape')
  await r.button('Return to previous location').click()
  await expect(r.sheet(3)).toBeVisible()
  await expect(r.button('Show search results')).toHaveCount(0)
})
