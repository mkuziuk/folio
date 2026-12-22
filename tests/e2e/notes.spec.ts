import { test, expect } from './app'

test('typesets the Codex partition proof in a narrow chat and keeps wide math scrollable', async ({
  reader: r,
}) => {
  const p = r.page
  await r.size(1000, 950)
  await r.pdf()
  await r.button('Reading settings').click()
  await r.button('Dusk').click()
  await p.keyboard.press('Escape')
  await r.button('Ask Codex').click()
  await r.allowSpoilers()
  await r.ask('Refine the partitions')
  const reply = p.locator('.chat-answer')
  await expect(reply.locator('.katex-error')).toHaveCount(0)
  await expect(reply.locator('.katex-display')).toHaveCount(6)
  await expect(reply.locator('math')).toHaveCount(8)
  await expect(reply.locator('annotation').nth(2)).toContainText(String.raw`\{J\in\mathcal`)
  await expect(reply.locator('annotation').nth(4)).toContainText(String.raw`\begin{aligned}`)
  await expect(r.button('Go to cited page 2')).toBeVisible()
  await p.evaluate(() => document.fonts.ready)
  const wide = reply.locator('.katex-display').last()
  expect(await wide.evaluate((e) => e.scrollWidth - e.clientWidth)).toBeGreaterThan(45)
  expect(await reply.evaluate((e) => e.scrollWidth - e.clientWidth)).toBeLessThan(2)
  expect(
    await wide.evaluate(
      (e) => e.firstElementChild!.getBoundingClientRect().left - e.getBoundingClientRect().left,
    ),
  ).toBeGreaterThanOrEqual(0)
  await reply.locator('.katex-display').nth(2).scrollIntoViewIfNeeded()
  await wide.click()
  const enlarged = p.getByRole('region', { name: 'Enlarged equation' })
  await expect(enlarged).toBeVisible()
  await expect(enlarged.locator('annotation')).toHaveText(
    (await wide.locator('annotation').textContent())!,
  )
  // Isolate copy verification from the computer's clipboard.
  await p.evaluate(() => {
    Object.defineProperty(navigator.clipboard, 'writeText', {
      value: async (text: string) => {
        document.body.dataset.copiedMath = text
      },
    })
  })
  await r.button('Copy LaTeX').click()
  await expect(p.locator('body')).toHaveAttribute(
    'data-copied-math',
    (await wide.locator('annotation').textContent())!.trim(),
  )
  await p.keyboard.press('Escape')
  await expect(enlarged).toHaveCount(0)
  await r.button('Go to cited page 2').click()
  await expect(r.sheet(2)).toBeVisible()
})

test('previews Markdown drafts, keeps selections, saves from Read and exports the original source', async ({
  reader: r,
}) => {
  const { readFile } = await import('node:fs/promises')
  const p = r.page
  await r.pdf()
  await r.button('Table of contents').click()
  await r.button('Notes').click()
  await r.button('Add page note').click()
  const input = r.label('Note')
  const read = p.locator('.note-reading')
  await expect(r.button('Edit')).toHaveAttribute('aria-pressed', 'true')
  await expect(input).toBeFocused()
  const source =
    [
      '# A finer partition',
      'Look at adjacent intervals.  \nKeep the endpoint fixed.',
      '> Each piece has the same measure.',
      '- [x] Revisit the definition\n- [ ] Check the proof',
      '| Box | Length |\n| --- | --- |\n| First | $b-a$ |',
      String.raw`\[\sum_{j=1}^n |I_j| = |I|\]`,
      'A [reference](https://example.com) with `inline code`.',
      '    a literal \\(x\\)',
      '![external](https://invalid.invalid/never.png) [unsafe](javascript:alert(0))',
    ].join('\n\n') + '\n'
  await p.keyboard.insertText(source)
  await expect(input.locator('.cm-line').filter({ hasText: 'adjacent' })).toHaveCount(1)
  await p.keyboard.press('Meta+ArrowUp')
  await p.keyboard.press('ArrowDown')
  await p.keyboard.press('ArrowDown')
  await p.keyboard.press('Home')
  for (let n = 0; n < 8; n++) await p.keyboard.press('ArrowRight')
  for (let n = 0; n < 8; n++) await p.keyboard.press('Shift+ArrowRight')
  expect(await p.evaluate(() => window.getSelection()?.toString())).toBe('adjacent')
  await r.button('Bold').click()
  const markdown = source.replace('adjacent', '**adjacent**')
  await expect(input).toContainText('**adjacent**')
  await r.button('Read').click()
  await expect(r.button('Read')).toHaveAttribute('aria-pressed', 'true')
  await expect(read).toBeFocused()
  await expect(read.locator('h1')).toHaveText('A finer partition')
  await expect(read.locator('strong')).toHaveText('adjacent')
  await expect(read.locator('blockquote')).toHaveText('Each piece has the same measure.')
  await expect(read.locator('input:checked')).toHaveCount(1)
  await expect(read.locator('table tr')).toHaveCount(2)
  await expect(read.locator('.katex')).toHaveCount(2)
  await expect(read.locator('pre code')).toContainText(String.raw`a literal \(x\)`)
  await expect(read.locator('a')).toHaveCount(1)
  await expect(read.locator('img')).toHaveCount(0)
  await p.keyboard.press('Meta+e')
  await expect(input).toBeFocused()
  await expect(input).toContainText('**adjacent**')
  expect(await p.evaluate(() => window.getSelection()?.toString())).toBe('adjacent')
  await p.keyboard.press('Meta+i')
  await expect(input).toContainText('**_adjacent_**')
  await p.keyboard.press('Meta+i')
  await expect(input).toContainText('**adjacent**')
  await r.button('Highlight mint').click()
  await r.button('Read').click()
  await p.keyboard.press('Meta+Enter')
  await expect(p.locator('.saved-note h1')).toHaveText('A finer partition')
  const out = r.path('Notes.md')
  await r.saveTo(out)
  await r.button('Export').click()
  await expect.poll(() => readFile(out, 'utf8').catch(() => undefined)).toContain(markdown)
  await r.restart()
  await r.open('Harbor Almanac')
  await expect(r.button('Notes')).toHaveAttribute('aria-pressed', 'true')
  await r.button('Read note on page 1').click()
  await expect(r.page.locator('.note-reading h1')).toHaveText('A finer partition')
  await r.button('Edit').click()
  await expect(r.label('Note').locator('.md-strong')).toContainText('adjacent')
  await expect(r.button('Highlight mint')).toHaveAttribute('aria-pressed', 'true')
  await r.label('Note').fill('Some unsaved work')
  await r.page.keyboard.press('Escape')
  await expect(r.button('Discard changes')).toBeVisible()
  await r.page.locator('.confirm .toned').click()
  await expect(r.label('Note')).toContainText('Some unsaved work')
  await r.page.keyboard.press('Escape')
  await r.button('Discard changes').click()
  await r.button('Read note on page 1').click()
  await expect(r.page.locator('.note-reading h1')).toHaveText('A finer partition')
  await r.button('Done').click()
})

test('opens a saved Codex proof in Read mode with formulas and live page links, even after restart', async ({
  reader: r,
}) => {
  await r.size(850, 570)
  await r.pdf()
  await r.button('Reading settings').click()
  await r.button('Night').click()
  await r.page.keyboard.press('Escape')
  await r.button('Ask Codex').click()
  await r.allowSpoilers()
  await r.ask('Refine the partitions')
  await r.button('Save answer to Notes').click()
  await expect(r.label('Note').locator('annotation').nth(4)).toContainText(
    String.raw`\begin{aligned}`,
  )
  await r.button('Read').click()
  await expect(r.page.locator('.note-reading .katex-display')).toHaveCount(6)
  await expect(r.button('Save')).toBeInViewport()
  await r.button('Save').click()
  await expect(r.button('Edit saved answer')).toBeVisible()
  await r.restart()
  await r.open('Harbor Almanac')
  await r.button('Table of contents').click()
  await r.button('Notes').click()
  await r.button('Read note on page 2').click()
  const read = r.page.locator('.note-reading')
  await expect(read.locator('math')).toHaveCount(8)
  await expect(read.locator('.katex-error')).toHaveCount(0)
  await read.getByRole('button', { name: 'Go to cited page 2' }).click()
  await expect(r.sheet(2)).toBeVisible()
  await expect(r.button('Close chat')).toBeVisible()
  await expect(r.page.locator('.chat-answer math')).toHaveCount(8)
})
