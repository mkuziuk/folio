import { writeFile } from 'node:fs/promises'
import { PDFDocument, PDFName } from 'pdf-lib'
import { makePdf, plateBook } from '../fixtures/books'
import { longEpub } from '../fixtures/epub'
import { test, expect } from './app'

test('skims labeled, rotated PDF pages without moving the book or saving a draft', async ({
  reader: r,
}) => {
  await r.size(760, 540)
  await r.finder(await makePdf(r.path('Labeled.pdf'), false, true))
  const p = r.page
  const back = r.button('Return to previous location')
  const current = r.button('Go to page')
  const slider = p.getByRole('slider', { name: 'Page', exact: true })
  await r.sheet(1).waitFor()
  await r.go(2)
  await r.button('Page zoom').click()
  await r.menu('Rotate page right').click()
  await expect(r.sheet(2)).toHaveAttribute('data-rotation', '90')
  await back.click()
  await r.button('Page zoom').click()
  await r.menu('300%').click()
  await expect(r.button('Page zoom')).toHaveText('300%')
  const host = p.locator('.fixed-host')
  // With permanent scrollbars the viewer fits twice. Set pixel offsets only
  // after the second fit so the source position has the same scale throughout.
  await host.evaluate(
    () =>
      new Promise<void>((done) => requestAnimationFrame(() => requestAnimationFrame(() => done()))),
  )
  await r.sheet(1).waitFor()
  await host.evaluate((el) => el.scrollTo(45, 55))
  const pan = () => host.evaluate((el) => [el.scrollLeft, el.scrollTop])
  const saved = async () => (await r.shelf()).books.find((b) => !b.starter)?.position
  await expect.poll(async () => (await saved())?.scroll ?? 0).toBeGreaterThan(0)
  const before = await saved()
  const original = await r.sheet(1).locator('canvas').elementHandle()
  await current.click()
  await r.button('Page labels').click()
  const field = r.label('Page label')
  await field.fill('II')
  const preview = p.locator('.page-preview canvas')
  await expect(p.getByRole('img', { name: 'Preview of Page 2 · ii' })).toBeVisible()
  await expect(preview).toHaveCount(1)
  expect(await preview.evaluate((el: HTMLCanvasElement) => el.width > el.height)).toBe(true)
  await field.fill('missing')
  await expect(preview).toHaveCount(0)
  await expect(r.button('Go')).toBeDisabled()
  await field.fill('ii')
  await slider.press('ArrowRight')
  await expect(field).toHaveValue('1')
  await expect(p.locator('.page-entry')).toContainText('PDF 3')
  await expect(preview).toBeInViewport({ ratio: 1 })
  expect(await preview.evaluate((el: HTMLCanvasElement) => el.height > el.width)).toBe(true)
  await expect(current).toContainText('1 of 5 · i')
  await expect(back).toHaveCount(0)
  expect(await original.evaluate((el) => el.isConnected)).toBe(true)
  expect(await pan()).toEqual([45, 55])
  await slider.press('Escape')
  await expect(p.locator('.page-pop')).toHaveCount(0)
  await current.click()
  await expect(r.label('Page number')).toHaveValue('1')
  const rect = (await slider.boundingBox())!
  await p.mouse.move(rect.x + 7, rect.y + rect.height / 2)
  await p.mouse.down()
  await p.mouse.move(rect.x + rect.width * 0.5, rect.y + rect.height / 2, { steps: 10 })
  await expect(r.label('Page number')).toHaveValue('3')
  await expect(p.getByRole('img', { name: 'Preview of Page 3 · 1' })).toHaveAttribute(
    'aria-busy',
    'false',
  )
  await expect(preview).toBeVisible()
  await p.mouse.move(rect.x + rect.width + 10, rect.y + rect.height / 2, { steps: 10 })
  await p.mouse.up()
  await expect(r.label('Page number')).toHaveValue('5')
  expect(await saved()).toEqual(before)
  await slider.press('Enter')
  await expect(r.sheet(5)).toBeVisible()
  await back.click()
  await expect(r.sheet(1)).toBeVisible()
  await expect.poll(pan).toEqual([45, 55])
  await expect(back).toHaveCount(0)
})

test('disambiguates repeated labels with the slider at maximum app scale', async ({
  reader: r,
}) => {
  const file = r.path('Volumes.pdf')
  const pdf = await PDFDocument.create()
  for (let n = 1; n <= 4; n++) pdf.addPage().drawText('PDF page ' + n)
  pdf.catalog.set(
    PDFName.of('PageLabels'),
    pdf.context.obj({ Nums: [0, { S: 'D' }, 2, { S: 'D' }] }),
  )
  await writeFile(file, await pdf.save())
  await r.size(760, 540)
  await r.finder(file)
  await r.sheet(1).waitFor()
  const p = r.page
  for (let n = 0; n < 5; n++) await p.keyboard.press('Control+=')
  await expect.poll(() => p.evaluate(() => innerHeight)).toBe(360)
  await r.button('Go to page').click()
  await r.button('Page labels').click()
  const field = r.label('Page label')
  await field.fill('2')
  await expect(r.button('Go')).toBeDisabled()
  await expect(p.locator('.page-preview canvas')).toHaveCount(0)
  const slider = p.getByRole('slider', { name: 'Page', exact: true })
  await slider.press('End')
  await expect(field).toHaveValue('2')
  await expect(p.locator('.page-entry')).toContainText('PDF 4')
  await expect(p.locator('.page-preview canvas')).toBeInViewport({ ratio: 1 })
  await expect(slider).toBeInViewport({ ratio: 1 })
  await r.button('Go').click()
  await expect(r.sheet(4)).toBeVisible()
})

test('discards a late image decode after the next fixed page has painted', async ({
  reader: r,
}) => {
  const file = r.path('Plates.epub')
  await writeFile(file, plateBook())
  await r.finder(file)
  await r.sheet(1).waitFor()
  await r.button('Go to page').click()
  const p = r.page
  const field = r.label('Page number')
  const canvas = p.locator('.page-preview canvas')
  await expect(canvas).toBeVisible()
  // The next page is still compressed in the EPUB. Hold its first decode
  // until the user has selected and seen another page.
  const gate = await p.evaluateHandle(() => {
    const decode = HTMLImageElement.prototype.decode
    const blocked = Promise.withResolvers<void>()
    let started = false
    HTMLImageElement.prototype.decode = async function () {
      HTMLImageElement.prototype.decode = decode
      await decode.call(this)
      started = true
      await blocked.promise
    }
    return { started: () => started, release: blocked.resolve }
  })
  await field.fill('2')
  await expect.poll(() => gate.evaluate((g) => g.started())).toBe(true)
  await field.fill('3')
  await expect(p.getByRole('img', { name: 'Preview of Page 3' })).toBeVisible()
  const third = await canvas.elementHandle()
  await gate.evaluate((g) => {
    g.release()
    return new Promise<void>((done) =>
      requestAnimationFrame(() => requestAnimationFrame(() => done())),
    )
  })
  expect(await third.evaluate((el) => el.isConnected)).toBe(true)
  await expect(canvas).toHaveCount(1)
  await expect(r.sheet(1)).toBeVisible()
  await field.press('Enter')
  await expect(r.sheet(3)).toBeVisible()
})

test('uses the live reflow boundaries, typography and math for a single destination', async ({
  reader: r,
}) => {
  const lines = Array.from({ length: 360 }, (_, n) => 'Station ' + (1000 + n) + ' at $x^2$.')
  await r.finder(await r.newDocument(lines.join('\n\n'), 'Stations.md'))
  const p = r.page
  const preview = p.locator('.preview-content')
  const clip = p.locator('.flow-clip')
  const current = r.button('Go to page')
  await expect(p.locator('.flow-host')).toHaveAttribute('data-ready', 'true')
  const openings = new Set<string>()
  for (const mode of ['Two pages', 'Scroll']) {
    await r.button('Reading settings').click()
    await r.button('Increase text size').click()
    if (mode === 'Scroll') await r.button('Increase text size').click()
    await r.button(mode).click()
    await p.keyboard.press('Escape')
    await expect(p.locator('.flow-host')).toHaveAttribute(
      'data-mode',
      mode === 'Scroll' ? 'scroll' : 'spread',
    )
    const original = await current.innerText()
    const offset = () => clip.evaluate((el) => [el.scrollLeft, el.scrollTop])
    const before = await offset()
    await current.click()
    await r.label('Page number').fill('6')
    await expect(preview).toHaveAttribute('aria-busy', 'false')
    await expect(preview.locator('math').first()).toBeVisible()
    const font = (el: Element) => getComputedStyle(el).fontSize
    expect(await preview.evaluate(font)).toBe(await p.locator('.flow-book').evaluate(font))
    const opening = (await preview.textContent())!.match(/Station \d+/)![0]
    openings.add(opening)
    await expect(current).toHaveText(original)
    expect(await offset()).toEqual(before)
    await expect(r.button('Return to previous location')).toHaveCount(0)
    await r.button('Go').click()
    const first = p.locator('.flow-book p').filter({ hasText: opening })
    await expect(first).toBeInViewport()
    const box = (await first.boundingBox())!
    const frame = (await clip.boundingBox())!
    expect(box.x - frame.x).toBeLessThan(frame.width / 2)
    expect(box.y - frame.y).toBeLessThan(60)
    await r.button('Return to previous location').click()
    await expect(current).toHaveText(original)
    await expect.poll(offset).toEqual(before)
  }
  expect(openings.size).toBe(2)
})

test('limits the excerpt to the selected short EPUB chapter and resets it on dismissal', async ({
  reader: r,
}) => {
  const file = r.path('Survey.epub')
  await writeFile(file, longEpub('Survey', 140, 0, true))
  await r.finder(file)
  const current = r.button('Go to page')
  await expect(current).toHaveText('Station 1 · 1 of 140')
  await current.click()
  const field = r.label('Page number')
  await field.fill('128')
  const excerpt = r.page.locator('.preview-content')
  await expect(excerpt).toContainText('Closing observation 128.')
  await expect(excerpt).not.toContainText('Station 129')
  await expect(excerpt.locator('a, img')).toHaveCount(0)
  await field.press('ArrowUp')
  await expect(excerpt).toContainText('Station 129')
  await field.press('Escape')
  await expect(current).toHaveText('Station 1 · 1 of 140')
  await expect(r.button('Return to previous location')).toHaveCount(0)
  await current.click()
  await expect(excerpt).toContainText('Closing observation 1.')
})
