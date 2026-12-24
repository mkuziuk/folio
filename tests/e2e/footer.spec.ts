import { makePdf } from '../fixtures/books'
import { test, expect } from './app'

test('shows the current chapter in the page button and remembers the choice for this book', async ({
  reader: r,
}) => {
  await r.open('Moby Dick')
  const page = r.button('Go to page')
  const initial = await page.innerText()
  expect(initial).toMatch(/^\d+ of \d+$/)
  await r.button('Reading settings').click()
  await r.page.getByRole('switch', { name: 'Customize for this book' }).click()
  await r.page.getByRole('switch', { name: 'Show chapter title' }).click()
  await r.page.keyboard.press('Escape')
  await expect(page).toHaveText('Loomings · ' + initial)

  await page.getByText('Loomings').click()
  await expect(r.label('Page number')).toHaveValue(initial.split(' ')[0])
  await r.button('Next chapter').click()
  await expect(page).toHaveText(/^The Carpetbag · \d+ of \d+$/)
  await r.button('Previous page').click()
  await expect(page).toContainText('Loomings')
  await r.button('Next page').click()
  await expect(page).toContainText('The Carpetbag')
  await r.restart()
  await r.open('Moby Dick')
  await expect(r.button('Go to page')).toContainText('The Carpetbag')
  expect((await r.shelf()).settings.reader.showChapterTitle).toBe(false)
})

test('shortens only the chapter beside Codex and hides the entire footer while reading', async ({
  reader: r,
}) => {
  await r.size(760, 660)
  await r.open('Moby Dick')
  await r.button('Reading settings').click()
  await r.page.getByRole('switch', { name: 'Show chapter title' }).click()
  await r.page.getByRole('switch', { name: 'Hide controls while reading' }).click()
  await r.page.keyboard.press('Escape')
  await r.page.mouse.move(380, 330)
  const footer = r.page.locator('.reader-bottom')
  await expect(footer).toHaveCSS('opacity', '0')
  await r.page.mouse.move(380, 640)
  await expect(footer).toHaveCSS('opacity', '1')
  await r.button('Ask Codex').click()
  await expect(r.page.locator('.chat-top')).toBeVisible()
  await r.button('Table of contents').click()
  await r.page.locator('.chapter-row').filter({ hasText: 'Of the Less Erroneous' }).click()
  const page = r.button('Go to page')
  await expect(page).toHaveText(/^Of the Less Erroneous.* · \d+ of \d+$/)
  const title = page.locator('.page-chapter')
  await expect(title).toHaveCSS('text-overflow', 'ellipsis')
  expect(await title.evaluate((el) => el.clientWidth > 0 && el.scrollWidth > el.clientWidth)).toBe(
    true,
  )
  expect(await page.evaluate((el) => el.scrollWidth <= el.clientWidth)).toBe(true)
  const prev = (await r.button('Previous page').boundingBox())!
  const next = (await r.button('Next page').boundingBox())!
  const pane = (await footer.boundingBox())!
  expect(prev.y).toBe(next.y)
  expect(prev.x + next.x + next.width).toBeCloseTo(pane.width, 0)
  await page.getByText(/^\d+ of \d+$/).click()
  await expect(r.label('Page number')).toBeVisible()
})

test('omits a missing title and preserves PDF page labels, spreads and narrow zoom controls', async ({
  reader: r,
}) => {
  await r.finder(await r.newDocument('A book without headings.'))
  const page = r.button('Go to page')
  await r.button('Reading settings').click()
  await r.page.getByRole('switch', { name: 'Show chapter title' }).click()
  await r.page.keyboard.press('Escape')
  await expect(page).toHaveText('1 of 1')
  await r.button('Back to library').click()
  await r.finder(await makePdf(r.path('Labeled.pdf'), false, true))
  await expect(page).toHaveText('Harbor Almanac · 1 of 5 · i')
  await r.button('Reading settings').click()
  await r.button('Two pages').click()
  await r.page.keyboard.press('Escape')
  await expect(page).toHaveText('Harbor Almanac · 1–2 of 5 · i–ii')
  await r.size(760, 540)
  await r.button('Ask Codex').click()
  await r.button('Zoom in').click()
  await expect(page).toHaveText('1 of 5', { useInnerText: true })
  await r.button('Next page').click()
  await expect(page).toHaveText('2 of 5', { useInnerText: true })
  const next = (await r.button('Next page').boundingBox())!
  expect(next.x + next.width).toBeLessThanOrEqual(
    (await r.page.locator('.zoom-controls').boundingBox())!.x,
  )
})
