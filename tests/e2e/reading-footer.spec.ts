import { test, expect } from './app'
import { makePdf } from '../fixtures/books'

test('opens Go to page from either part of the footer and follows chapter boundaries', async ({
  reader: r,
}) => {
  await r.open('Moby Dick')
  const jump = r.button('Go to page')
  const title = jump.locator('.page-chapter')
  const field = r.label('Page number')
  await expect(jump).toHaveText(/^Loomings · \d+ of \d+$/)
  await expect(jump).toHaveAccessibleDescription(/^Loomings · \d+ of \d+$/)
  await title.click()
  await expect(field).toBeFocused()
  await expect(r.page.locator('.chapter-preview')).toContainText('I: Loomings')
  await r.button('Next chapter').click()
  await expect(title).toHaveText('The Carpetbag')
  const second = await r.pageCount().innerText()
  await r.button('Previous page').click()
  await expect(title).toHaveText('Loomings')
  await r.button('Next page').click()
  await expect(title).toHaveText('The Carpetbag')
  await expect(r.pageCount()).toHaveText(second)
  await r.pageCount().click()
  await expect(field).toBeFocused()
  await field.fill(String(parseInt(second) - 1))
  await field.press('Enter')
  await expect(title).toHaveText('Loomings')
  await r.page.keyboard.press('Control+g')
  await expect(field).toBeFocused()
})

test('truncates the chapter before the count and keeps the arrows centered beside Codex', async ({
  reader: r,
}) => {
  await r.size(760, 630)
  await r.open('Moby Dick')
  await r.button('Ask Codex').click()
  await expect(r.label('Question for Codex')).toBeVisible()
  await r.button('Table of contents').click()
  await r.page.locator('.chapter-row').filter({ hasText: 'Of Whales in Paint' }).click()
  const title = r.page.locator('.page-chapter')
  await expect(title).toHaveText(/^Of Whales in Paint.*in Stars$/)
  await expect(title).toHaveCSS('text-overflow', 'ellipsis')
  await expect(r.pageCount()).toHaveText(/^\d+ of \d+$/)
  const layout = await r.page.locator('.reader-bottom').evaluate((footer) => {
    const box = (selector: string) => footer.querySelector(selector)!.getBoundingClientRect()
    const chapter = footer.querySelector('.page-chapter')!
    const count = footer.querySelector('.page-count')!
    const left = box('[aria-label="Previous page"]')
    const right = box('[aria-label="Next page"]')
    const bar = footer.getBoundingClientRect()
    return {
      centered: Math.abs(left.left + right.right - bar.left - bar.right) < 1,
      oneLine: box('.page-chapter').top === box('.page-count').top,
      clipped: chapter.clientWidth > 0 && chapter.scrollWidth > chapter.clientWidth,
      intact: count.scrollWidth === count.clientWidth && count.clientWidth > 0,
      fits: box('.reader-history').right <= left.left && right.right <= bar.right,
    }
  })
  expect(layout).toEqual({ centered: true, oneLine: true, clipped: true, intact: true, fits: true })
  await title.click()
  await expect(r.label('Page number')).toBeFocused()
})

test('keeps PDF page labels, zoom, history and navigation usable in a narrow pane', async ({
  reader: r,
}) => {
  await r.finder(await makePdf(r.path('labels.pdf'), false, true))
  await r.sheet(1).waitFor()
  const jump = r.button('Go to page')
  await expect(jump).toHaveText('Harbor Almanac · 1 of 5 · i')
  await r.go(3)
  await expect(r.button('Recognize text')).toBeVisible()
  await r.button('Zoom in').click()
  await expect(jump).toHaveText('The tide markers · 3 of 5 · 1')
  await r.size(760, 540)
  await r.button('Ask Codex').click()
  await expect(r.label('Question for Codex')).toBeVisible()
  await expect(jump).toHaveText('3 of 5', { useInnerText: true })
  const history = (await r.page.locator('.reader-history').boundingBox())!
  const prev = (await r.button('Previous page').boundingBox())!
  const next = (await r.button('Next page').boundingBox())!
  const zoom = (await r.page.locator('.zoom-controls').boundingBox())!
  expect(history.x + history.width).toBeLessThanOrEqual(prev.x)
  expect(next.x + next.width).toBeLessThanOrEqual(zoom.x)
  await r.button('Next page').click()
  await expect(r.pageCount()).toHaveText('4 of 5')
  await r.button('Close chat').click()
  await expect(jump).toHaveText('An evening crossing · 4 of 5 · 2', { useInnerText: true })
})

test('remembers the title preference per book and hides it with the other controls', async ({
  reader: r,
}) => {
  await r.open('Moby Dick')
  const jump = r.button('Go to page')
  const pages = await r.pageCount().innerText()
  const settings = r.button('Reading settings')
  const toggle = r.page.getByRole('switch', { name: 'Show chapter title' })
  const customize = r.page.getByRole('switch', { name: 'Customize for this book' })
  await settings.click()
  await expect(toggle).toBeChecked()
  await toggle.click()
  await expect(jump).toHaveText(pages)
  await customize.click()
  await toggle.click()
  await expect(jump).toHaveText('Loomings · ' + pages)
  await r.page.getByRole('switch', { name: 'Hide controls while reading' }).click()
  await r.page.keyboard.press('Escape')
  await r.page.mouse.move(50, 250)
  const footer = r.page.locator('.reader-bottom')
  await expect(footer).toHaveCSS('opacity', '0')
  await r.page.mouse.move(50, 300)
  await expect(footer).toHaveCSS('opacity', '1')
  await r.restart()
  await r.open('Moby Dick')
  await expect(r.button('Go to page')).toHaveText('Loomings · ' + pages)
  await r.button('Reading settings').click()
  await r.page.getByRole('switch', { name: 'Customize for this book' }).click()
  await expect(r.button('Go to page')).toHaveText(pages)
  await r.button('Reset reading settings').click()
  await expect(r.button('Go to page')).toHaveText('Loomings · ' + pages)
})

test('omits the separator when a document has no chapters', async ({ reader: r }) => {
  await r.finder(await r.newDocument('A page without a heading.'))
  await expect(r.button('Go to page')).toHaveText('1 of 1')
  await expect(r.page.locator('.page-separator')).toHaveCount(0)
})

test('follows headings on the same page and preserves an imported title', async ({ reader: r }) => {
  const text = '# Preface\n\nTake a seat.\n\n## II: A change of course\n\nThe wind shifts.'
  await r.finder(await r.newDocument(text, 'headings.md'))
  const jump = r.button('Go to page')
  await expect(jump).toHaveText('Preface · 1 of 1')
  await jump.click()
  await expect(r.page.locator('.chapter-preview .ellipsis')).toHaveText('Preface')
  await r.page.keyboard.press('Escape')
  await r.button('Table of contents').click()
  await r.page.locator('.chapter-row').filter({ hasText: 'A change of course' }).click()
  await expect(jump).toHaveText('II: A change of course · 1 of 1')
})

test('previews the same title as the footer after a short chapter number', async ({
  reader: r,
}) => {
  await r.finder(await r.newDocument('# II\n\n## The river\n\nWe set sail.', 'crossing.md'))
  const jump = r.button('Go to page')
  await expect(jump).toHaveText('The river · 1 of 1')
  await jump.click()
  await expect(r.page.locator('.chapter-preview .ellipsis')).toHaveText('The river')
})
