import { readFile, writeFile } from 'node:fs/promises'
import { Resvg } from '@resvg/resvg-js'
import { strFromU8, strToU8, unzipSync, zipSync } from 'fflate'
import { longEpub } from '../fixtures/epub'
import { test, expect } from './app'

test('zooms a linked EPUB figure without changing the text size or following the link', async ({
  reader: r,
}) => {
  const png = new Resvg(
    '<svg width="2400" height="900" xmlns="http://www.w3.org/2000/svg">' +
      '<rect width="2400" height="900" fill="blue"/><rect x="700" width="1000" height="900" fill="red"/></svg>',
  )
    .render()
    .asPng()
  const files = unzipSync(longEpub('Charts', 6, 3, png))
  const first = 'Book/pages/1.xhtml'
  files[first] = strToU8(
    strFromU8(files[first]).replace(/(<img[^>]+>)/, '<a href="6.xhtml#start">$1</a>'),
  )
  const file = r.path('Charts.epub')
  await writeFile(file, zipSync(files))
  await r.import(file)
  await r.open('Charts')
  const p = r.page
  const figure = p.locator('.flow-section img').first()
  const viewer = p.locator('.lightbox img')
  const font = () => figure.evaluate((el) => getComputedStyle(el).fontSize)
  const before = await font()
  const page = await r.button('Go to page').innerText()
  await expect(figure).toHaveJSProperty('naturalWidth', 2400)
  await figure.dblclick()
  await expect(viewer).toHaveJSProperty('naturalWidth', 2400)
  await expect(r.button('Fit image')).toHaveText('100%')
  await p.keyboard.press('Escape')
  await expect(viewer).toHaveCount(0)
  await expect(r.button('Go to page')).toHaveText(page)

  // A trackpad can keep targeting the original element for the entire pinch.
  const pinch = () =>
    figure.evaluate((el) => {
      const b = el.getBoundingClientRect()
      el.dispatchEvent(
        new WheelEvent('wheel', {
          bubbles: true,
          cancelable: true,
          ctrlKey: true,
          deltaY: -20,
          clientX: b.x + b.width / 2,
          clientY: b.y + b.height / 2,
        }),
      )
    })
  await pinch()
  await expect(r.button('Fit image')).toHaveText('132%')
  await pinch()
  await expect(r.button('Fit image')).toHaveText('175%')
  await p.keyboard.press('Escape')
  await expect(viewer).toHaveCount(0)
  await expect(r.button('Go to page')).toHaveText(page)
  expect(await font()).toBe(before)

  await figure.click()
  await expect(r.button('Zoom image')).toHaveText('Zoom')
  await r.button('Open link').click()
  await expect(p.getByRole('heading', { name: 'Station 6' })).toBeInViewport()
  await r.button('Return to previous location').click()
  await expect(figure).toBeInViewport()
  await figure.dblclick()
  await p.locator('.image-frame').click()
  await expect(r.button('Fit image')).toHaveText('250%')
  await r.button('Ask about detail').click()
  // The center 40% is red. Cropping a pre-shrunk preview would lose pixels.
  const crop = await p
    .locator('.composer .ref-button img')
    .evaluate(async (img: HTMLImageElement) => {
      await img.decode()
      const ctx = document.createElement('canvas').getContext('2d')!
      ctx.drawImage(img, 0, 0, 1, 1)
      return [img.naturalWidth, img.naturalHeight, ctx.getImageData(0, 0, 1, 1).data[0]]
    })
  expect(crop.slice(0, 2)).toEqual([960, 360])
  expect(crop[2]).toBeGreaterThan(245)

  // At compact widths the text label still needs to fit beside the link button.
  await r.size(760, 540)
  await expect(figure).toBeInViewport()
  await figure.click()
  const zoom = r.button('Zoom image')
  await expect(zoom).toBeInViewport()
  expect(await zoom.evaluate((el) => el.scrollWidth <= el.clientWidth)).toBe(true)
  await zoom.click()
  await expect(viewer).toHaveJSProperty('naturalWidth', 2400)
})

test('keeps a large EPUB in spine order, loads distant figures and restores a bookmarked chapter with chat open', async ({
  reader: r,
}) => {
  test.setTimeout(120000)
  const path = r.path('Pilot.epub')
  await writeFile(path, longEpub('Coast pilot', 160, 4, true))
  await r.import(path)
  await r.open('Coast pilot')
  const sections = r.page.locator('.flow-section')
  const charts = sections.locator('img')
  await expect(sections).toHaveCount(160)
  expect(await sections.locator('h2').allTextContents()).toEqual(
    Array.from({ length: 160 }, (_, i) => 'Station ' + (i + 1)),
  )
  await expect
    .poll(() => charts.first().evaluate((el: HTMLImageElement) => el.naturalWidth))
    .toBe(360)
  // Distant illustrations have a reserved size but are not decoded on open.
  expect(
    await charts.last().evaluate((el: HTMLImageElement) => ({
      width: el.clientWidth,
      height: el.clientHeight,
      lazy: el.loading,
    })),
  ).toEqual({ width: 360, height: 180, lazy: 'lazy' })
  const total = await r.button('Go to page').innerText()
  await sections.first().getByRole('link', { name: 'Final station' }).click()
  await expect(sections.last().locator('h2')).toBeInViewport()
  await expect
    .poll(() => charts.last().evaluate((el: HTMLImageElement) => el.naturalWidth))
    .toBe(360)
  await charts.last().click()
  await r.page.locator('.selection-menu .ask-selection').click()
  await r.ask('What is shown?')
  expect((await r.audit()).find((e) => e.type === 'question')).toMatchObject({
    images: 1,
    references: [{ text: 'Soundings 160' }],
  })
  await r.button('Close chat').click()
  await r.go(1)
  await expect(r.button('Go to page')).toHaveText(total)
  await r.button('Table of contents').click()
  await r.page.locator('.chapter-row').filter({ hasText: 'Station 127' }).click()
  await expect(sections.nth(126).locator('h2')).toBeInViewport()
  await r.button('Search book').click()
  await r.label('Search in book').fill('Log entry 106.')
  await r.page.locator('.search-hit').first().click()
  await expect(sections.nth(105).locator('h2')).toBeInViewport()
  await r.button('Ask Codex').click()
  await expect(r.button('Close chat')).toBeVisible()
  await expect(sections.nth(105).locator('h2')).toBeInViewport()
  await r.button('Bookmark page').click()
  await expect(r.button('Remove bookmark')).toBeVisible()
  const page = await r.button('Go to page').innerText()
  await r.button('Back to library').click()
  await r.restart()
  await r.open('Coast pilot')
  await expect(r.button('Close chat')).toBeVisible()
  await expect(r.button('Go to page')).toHaveText(page)
  await expect(r.page.locator('.flow-section').nth(105).locator('h2')).toBeInViewport()
  await expect(r.button('Remove bookmark')).toBeVisible()
})

test('reserves the right page for an unsized photo without decoding the entire atlas', async ({
  reader: r,
}) => {
  const file = r.path('Atlas.epub')
  const png = await readFile('docs/library.png')
  const width = png.readUInt32BE(16)
  await writeFile(file, longEpub('Atlas', 48, 2, png))
  await r.import(file)
  await r.open('Atlas')
  const photos = r.page.locator('.flow-section img')
  await expect(photos).toHaveCount(48)
  const natural = (image: HTMLImageElement) => image.naturalWidth
  await expect.poll(() => photos.first().evaluate(natural)).toBe(width)
  await expect(photos.last()).not.toHaveAttribute('src', /.+/)
  const size = (image: HTMLImageElement) => [image.clientWidth, image.clientHeight]
  const reserved = await photos.last().evaluate(size)
  expect(reserved).toEqual(await photos.first().evaluate(size))
  const pages = await r.button('Go to page').innerText()
  await r.page.locator('.flow-section').first().getByRole('link', { name: 'Final station' }).click()
  await expect.poll(() => photos.last().evaluate(natural)).toBe(width)
  expect(await photos.last().evaluate(size)).toEqual(reserved)
  await r.go(1)
  await expect(r.button('Go to page')).toHaveText(pages)
  await expect(photos.nth(23)).not.toHaveAttribute('src', /.+/)
})

test('imports and opens a large EPUB using only the regions needed for reading', async ({
  reader: r,
}) => {
  const file = r.path('Offshore.epub')
  await writeFile(file, longEpub('Offshore', 56, 1, 'large'))
  const ranges: number[] = []
  r.page.on('response', (response) => {
    if (response.url().endsWith('/content') && response.request().method() === 'GET') {
      ranges.push(
        response.status() === 206 ? Number(response.headers()['content-length']) : Infinity,
      )
    }
  })
  function checkReads(limit: number) {
    // Every chart is referenced. Only nearby ones should be fetched.
    // Check transferred bytes and request coalescing rather than wall-clock time.
    expect(ranges.length).toBeGreaterThanOrEqual(2)
    expect(ranges.length).toBeLessThan(18)
    expect(ranges.reduce((a, b) => a + b, 0)).toBeLessThan(limit * 1024 * 1024)
  }
  await r.import(file)
  await expect(r.button('Open Offshore')).toBeVisible()
  checkReads(3)
  ranges.length = 0
  await r.open('Offshore')
  const charts = r.page.locator('.flow-section img')
  await expect
    .poll(() => charts.first().evaluate((el: HTMLImageElement) => el.naturalWidth))
    .toBe(360)
  checkReads(8)
  await expect(charts.last()).not.toHaveAttribute('src', /.+/)
  const total = await r.button('Go to page').innerText()
  await r.page.locator('.flow-section').first().getByRole('link', { name: 'Final station' }).click()
  await expect(r.page.locator('.flow-section').last().locator('h2')).toBeInViewport()
  await expect
    .poll(() => charts.last().evaluate((el: HTMLImageElement) => el.naturalWidth))
    .toBe(360)
  await r.go(1)
  await expect(r.button('Go to page')).toHaveText(total)
  checkReads(12)
  // A visual question must also work for a chapter the reader never visited.
  await r.button('Ask Codex').click()
  await r.allowSpoilers()
  await expect(r.button('Close chat')).toBeVisible()
  await r.button('Table of contents').click()
  const middle = await r.page.locator('.chapter-row').nth(27).locator('span').innerText()
  await r.button('Close navigation').click()
  const chart = charts.nth(27)
  await expect(chart).not.toHaveAttribute('src', /.+/)
  await r.button('Add a reference').click()
  await r.button('Add pages…').click()
  await r.page.locator('#attach-pages').fill(middle)
  await r.page.getByRole('switch', { name: 'Include page images' }).click()
  await r.button('Add to question').click()
  await expect(r.page.locator('.composer .ref-button img')).toBeVisible()
  expect(await chart.evaluate((el: HTMLImageElement) => el.naturalWidth)).toBe(360)
  await r.ask('What is shown?')
  expect((await r.audit()).find((e) => e.type === 'question')).toMatchObject({
    images: 1,
    openPage: 1,
    references: [{ page: Number(middle), text: expect.stringContaining('Soundings 28') }],
  })
  await expect(charts.nth(31)).not.toHaveAttribute('src', /.+/)
})
