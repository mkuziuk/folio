import { test, expect } from './app'
import { makeNotes, harborJournal } from '../fixtures/markdown'
import { mkdir, readFile, rename, writeFile, symlink, copyFile } from 'node:fs/promises'
import { join } from 'node:path'
import { unzipSync, zipSync, strToU8 } from 'fflate'

test('opens Markdown in the reader with metadata, illustrated chapters, code, math, tasks, tables and notes', async ({
  reader: r,
}) => {
  const folder = r.path('Journal')
  const md = await makeNotes(folder)
  await r.import(folder)
  const personal = (await r.shelf()).books.filter((b) => !b.starter)
  expect(personal).toHaveLength(1)
  expect(personal[0]).toMatchObject({
    name: 'original-journal.md',
    format: 'markdown',
    packed: true,
    title: 'An Atlas of Tides',
    author: 'Ada West, Mira Woods',
  })
  expect(await readFile(r.path('data', 'Books', personal[0].id, 'original.md'), 'utf8')).toBe(
    harborJournal,
  )
  await r.import(md)
  expect((await r.shelf()).books.filter((b) => !b.starter)).toHaveLength(1)
  await rename(folder, r.path('Moved journal'))
  await r.open('An Atlas of Tides')
  const body = r.page.locator('.flow-book')
  await expect(body).toHaveAttribute('data-markdown', 'true')
  await expect(body).not.toContainText('lang: en')
  await expect(body.locator('h1')).toHaveText('An Atlas of Tides')
  await expect(body.locator('table th')).toHaveCount(3)
  await expect(body.locator('table td[data-align=right]').first()).toHaveText('2.4 m')
  await expect(body.locator('pre [data-syntax=keyword]').first()).toHaveText('function')
  await expect(body.locator('pre')).toContainText('  return (a + b) / 2')
  await expect(body.locator('[data-task=done]')).toHaveCount(1)
  await expect(body.locator('[data-task=open]')).toHaveCount(1)
  await expect(body.locator('math')).toHaveCount(2)
  await expect(body.locator('math[display=block]')).toHaveAttribute('data-tex', /sqrt/)
  await expect(body.locator('img[src]')).toHaveCount(3)
  await expect
    .poll(() =>
      body
        .locator('img')
        .evaluateAll((imgs) => imgs.map((img) => (img as HTMLImageElement).naturalWidth)),
    )
    .toEqual([1000, 1000, 1000])
  await body.locator('a[data-noteref]').first().click()
  await expect(r.page.locator('.footnote-text')).toContainText('low-water mark')
  await r.button('Close footnote').click()
  await body.getByRole('link', { name: 'field sketch' }).click()
  await expect(body.getByRole('heading', { name: 'The field sketch' })).toBeInViewport()
  await r.button('Return to previous location').click()
  await r.button('Table of contents').click()
  await r.page.locator('.chapter-row').filter({ hasText: 'A second reading' }).click()
  const passage = body.getByText('Monday was overcast.', { exact: false })
  await expect(passage).toBeInViewport()
  await passage.click({ button: 'right' })
  await r.button('Highlight mint').click()
  await expect
    .poll(() => r.marks(personal[0].id))
    .toMatchObject([{ quote: 'Monday was overcast. Tuesday the wind changed.', color: 'mint' }])
  await r.button('Back to library').click()
  await r.open('An Atlas of Tides')
  await expect(passage).toBeInViewport()
  await r.button('Ask Codex').click()
  await r.ask('What happened on Tuesday?')
  const request = (await r.audit()).find((e) => e.type === 'question')
  expect(request.references[0].text).toContain('wind changed')
})

test('ignores remote, absolute, hidden and linked image paths, and code examples when importing a Markdown file', async ({
  reader: r,
}) => {
  const folder = r.path('Notes')
  const file = await makeNotes(folder)
  const image = join(folder, 'images', 'second.png')
  await copyFile(image, r.path('private.png'))
  await copyFile(image, join(folder, '.secret.png'))
  await symlink(r.path('private.png'), join(folder, 'linked.png'))
  await mkdir(join(folder, 'extra'))
  await symlink(r.folder, join(folder, 'extra', 'outside'))
  await writeFile(
    file,
    [
      '# Research notes',
      '![Chart](images/second.png)',
      '![Remote](https://invalid.invalid/no.png)',
      '![Hidden](.secret.png)',
      '![Symlink](linked.png)',
      '![External](../private.png)',
      '![Absolute](' + r.path('private.png') + ')',
      '![](extra/outside/private.png)',
      '![](%2e%2e/private.png)',
      '`![](images/third.png)`',
      '<script>alert(1)</script>',
    ].join('\n\n'),
  )
  await r.finder(file)
  const book = (await r.shelf()).books.find((b) => b.format === 'markdown')!
  const packed = unzipSync(await readFile(r.path('data', 'Books', book.id, 'converted')))
  expect(Object.keys(packed).sort()).toEqual(['images/second.png', 'index.md'])
  await expect(r.page.locator('.flow-book img[src]')).toHaveCount(1)
  await expect(r.page.locator('.flow-book')).toContainText('Remote')
  await expect(r.page.locator('.flow-book script')).toHaveCount(0)
})

test('sends TeX, table headers and code indentation as readable context, including a selected formula', async ({
  reader: r,
}) => {
  const text = [
    '# A short proof',
    '',
    '| Name | Type |',
    '| --- | --- |',
    '| radius | number |',
    '',
    '```python',
    'def area(radius):',
    '    return radius ** 2',
    '```',
    '',
    '$$',
    'A = \\pi r^2',
    '$$',
  ].join('\n')
  await r.finder(await r.newDocument(text, 'example.markdown'))
  await r.button('Ask Codex').click()
  await r.ask('What is the code missing?')
  const sent = (await r.audit()).find((e) => e.type === 'question').references[0].text
  expect(sent).toContain('Name\tType')
  expect(sent).toContain('def area(radius):\n    return radius ** 2')
  expect(sent).toContain('$$A = \\pi r^2$$')
  await r.page.locator('.flow-book math').click({ button: 'right' })
  await r.page.locator('.selection-menu .ask-selection').click()
  await r.ask('Explain this formula')
  const followup = (await r.audit()).filter((e) => e.type === 'question').at(-1)
  expect(followup.references.map((c: any) => c.text)).toContain('$$A = \\pi r^2$$')
})

test('paginates long examples and tables in a narrow window and reaches the last paragraph', async ({
  reader: r,
}) => {
  await r.size(805, 600)
  const text = [
    '# A narrow notebook',
    '',
    '```typescript',
    ...Array.from({ length: 85 }, (_, i) => 'const count' + (i + 1) + ' = ' + (i + 1) + ';'),
    '```',
    '',
    '| Name | Type |',
    '| --- | --- |',
    ...Array.from({ length: 75 }, (_, i) => '| row ' + (i + 1) + ' | number |'),
    '',
    '## Conclusion',
    '',
    'The end of the measurements.',
  ].join('\n')
  await r.finder(await r.newDocument(text, 'notebook.md'))
  await r.page.locator('.flow-host[data-ready=true]').waitFor()
  const coverage = new Set<string>()
  for (let n = 0; n < 40; n++) {
    const visible = await r.page.locator('.flow-clip').evaluate((clip) => {
      const frame = clip.getBoundingClientRect()
      const text = document.createTreeWalker(clip, NodeFilter.SHOW_TEXT)
      const found: string[] = []
      let current: Node | null
      while ((current = text.nextNode())) {
        if (!/count\d+|row \d+/.test(current.textContent || '')) continue
        const range = document.createRange()
        range.selectNodeContents(current)
        if (
          [...range.getClientRects()].some(
            (r) =>
              r.left >= frame.left - 1 &&
              r.right <= frame.right + 1 &&
              r.top >= frame.top - 1 &&
              r.bottom <= frame.bottom + 1,
          )
        ) {
          found.push(current.textContent!.match(/count\d+|row \d+/)![0])
        }
      }
      return found
    })
    for (const entry of visible) coverage.add(entry)
    if (await r.button('Next page').isDisabled()) break
    await r.button('Next page').click()
    await r.page.waitForTimeout(210)
  }
  expect(coverage.size).toBe(160)
  await expect(r.page.getByText('The end of the measurements.')).toBeInViewport()
})

test('keeps archive illustrations and chapter links in a multi-file Markdown manuscript', async ({
  reader: r,
}) => {
  const folder = r.path('Manuscript')
  await makeNotes(folder)
  const chapters = {
    'book/index.md': strToU8(
      '# Lighthouses\n\n[Visit the tower](chapters/02.md#the-tower)\n\n![Sunset](art/map.png)',
    ),
    'book/chapters/02.md': strToU8(
      '## The tower\n\nThe view extended to the north.\n\n![Compass](../art/needle.png)\n\n![Detail](../art/view.png)',
    ),
    'book/art/map.png': await readFile(join(folder, 'images', 'shores and seas.png')),
    'book/art/needle.png': await readFile(join(folder, 'images', 'second.png')),
    'book/art/view.png': await readFile(join(folder, 'images', 'third.png')),
  }
  const path = r.path('lighthouses.zip')
  await writeFile(path, zipSync(chapters))
  await r.finder(path)
  const body = r.page.locator('.flow-book')
  await expect(body).toHaveAttribute('data-markdown', 'true')
  await expect(body.locator('img[src]')).toHaveCount(3)
  await body.getByRole('link', { name: 'Visit the tower' }).click()
  await expect(body.getByText('The view extended to the north.')).toBeInViewport()
  await r.button('Return to previous location').click()
  await expect(body.getByRole('heading', { name: 'Lighthouses' })).toBeInViewport()
})

test('pans wide tables and equations without turning the page or losing the last column in chat', async ({
  reader: r,
}) => {
  await r.size(820, 710)
  const columns = Array.from({ length: 11 }, (_, i) => 'Site ' + (i + 1))
  const table = [columns, columns.map(() => '---'), columns.map((_, i) => 'Marker' + (i + 1))].map(
    (row) => '|' + row.join('|') + '|',
  )
  const formula = Array.from(
    { length: 12 },
    (_, i) => '\\frac{a_{' + (i + 1) + '}}{b_{' + i + '}}',
  ).join(' + ')
  const text = [
    '# Observatory',
    '',
    '$$',
    formula,
    '$$',
    '',
    ...table,
    '',
    'The final observation.',
  ].join('\n')
  await r.finder(await r.newDocument(text, 'wide.md'))
  await r.button('Ask Codex').click()
  await expect(r.label('Question for Codex')).toBeFocused()
  const math = r.page.getByRole('region', { name: 'Scrollable equation' })
  const grid = r.page.getByRole('region', { name: 'Scrollable table' })
  await expect(math).toBeVisible()
  await expect(grid).toBeVisible()
  await expect(r.button('Go to page')).toHaveText('1 of 1')
  await grid.focus()
  await r.page.keyboard.press('ArrowRight')
  expect(await grid.evaluate((e) => e.scrollLeft)).toBeGreaterThan(50)
  await math.focus()
  await r.page.keyboard.press('ArrowRight')
  expect(await math.evaluate((e) => e.scrollLeft)).toBeGreaterThan(50)
  await expect(r.button('Go to page')).toHaveText('1 of 1')
  await r.button('Add a reference').click()
  await r.button('Include page image').click()
  await r.ask('What is in the last column?')
  const question = (await r.audit()).find((e) => e.type === 'question')
  expect(question.images).toBe(1)
  expect(question.references[0].text).toContain('Marker11')
  expect(question.references[0].text).toContain('a_{12}')
})
