import { readFile, writeFile } from 'node:fs/promises'
import { PDFDocument, rgb } from 'pdf-lib'
import { expect, test, type ReaderApp } from './app'
import { plateBook } from '../fixtures/books'

test.use({ starterBooks: false })

async function zoom(r: ReaderApp, name: string) {
  await r.button('Page zoom').click()
  await r.menu(name).click()
}

async function toggle(r: ReaderApp, wasOn: boolean) {
  await r.button('Page zoom').click()
  const item = r.page.getByRole('menuitemcheckbox', { name: 'Trim margins' })
  await expect(item).toHaveAttribute('aria-checked', String(wasOn))
  await item.click()
}

// The canvas always covers the entire original page, even under rotation.
function scale(r: ReaderApp, n = 1) {
  return r
    .sheet(n)
    .evaluate(
      (sheet) =>
        sheet.querySelector('canvas')!.getBoundingClientRect().width /
        sheet.getBoundingClientRect().width,
    )
}

test('trims just this PDF and keeps selections, links and rotated captures in source coordinates', async ({
  reader: r,
}) => {
  await r.size(780, 960)
  const path = await r.pdf()
  const original = await readFile(path)
  const id = (await r.shelf()).books[0].id
  await zoom(r, 'Fit width')
  const line = () => r.sheet(1).getByText('The crew studied sea birds', { exact: false })
  const width = (await line().boundingBox())!.width
  await toggle(r, false)
  const gain = await scale(r)
  expect(gain).toBeGreaterThan(1.1)
  expect((await line().boundingBox())!.width / width).toBeCloseTo(gain, 2)
  expect(
    await r.page.locator('.fixed-host').evaluate((el) => el.scrollWidth - el.clientWidth),
  ).toBe(0)
  await line().click({ button: 'right' })
  await r.button('Highlight blue').click()
  const aligned = async () => {
    const mark = (await r.sheet(1).locator('.sheet-marks span').first().boundingBox())!
    const text = await line().evaluate((el) => {
      const range = document.createRange()
      range.selectNodeContents(el)
      const { x, y, width, height } = range.getBoundingClientRect()
      return { x, y, width, height }
    })
    for (const k of ['x', 'y', 'width', 'height'] as const)
      expect(Math.abs(mark[k] - text[k])).toBeLessThan(2)
  }
  await aligned()
  const highlight = (await r.marks(id))[0]
  expect(highlight.boxes![0].x).toBeCloseTo(48 / 500, 2)
  await line().click()
  await expect(r.button('Remove highlight')).toBeVisible()
  await r.page.keyboard.press('Escape')
  await toggle(r, true)
  expect(await scale(r)).toBeCloseTo(1)
  await aligned()
  await toggle(r, false)
  await zoom(r, 'Rotate page right')
  await expect(r.sheet(1)).toHaveAttribute('data-rotation', '90')
  await aligned()
  const full = (await r.sheet(1).locator('canvas').boundingBox())!
  const mouse = r.page.mouse
  await r.button('Select area').click()
  // The orange disk is centered at source (358, 201) measured from bottom left.
  await mouse.move(full.x + full.width * 0.26, full.y + full.height * 0.65)
  await mouse.down()
  await mouse.move(full.x + full.width * 0.35, full.y + full.height * 0.78, { steps: 5 })
  await mouse.up()
  await r.button('Save clip').click()
  await expect.poll(async () => (await r.marks(id))[0].type).toBe('clip')
  const clip = (await r.marks(id))[0]
  const box = clip.boxes![0]
  expect(box.x).toBeCloseTo(0.65, 2)
  expect(box.y).toBeCloseTo(0.65, 2)
  expect(box.w).toBeCloseTo(0.13, 2)
  expect(box.h).toBeCloseTo(0.09, 2)
  const color = await r.page.evaluate(async (src) => {
    const img = new Image()
    img.src = src
    await img.decode()
    const ctx = document.createElement('canvas').getContext('2d')!
    ctx.drawImage(img, 0, 0, 1, 1)
    return Array.from(ctx.getImageData(0, 0, 1, 1).data)
  }, clip.image!)
  expect(color[0]).toBeGreaterThan(160)
  expect(color[1]).toBeLessThan(110)
  await r.sheet(1).locator('.sheet-link').click()
  await r.sheet(2).waitFor()
  await r.restart()
  await r.open('Harbor Almanac')
  await expect(r.button('Page zoom')).toHaveText('Width')
  await expect.poll(() => scale(r, 2)).toBeGreaterThan(1.1)
  await r.go(1)
  await aligned()
  expect((await r.marks(id)).find((m) => m.id === highlight.id)?.boxes).toEqual(highlight.boxes)
  expect(await readFile(path)).toEqual(original)
})

test('keeps facing pages steady and honors horizontal lock when trimming and scrolling', async ({
  reader: r,
}) => {
  await r.pdf()
  await zoom(r, 'Fit width')
  await toggle(r, false)
  await r.button('Reading settings').click()
  await r.button('Two pages').click()
  await r.page.keyboard.press('Escape')
  await r.sheet(2).waitFor()
  expect(await scale(r)).toBeCloseTo(await scale(r, 2), 3)
  await zoom(r, 'Fit page')
  await expect(r.sheet(1)).toBeInViewport({ ratio: 0.99 })
  await expect(r.sheet(2)).toBeInViewport({ ratio: 0.99 })
  await r.button('Reading settings').click()
  await r.button('Scroll').click()
  await r.page.keyboard.press('Escape')
  await zoom(r, '300%')
  const host = r.page.locator('.fixed-host')
  await host.evaluate((el) => (el.scrollLeft = (el.scrollWidth - el.clientWidth) / 4))
  const pan = () => host.evaluate((el) => el.scrollLeft / (el.scrollWidth - el.clientWidth))
  await r.button('Lock horizontal position').click()
  await toggle(r, true)
  expect(await pan()).toBeCloseTo(0.25, 2)
  await toggle(r, false)
  await r.go(2)
  await r.sheet(2).waitFor()
  await expect.poll(pan).toBeCloseTo(0.25, 2)
})

test('falls back on a noisy raster scan, edge content and blank paper', async ({ reader: r }) => {
  const pdf = await PDFDocument.create()
  pdf.setTitle('Uncertain borders')
  const raster = await r.page.evaluate(() => {
    const canvas = document.createElement('canvas')
    canvas.width = 500
    canvas.height = 660
    const ctx = canvas.getContext('2d')!
    ctx.fillStyle = '#fff'
    ctx.fillRect(0, 0, 500, 660)
    ctx.fillStyle = '#333'
    ctx.font = '14px serif'
    for (let i = 0; i < 30; i++)
      ctx.fillText('A scanned page with small speckles at the edges.', 70, 80 + 16 * i)
    const clean = canvas.toDataURL()
    for (let i = 0; i < 1500; i++) ctx.fillRect((i * 97) % 500, (i * 193) % 660, 1, 1)
    return { clean, noisy: canvas.toDataURL() }
  })
  const image = await pdf.embedPng(raster.noisy)
  pdf.addPage([500, 660]).drawImage(image, { x: 0, y: 0, width: 500, height: 660 })
  const edge = pdf.addPage([500, 660])
  edge.drawRectangle({ x: 70, y: 110, width: 360, height: 440, color: rgb(0.2, 0.2, 0.2) })
  edge.drawLine({ start: { x: 0, y: 205 }, end: { x: 50, y: 205 }, thickness: 2 })
  pdf.addPage([500, 660])
  const clean = await pdf.embedPng(raster.clean)
  const linked = pdf.addPage([500, 660])
  linked.drawImage(clean, { x: 0, y: 0, width: 500, height: 660 })
  linked.node.addAnnot(
    pdf.context.register(
      pdf.context.obj({
        Type: 'Annot',
        Subtype: 'Link',
        Rect: [3, 100, 32, 115],
        Border: [0, 0, 0],
        Dest: [edge.ref, 'Fit'],
      }),
    ),
  )
  for (const x of [-4, 5]) {
    const sheet = pdf.addPage([500, 660])
    sheet.drawImage(clean, { x, y: 0, width: 500, height: 660 })
  }
  const file = r.path('uncertain.pdf')
  await writeFile(file, await pdf.save())
  await r.pdf()
  await toggle(r, false)
  await r.button('Back to library').click()
  await r.finder(file)
  await r.sheet(1).waitFor()
  await toggle(r, false)
  for (const n of [1, 2, 3, 4]) {
    if (n > 1) await r.go(n)
    await r.sheet(n).waitFor()
    const frame = (await r.sheet(n).boundingBox())!
    const canvas = (await r.sheet(n).locator('canvas').boundingBox())!
    expect(canvas).toEqual(frame)
  }
  await expect(r.sheet(4).locator('.sheet-link')).toBeInViewport()
  await r.go(5)
  const first = await scale(r, 5)
  expect(first).toBeGreaterThan(1.15)
  await r.go(6)
  expect(await scale(r, 6)).toBeCloseTo(first, 3)
})

test('restores a position below the initial full-page scroll limit', async ({ reader: r }) => {
  const pdf = await PDFDocument.create()
  pdf.setTitle('Tall text')
  const page = pdf.addPage([500, 660])
  for (let y = 40; y < 640; y += 14) {
    page.drawText('The force is proportional to the displacement.', { x: 85, y, size: 14 })
  }
  const file = r.path('narrow.pdf')
  await writeFile(file, await pdf.save())
  await r.size(780, 960)
  await r.finder(file)
  await r.sheet(1).waitFor()
  await zoom(r, 'Fit width')
  const host = r.page.locator('.fixed-host')
  const limit = () => host.evaluate((el) => el.scrollHeight - el.clientHeight)
  const fullLimit = await limit()
  await toggle(r, false)
  expect(await limit()).toBeGreaterThan(fullLimit + 80)
  const position = fullLimit + 70
  await host.evaluate((el, top) => (el.scrollTop = top), position)
  await expect
    .poll(async () => (await r.shelf()).books[0].position?.scroll ?? 0)
    .toBeGreaterThan(0.1)
  await r.button('Back to library').click()
  await r.open('Tall text')
  await expect.poll(() => host.evaluate((el) => el.scrollTop)).toBeCloseTo(position, 0)
})

test('omits Trim margins from image books', async ({ reader: r }) => {
  const file = r.path('plates.epub')
  await writeFile(file, plateBook())
  await r.finder(file)
  await r.sheet(1).waitFor()
  await r.button('Page zoom').click()
  await expect(r.menu('Fit width')).toBeVisible()
  await expect(r.page.getByText('Trim margins')).toHaveCount(0)
})

test('reveals faint text outside the trim for search and Codex notes', async ({ reader: r }) => {
  const pdf = await PDFDocument.create()
  const page = pdf.addPage([500, 660])
  page.drawRectangle({ x: 100, y: 80, width: 300, height: 500 })
  page.drawText('Harbor Almanac', { x: 5, y: 300, size: 8, color: rgb(0.98, 0.98, 0.98) })
  const file = r.path('marginalia.pdf')
  await writeFile(file, await pdf.save())
  await r.finder(file)
  await r.sheet(1).waitFor()
  await toggle(r, false)
  expect(await scale(r)).toBeGreaterThan(1.1)
  await r.button('Search book').click()
  await r.label('Search in book').fill('Harbor Almanac')
  await r.page.locator('.search-hit').first().click()
  await expect(r.sheet(1).getByText('Harbor Almanac')).toBeInViewport({ ratio: 0.99 })
  await r.button('Close search results').click()
  await expect.poll(() => scale(r)).toBeGreaterThan(1.1)
  await r.button('Ask Codex').click()
  await r.button('Full access').click()
  await expect(r.button('Full access')).toHaveAttribute('aria-pressed', 'true')
  await r.ask('Note on first heading')
  await expect(r.sheet(1).locator('.sheet-marks span')).toBeInViewport({ ratio: 0.99 })
  const [mark] = await r.marks((await r.shelf()).books[0].id)
  expect(mark.boxes![0].x).toBeCloseTo(5 / 500, 2)
})

test('keeps a saved margin highlight visible until it is removed', async ({ reader: r }) => {
  await r.pdf()
  await toggle(r, false)
  expect(await scale(r)).toBeGreaterThan(1.1)
  await r.button('Back to library').click()
  const book = (await r.shelf()).books[0]
  await r.page.evaluate(
    (bookId) =>
      window.rillo.putMark({
        bookId,
        id: crypto.randomUUID(),
        type: 'highlight',
        quote: 'A note in the margin',
        note: '',
        chapter: '',
        color: 'yellow',
        created: Date.now(),
        page: 1,
        boxes: [{ x: 0.02, y: 0.4, w: 0.03, h: 0.02 }],
      }),
    book.id,
  )
  await r.open('Harbor Almanac')
  const mark = r.sheet(1).locator('.sheet-marks span')
  await expect(mark).toBeInViewport({ ratio: 0.99 })
  expect(await scale(r)).toBeCloseTo(1)
  const rect = (await mark.boundingBox())!
  await r.page.mouse.click(rect.x + rect.width / 2, rect.y + rect.height / 2)
  await r.button('Remove highlight').click()
  await expect.poll(() => scale(r)).toBeGreaterThan(1.1)
})
