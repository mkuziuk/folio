import { writeFile } from 'node:fs/promises'
import { illustratedEpub } from '../fixtures/epub'
import { test, expect, type ReaderApp } from './app'

async function importTextbook(r: ReaderApp) {
  const jpeg = await r.app.evaluate(({ nativeImage }) => {
    const bitmap = Buffer.alloc(96 * 26 * 4, 192)
    return Array.from(nativeImage.createFromBitmap(bitmap, { width: 96, height: 26 }).toJPEG(90))
  })
  const file = r.path('Workbook.epub')
  await writeFile(file, illustratedEpub('Workbook', new Uint8Array(jpeg)))
  await r.import(file)
  await expect(r.button('Open Workbook')).toBeVisible()
}

test('reads an image-heavy textbook before the final count and saves a turn during pagination', async ({
  reader: r,
}) => {
  await importTextbook(r)
  // Exercise an early action deterministically, even on a very fast machine.
  // The actual book is already mounted and only nearby sections have layout.
  const early = await r.page.evaluate(
    () =>
      new Promise<{ hidden: number; full: number; turned: boolean }>((resolve) => {
        const observer = new MutationObserver(() => {
          const clip = document.querySelector<HTMLElement>('.flow-host[data-paginating] .flow-clip')
          if (!clip) return
          observer.disconnect()
          const hidden = clip.querySelectorAll('.flow-section[hidden]').length
          const full = clip.querySelectorAll('.flow-section').length
          document.querySelector<HTMLButtonElement>('[aria-label="Next page"]')!.click()
          const turned = clip.scrollLeft > 0
          document.querySelector<HTMLButtonElement>('[aria-label="Back to library"]')!.click()
          resolve({ hidden, full, turned })
        })
        observer.observe(document.body, { childList: true, subtree: true })
        document.querySelector<HTMLButtonElement>('[aria-label="Open Workbook"]')!.click()
      }),
  )
  expect(early.full).toBe(48)
  expect(early.hidden).toBeGreaterThan(40)
  expect(early.turned).toBe(true)
  await expect(r.button('Open Workbook')).toBeVisible()
  await expect.poll(async () => (await r.shelf()).books[0].position?.page).toBe(2)
  await r.open('Workbook')
  await expect(r.button('Go to page')).toHaveText(/^2 of /)
  await expect(r.page.locator('.flow-section')).toHaveCount(48)
})

test('loads only nearby equations and preserves image references, links, bookmarks and search after reopening', async ({
  reader: r,
}) => {
  test.setTimeout(120000)
  await importTextbook(r)
  let reads = 0
  r.page.on('request', (req) => {
    if (req.url().endsWith('/content')) reads++
  })
  await r.open('Workbook')
  const sections = r.page.locator('.flow-section')
  const pictures = sections.locator('img')
  const natural = (el: HTMLImageElement) => [el.naturalWidth, el.naturalHeight]
  await expect(pictures).toHaveCount(48 * 13)
  await expect.poll(() => pictures.first().evaluate(natural)).toEqual([96, 26])
  await expect(pictures.first()).toHaveAttribute('alt', 'Expression 1.1')
  expect(await sections.locator('img[src]').count()).toBeLessThan(80)
  const distant = sections.nth(22).locator('img').first()
  await expect(distant).not.toHaveAttribute('src', /.+/)
  await expect(distant).toHaveAttribute('aria-label', 'Expression 23.1')
  const reserved = await distant.evaluate((e) => [e.clientWidth, e.clientHeight])
  expect(reserved).toEqual([96, 26])
  const firstPage = await r.button('Go to page').innerText()
  await sections.first().getByRole('link', { name: 'Final station' }).click()
  await expect(sections.last().locator('h2')).toBeInViewport()
  const image = sections.last().locator('img').first()
  await expect.poll(() => image.evaluate(natural)).toEqual([96, 26])
  // A locator click can scroll the overflow-hidden columns between presses.
  // Click the equation where the reader sees it on the current page.
  await expect(image).toBeInViewport()
  const box = (await image.boundingBox())!
  await r.page.mouse.dblclick(box.x + box.width / 2, box.y + box.height / 2)
  await expect(r.page.locator('.lightbox img')).toHaveJSProperty('naturalWidth', 96)
  await r.page.keyboard.press('Escape')
  await expect(r.page.locator('.lightbox')).toHaveCount(0)
  await image.click()
  await r.page.locator('.selection-menu .ask-selection').click()
  await r.ask('What is shown?')
  expect((await r.audit()).find((e) => e.type === 'question')).toMatchObject({
    images: 1,
    references: [{ text: 'Expression 48.1' }],
  })
  await r.button('Bookmark page').click()
  const restored = await r.button('Go to page').innerText()
  await r.button('Back to library').click()
  expect(reads).toBeGreaterThan(0)
  reads = 0
  await r.open('Workbook')
  expect(reads).toBe(0)
  await expect(r.button('Close chat')).toBeVisible()
  await expect(r.button('Go to page')).toHaveText(restored)
  await expect(r.button('Remove bookmark')).toBeVisible()
  await expect(sections.last().locator('h2')).toBeInViewport()
  await r.button('Back to library').click()
  await r.restart()
  await r.open('Workbook')
  await expect(r.button('Go to page')).toHaveText(restored)
  await expect(r.button('Remove bookmark')).toBeVisible()
  await expect(r.page.locator('.flow-section').last().locator('h2')).toBeInViewport()
  await r.button('Close chat').click()
  await r.go(1)
  await expect(r.button('Go to page')).toHaveText(firstPage)
  await r.button('Search book').click()
  await r.label('Search in book').fill('Log entry 23.')
  await r.page.locator('.search-hit').first().click()
  const found = r.page.locator('.flow-section').nth(22)
  await expect(found.locator('h2')).toBeInViewport()
  await expect.poll(() => found.locator('img').first().evaluate(natural)).toEqual(reserved)
  for (const [setting, mode] of [
    ['Two pages', 'spread'],
    ['Scroll', 'scroll'],
  ] as const) {
    await r.button('Reading settings').click()
    await r.button(setting).click()
    await r.page.keyboard.press('Escape')
    await expect(r.page.locator('.flow-host')).toHaveAttribute('data-mode', mode)
    await expect(found.locator('p').first()).toBeInViewport()
  }
  await r.button('Back to library').click()
  await r.open('Workbook')
  await expect(found.locator('p').first()).toBeInViewport()
})
