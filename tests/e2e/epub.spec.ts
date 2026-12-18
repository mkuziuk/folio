import { readFile, writeFile } from 'node:fs/promises'
import { longEpub } from '../fixtures/epub'
import { test, expect } from './app'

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
