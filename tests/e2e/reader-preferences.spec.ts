import { test, expect } from './app'

test('remembers the last tab and open state per book without saving searches', async ({
  reader: r,
}) => {
  await r.pdf()
  await r.button('Table of contents').click()
  await expect(r.button('Contents')).toHaveAttribute('aria-pressed', 'true')
  await r.button('Bookmarks').click()
  await r.button('Close navigation').click()
  await r.button('Table of contents').click()
  await expect(r.button('Bookmarks')).toHaveAttribute('aria-pressed', 'true')
  await r.label('Search in book').fill('harbor')
  await r.button('Cancel search').click()
  await expect(r.button('Bookmarks')).toHaveAttribute('aria-pressed', 'true')
  await r.button('Back to library').click()
  await r.open('The Great Gatsby')
  await expect(r.button('Close navigation')).toHaveCount(0)
  await r.button('Table of contents').click()
  await r.button('Notes').click()
  await r.label('Search notes').fill('unpublished')
  await r.restart()
  await r.open('Harbor Almanac')
  await expect(r.button('Bookmarks')).toHaveAttribute('aria-pressed', 'true')
  await r.button('Contents').click()
  await r.button('Back to library').click()
  await r.open('The Great Gatsby')
  await expect(r.button('Notes')).toHaveAttribute('aria-pressed', 'true')
  await expect(r.label('Search notes')).toHaveValue('')
  await r.button('Close navigation').click()
  await r.button('Search book').click()
  await r.label('Search in book').fill('harbor')
  await r.button('Back to library').click()
  await r.open('Harbor Almanac')
  await expect(r.button('Contents')).toHaveAttribute('aria-pressed', 'true')
  await r.button('Back to library').click()
  await r.open('The Great Gatsby')
  await expect(r.button('Close navigation')).toHaveCount(0)
  await r.button('Table of contents').click()
  await expect(r.button('Notes')).toHaveAttribute('aria-pressed', 'true')
})

test('applies the global chat font size in the open reader, other books and the next launch', async ({
  reader: r,
}) => {
  await r.open('The Great Gatsby')
  await r.button('Ask Codex').click()
  await r.ask('Math sample')
  const book = r.page.locator('.flow-book')
  const bookSize = await book.evaluate((node) => getComputedStyle(node).fontSize)
  const draft = r.label('Question for Codex')
  await draft.fill('An unfinished follow-up')
  const page = await r.button('Go to page').innerText()
  await expect(r.page.locator('.chat-answer .rich-text')).toHaveCSS('font-size', '14px')
  await r.button('Settings').click()
  await expect(r.page.getByRole('dialog', { name: 'Settings' })).toBeVisible()
  await r.button('Increase chat font size').click()
  await r.button('Increase chat font size').click()
  await expect(r.label('Chat font size')).toHaveText('16')
  await expect(r.page.locator('.chat-answer .rich-text')).toHaveCSS('font-size', '16px')
  await r.button('Close').click()
  await expect(r.page.locator('.chat-question p')).toHaveCSS('font-size', '16px')
  await expect(draft).toHaveCSS('font-size', '16px')
  await expect(draft).toHaveValue('An unfinished follow-up')
  await expect(book).toHaveCSS('font-size', bookSize)
  await expect(r.button('Go to page')).toHaveText(page)
  await r.restart()
  await r.button('Settings').click()
  await expect(r.label('Chat font size')).toHaveText('16')
  await r.button('Close').click()
  await r.open('Frankenstein')
  await r.button('Ask Codex').click()
  await expect(r.label('Question for Codex')).toHaveCSS('font-size', '16px')
  await r.button('Settings').click()
  await r.button('Decrease chat font size').click()
  await expect(r.label('Chat font size')).toHaveText('15')
  await r.button('Reset chat font size').click()
  await r.page.keyboard.press('Escape')
  await expect(r.label('Question for Codex')).toHaveCSS('font-size', '14px')
})

test('keeps global settings reachable with a wide chat and large type in a small window', async ({
  reader: r,
}) => {
  await r.size(760, 540)
  await r.pdf()
  await r.button('Ask Codex').click()
  const divider = r.page.getByRole('separator', { name: 'Resize chat' })
  await divider.press('ArrowLeft')
  await expect(r.button('Settings')).toBeInViewport()
  await r.button('Settings').click()
  const increase = r.button('Increase chat font size')
  for (let i = 0; i < 14; i++) await increase.click()
  await expect(increase).toBeDisabled()
  await r.page.keyboard.press('Escape')
  await r.ask('Refine the partitions')
  await expect(r.page.locator('.chat-answer')).toHaveCSS('font-size', '28px')
  await expect(r.page.locator('.chat-answer .katex-display')).toHaveCount(6)
  expect(
    await r.page.locator('.chat-answer').evaluate((node) => node.scrollWidth - node.clientWidth),
  ).toBeLessThan(2)
  await expect(r.button('Settings')).toBeInViewport()
  await expect(r.button('Close chat')).toBeInViewport()
  await expect(r.button('Send question')).toBeInViewport()
  await r.button('Settings').click()
  await r.button('Reset chat font size').click()
  await r.page.keyboard.press('Escape')
  await expect(r.page.locator('.chat-answer')).toHaveCSS('font-size', '14px')
})

test('keeps page numbers on one line beside long, nested chapter titles', async ({ reader: r }) => {
  await r.size(800, 565)
  const long =
    'Long section on conditional probability and the expected value of a continuous random variable'
  const text = [
    '# Probability notes',
    'An example paragraph about experiments, samples and conditional probability.\n\n'.repeat(650),
    '### ' + long,
    'Nested chapter.',
    '##### ' + 'Appendix'.repeat(25),
    'End of chapter.',
  ].join('\n\n')
  await r.finder(await r.newDocument(text, 'chapter-labels.md'))
  await r.page.locator('.flow-host[data-ready=true]').first().waitFor()
  await r.button('Ask Codex').click()
  await r.button('Table of contents').click()
  const rows = r.page.locator('.chapter-row')
  await expect(rows).toHaveCount(3)
  await expect(rows.nth(1).locator('span')).toHaveText(/^\d{2,}$/)
  const labels = await rows.evaluateAll((items) =>
    items.map((row) => {
      const span = row.querySelector('span')!
      const range = document.createRange()
      range.selectNodeContents(span)
      const number = range.getBoundingClientRect()
      const lines = range.getClientRects().length
      range.selectNodeContents(row.firstChild!)
      const title = range.getClientRects()
      return {
        lines,
        right: Math.round(number.right),
        startsTogether: Math.abs(number.top - title[0].top) < 5,
        wrapped: title.length > 1,
        fits: row.scrollWidth <= row.clientWidth,
      }
    }),
  )
  for (const entry of labels.slice(1)) {
    expect(entry.wrapped).toBe(true)
    expect(entry.fits).toBe(true)
    expect(entry.lines).toBe(1)
    expect(entry.right).toBe(labels[0].right)
    expect(entry.startsTogether).toBe(true)
  }
})
