import { writeFile } from 'node:fs/promises'
import { strFromU8, strToU8, unzipSync, zipSync } from 'fflate'
import { longEpub } from '../fixtures/epub'
import { test, expect } from './app'

test('keeps the bends of the Mouse’s Tale, its search hit and a highlight through reflow', async ({
  reader: r,
}) => {
  const p = r.page
  const title = 'Alice’s Adventures in Wonderland'
  await r.open(title)
  await expect(p.locator('.flow-book [data-semantic~="epigraph"]')).toHaveCSS(
    'font-style',
    'italic',
  )
  await expect(p.locator('.flow-book blockquote').filter({ hasText: 'Near the Fender' })).toHaveCSS(
    'font-variant-caps',
    'small-caps',
  )
  await r.button('Search book').click()
  await r.label('Search in book').fill('Fury said to')
  await p.locator('.search-hit').first().click()
  const tale = () => r.page.locator('.flow-book blockquote').filter({ hasText: 'Fury said to' })
  const poem = tale()
  const lines = poem.locator('p > span')
  await expect(lines.first()).toBeInViewport()
  const highlighted = (name: string) =>
    r.page.evaluate(
      (key) => Array.from(CSS.highlights.get(key) ?? [], (range) => range.toString()),
      name,
    )
  await expect.poll(() => highlighted('rillo-find')).toEqual(['Fury said to'])
  // Compare the rendered text, including lines that begin with emphasis, to
  // the seven levels in the bundled chapter. One <br> must not add another row.
  const layout = await lines.evaluateAll((els) =>
    els.map((el) => {
      const range = document.createRange()
      range.selectNodeContents(el)
      const text = range.getClientRects()[0]
      const box = el.getBoundingClientRect()
      const style = getComputedStyle(el)
      return {
        level: Math.round((text.left - box.left) / parseFloat(style.fontSize)),
        top: box.top,
        left: box.left,
        height: parseFloat(style.lineHeight),
      }
    }),
  )
  expect(layout.map((line) => line.level).join('')).toBe(
    '012344332100123456544654321031012343232112345654566',
  )
  for (const [i, line] of layout.entries()) {
    const prev = layout[i - 1]
    if (prev && prev.left === line.left) expect(line.top - prev.top).toBeCloseTo(line.height, 1)
  }
  await p.keyboard.press('Escape')
  await lines.first().evaluate((el) => {
    const range = document.createRange()
    range.selectNodeContents(el)
    const selection = window.getSelection()!
    selection.removeAllRanges()
    selection.addRange(range)
    el.dispatchEvent(new MouseEvent('mouseup', { bubbles: true }))
  })
  await r.button('Highlight blue').click()
  await expect.poll(() => highlighted('rillo-blue')).toEqual(['“Fury said to'])
  await r.size(760, 680)
  await r.button('Reading settings').click()
  await r.button('Two pages').click()
  await r.button('Sepia').click()
  for (let n = 0; n < 13; n++) await r.button('Increase text size').click()
  await p.keyboard.press('Escape')
  await expect(p.locator('.flow-host')).toHaveAttribute('data-mode', 'spread')
  await expect(lines.first()).toBeInViewport()
  const fits = await poem.evaluate((el) => {
    const columns = Array.from(el.getClientRects())
    const range = document.createRange()
    range.selectNodeContents(el)
    const boxes = Array.from(range.getClientRects()).filter((rect) => rect.width)
    return (
      columns.length > 1 &&
      boxes.length >= 51 &&
      boxes.every((rect) =>
        columns.some((col) => rect.left >= col.left - 1 && rect.right <= col.right + 1),
      )
    )
  })
  expect(fits).toBe(true)
  await expect.poll(() => highlighted('rillo-blue')).toEqual(['“Fury said to'])
  await r.button('Bookmark page').click()
  await r.button('Back to library').click()
  await r.restart()
  await r.size(760, 680)
  await r.open(title)
  await expect(r.button('Remove bookmark')).toBeVisible()
  await expect(tale().locator('p > span').first()).toBeInViewport()
  await expect.poll(() => highlighted('rillo-blue')).toEqual(['“Fury said to'])
  await r.button('Search book').click()
  await r.label('Search in book').fill('old Fury')
  await r.page.locator('.search-hit').first().click()
  await expect(tale().getByText('old Fury:')).toBeInViewport()
  await expect.poll(() => highlighted('rillo-find')).toEqual(['old Fury'])
})

test('applies only local text formatting in its chapter and keeps the reader in control', async ({
  reader: r,
}) => {
  const files = unzipSync(longEpub('Stanzas', 2, 2))
  const first = 'Book/pages/1.xhtml'
  files[first] = strToU8(
    strFromU8(files[first])
      .replace(
        '</head>',
        `<link rel="stylesheet" href="https://invalid.example/theme.css"/>
        <link rel="stylesheet" href="../absent.css"/>
        <link rel="stylesheet" href="../type.css"/>
        <style>
          .first {text-indent:0}
          .verse p + p {margin-top:1.5em}
          .verse span {display:block;padding-left:1.5em;text-indent:-1em}
          .verse span span {display:inline}
          .scene {text-align:center}
        </style></head>`,
      )
      .replace(
        '</body>',
        `<blockquote class="verse">
          <p><span>First <span style="font-variant:small-caps">stanza</span></span><br/><span>Second line</span></p>
          <p><span>Last stanza</span></p>
        </blockquote>
        <p class="scene">* * *</p><hr/><p class="first">After the break</p>
        <p style="text-indent:-2em;margin-left:2em" onclick="alert(1)">Hanging</p>
        <script>document.body.innerText="Changed"</script></body>`,
      ),
  )
  files['Book/type.css'] = strToU8(`
    @import "https://invalid.example/font.css";
    @font-face { font-family: Book; src:url(https://invalid.example/book.woff) }
    .reader, p {
      position:fixed; display:none; color:lime; background:url(https://invalid.example/leak);
      font-family:Book; font-size:90px; letter-spacing:2em; line-height:8;
      text-indent:1em; margin-top:2em; text-align:start
    }
    p::after {content:"Extra"}
    .verse {font-style:italic}
    .verse p {text-indent:0}
  `)
  const path = r.path('Stanzas.epub')
  await writeFile(path, zipSync(files))
  await r.import(path)
  await r.open('Stanzas')
  const p = r.page
  const sections = p.locator('.flow-section')
  const chapter = sections.first()
  await expect(chapter.locator('script,style,link,[onclick],[class="verse"]')).toHaveCount(0)
  const prose = chapter.locator('p').first()
  await expect(prose).toHaveCSS('text-indent', '21px')
  await expect(sections.last().locator('p').first()).toHaveCSS('text-indent', '0px')
  await expect(chapter.locator('blockquote')).toHaveCSS('font-style', 'italic')
  await expect(chapter.getByText('stanza', { exact: true })).toHaveCSS(
    'font-variant-caps',
    'small-caps',
  )
  await expect(chapter.getByText('stanza', { exact: true })).toHaveCSS('display', 'inline')
  const gap = await chapter.locator('blockquote p + p').evaluate((el) => {
    const css = getComputedStyle(el)
    return parseFloat(css.marginTop) / parseFloat(css.fontSize)
  })
  expect(gap).toBeCloseTo(1.5)
  await expect(chapter.getByText('* * *')).toHaveCSS('text-align', 'center')
  await expect(chapter.locator('hr')).toBeVisible()
  await expect(chapter.getByText('After the break')).toHaveCSS('text-indent', '0px')
  await expect(chapter.getByText('Hanging')).toHaveCSS('text-indent', '-42px')
  await expect(chapter.getByText('Hanging')).toHaveCSS('padding-inline-start', '42px')
  await r.button('Reading settings').click()
  await r.button('Font family').click()
  await r.menu('Georgia').click()
  await r.button('Increase text size').click()
  await r.button('Sepia').click()
  await r.button('Spacing & alignment').click()
  await r.label('Line spacing').press('End')
  await r.label('Paragraph spacing').press('Home')
  await r.page.getByRole('switch', { name: 'Justify text' }).click()
  await p.keyboard.press('Escape')
  await expect(prose).toHaveCSS('margin-block', '0px')
  await expect(prose).toHaveCSS('text-align', 'justify')
  await expect(prose).toHaveCSS('font-size', '22px')
  await expect(prose).toHaveCSS('text-indent', '22px')
  await expect(prose).toHaveCSS('line-height', '49.5px')
  await expect(prose).toHaveCSS('font-family', /Georgia/)
  await expect(prose).toHaveCSS(
    'color',
    await p.locator('.flow-book').evaluate((el) => getComputedStyle(el).color),
  )
  await expect(prose).toHaveCSS('position', 'static')
  await expect(prose).toHaveCSS('background-image', 'none')
})
