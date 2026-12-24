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

test('keeps the Mouse’s Tale shaped, searchable and anchored across reflow', async ({
  reader: r,
}) => {
  const title = 'Alice’s Adventures in Wonderland'
  await r.open(title)
  const p = r.page
  const lines = p
    .locator('.flow-section blockquote')
    .filter({ hasText: 'Fury said to' })
    .locator('p > span')
  await expect(lines).toHaveCount(51)
  // Measure ink, including the first character inside an <em>. Each column
  // has its own origin, even when the poem spans several screens.
  const layout = () =>
    lines.evaluateAll((elements) => {
      const book = document.querySelector<HTMLElement>('.flow-book')!
      const bounds = book.getBoundingClientRect()
      const stride = bounds.width + parseFloat(getComputedStyle(book).columnGap)
      const range = document.createRange()
      const rows = elements.map((el) => {
        range.selectNodeContents(el)
        const rects = [...range.getClientRects()]
        const first = rects[0]
        const page = Math.floor((first.left - bounds.left) / stride)
        const inside = rects.every((rect) => {
          const x = (rect.left - bounds.left) % stride
          return (
            x >= 0 &&
            x + rect.width <= bounds.width + 1 &&
            rect.top >= bounds.top - 1 &&
            rect.bottom <= bounds.bottom + 1
          )
        })
        return {
          x: (first.left - bounds.left) % stride,
          y: first.top,
          last: rects.at(-1)!.top,
          page,
          inside,
        }
      })
      const step = rows[1].x - rows[0].x
      const leading = parseFloat(getComputedStyle(elements[0]).lineHeight)
      return {
        step,
        indents: rows.map((row) => Math.round((row.x - rows[0].x) / step)),
        clipped: rows.filter((row) => !row.inside),
        gaps: rows.filter(
          (row, i) =>
            i && row.page === rows[i - 1].page && Math.abs(row.y - rows[i - 1].last - leading) > 1,
        ),
      }
    })
  // Unmarked lines and the six class levels in the bundled chapter, in order.
  const levels = [
    0, 1, 2, 3, 4, 4, 3, 3, 2, 1, 0, 0, 1, 2, 3, 4, 5, 6, 5, 4, 4, 6, 5, 4, 3, 2, 1, 0, 3, 1, 0, 1,
    2, 3, 4, 3, 2, 3, 2, 1, 1, 2, 3, 4, 5, 6, 5, 4, 5, 6, 6,
  ]
  const normal = await layout()
  expect(normal.step).toBeGreaterThan(15)
  expect(normal.indents).toEqual(levels)
  expect(normal.clipped).toEqual([])
  expect(normal.gaps).toEqual([])
  await r.button('Search book').click()
  await r.label('Search in book').fill('Fury said to a mouse')
  await p.locator('.search-hit').first().click()
  await expect(lines.first()).toBeInViewport()
  const highlight = (name: string) =>
    r.page.evaluate(
      (key) => [...(CSS.highlights.get(key) ?? [])][0]?.toString().replace(/\s+/g, ' '),
      name,
    )
  await expect.poll(() => highlight('rillo-find')).toBe('Fury said to a mouse')
  await r.button('Close search results').click()
  // Select across a visual break so the saved range must retain its original
  // text offsets even though the redundant <br> has no layout box.
  await lines.evaluateAll(([first, second]) => {
    getSelection()!.setBaseAndExtent(first.firstChild!, 1, second.firstChild!, 'a mouse'.length)
    second.dispatchEvent(new MouseEvent('mouseup', { bubbles: true }))
  })
  await r.button('Highlight blue').click()
  await expect.poll(() => highlight('rillo-blue')).toBe('Fury said to a mouse')

  await r.size(760, 540)
  await r.button('Reading settings').click()
  await r.button('Two pages').click()
  await r.button('Night').click()
  for (let i = 0; i < 23; i++) await r.button('Increase text size').click()
  await p.keyboard.press('Escape')
  await expect(p.locator('.flow-host')).toHaveAttribute('data-mode', 'spread')
  await expect(p.locator('.flow-book')).toHaveCSS('font-size', '44px')
  await expect(lines.first()).toBeInViewport()
  const narrow = await layout()
  expect(narrow.step).toBeGreaterThan(0)
  expect(narrow.indents).toEqual(levels)
  expect(narrow.clipped).toEqual([])
  expect(narrow.gaps).toEqual([])
  await expect.poll(() => highlight('rillo-blue')).toBe('Fury said to a mouse')
  await r.button('Back to library').click()
  await r.restart()
  await r.open(title)
  const restored = r.page.locator('.flow-book span').filter({ hasText: 'Fury said to' }).first()
  await expect(restored).toBeInViewport()
  await expect.poll(() => highlight('rillo-blue')).toBe('Fury said to a mouse')
  await r.go(1)
  await r.button('Table of contents').click()
  await r.button('Notes').click()
  await r.page.locator('.saved-main').click()
  await expect(restored).toBeInViewport()
})

test('keeps nested EPUB indents inside narrow columns', async ({ reader: r }) => {
  const files = unzipSync(longEpub('Nested indents', 1, 0))
  files['Book/pages/1.xhtml'] = strToU8(`<html><head>
    <style>div, p { padding-left: 8em }</style>
    </head><body><div><div><p>Inside</p></div></div></body></html>`)
  const file = r.path('Nested.epub')
  await writeFile(file, zipSync(files))
  await r.size(760, 540)
  await r.finder(file)
  await r.button('Reading settings').click()
  await r.button('Two pages').click()
  await r.page.keyboard.press('Escape')
  await expect(r.page.locator('.flow-host')).toHaveAttribute('data-mode', 'spread')
  const text = r.page.locator('.flow-book').getByText('Inside')
  const right = await text.evaluate((el) => {
    const range = document.createRange()
    range.selectNodeContents(el)
    return (
      range.getBoundingClientRect().right - el.closest('.flow-book')!.getBoundingClientRect().right
    )
  })
  expect(right).toBeLessThanOrEqual(1)
})

test('limits chapter CSS to local typography and keeps reader settings in control', async ({
  reader: r,
}) => {
  const files = unzipSync(longEpub('Field notes', 2, 1))
  const opf = 'Book/content.opf'
  files[opf] = strToU8(
    strFromU8(files[opf]).replace(
      '</manifest>',
      '<item id="print" href="print.css" media-type="text/css"/></manifest>',
    ),
  )
  files['Book/print.css'] = strToU8(`
    @import url("https://example.invalid/import.css");
    @font-face { font-family: Untrusted; src: url(https://example.invalid/font) }
    .reader-bar, p { display:none !important; color:red; position:fixed; transform:scale(9);
      background:url(https://example.invalid/pixel); font:80px/1 Untrusted; letter-spacing:4em; }
    p { text-indent:1.25em; margin:3em 0; text-align:justify }
    h2 + p, hr + p, .verse p { text-indent:0 }
    .verse p + p { margin-top:1.5em }
    .verse p > span {display:block; padding-left:1em; text-indent:-1em}
    .verse p > span + br {display:none}
    .verse .second {padding-left:3em}
    .verse span span {font-variant:small-caps}
    .motto {font-style:italic}
    .motto em {font-style:normal}
    .scene {text-align:center; text-indent:0; margin:2em 0}
    #entry { margin-inline-start:2em; text-indent:-1em !important }
    .runaway {text-indent:-700em; padding-left:10000em; margin-top:-1em}
    .runaway::before {content:'invented'}
    @media print {p {font-style:italic}}
  `)
  files['Book/oversized.css'] = strToU8('#entry {padding-left:8em !important}' + ' '.repeat(262144))
  files['Book/pages/1.xhtml'] = strToU8(`<html><head>
    <link rel="stylesheet" href="../print.css"/>
    <link rel="stylesheet" href="../missing.css"/>
    <link rel="stylesheet" href="../oversized.css"/>
    <link rel="stylesheet" href="https://example.invalid/book.css"/>
    <style>p {text-indent:1em} .verse .second {padding-left:4em}</style>
    <style media="print">p {text-indent:4em}</style>
    <style>:is(.hidden, p, .bad) {text-indent:7em}</style>
    <script>document.body.dataset.publisher = 'ran'</script>
    </head><body>
    <h2>Prologue</h2><p>First paragraph</p><p>Second paragraph</p>
    <blockquote class="motto" epub:type="epigraph">Motto <em>source</em></blockquote>
    <div class="verse"><p><span>First <span>voice</span> here</span><br/>
    <span class="second">A word from the shore</span></p><p><span>Next stanza</span></p></div>
    <p id="entry" style="text-indent:0; padding-left:1em; background:url(https://example.invalid/inline);">
      A hanging entry ${'with enough words to wrap '.repeat(5)}</p>
    <p class="scene">* * *</p><hr/><p>After the break</p>
    <p class="runaway" onclick="document.body.dataset.publisher='ran'">Still readable</p>
    </body></html>`)
  const file = r.path('Field notes.epub')
  await writeFile(file, zipSync(files))
  await r.import(file)
  await r.open('Field notes')
  const p = r.page
  const book = p.locator('.flow-book')
  const first = book.getByText('First paragraph')
  const second = book.getByText('Second paragraph')
  await expect(first).toHaveCSS('text-indent', '0px')
  await expect(second).toHaveCSS('text-indent', '21px')
  await expect(second).toHaveCSS('text-align', 'start')
  await expect(second).toHaveCSS('margin-top', '0px')
  await expect(second).toHaveCSS('margin-bottom', '12.6px')
  await expect(book.getByText('Log entry 2.', { exact: false })).toHaveCSS('text-indent', '0px')
  await expect(book.getByText('Motto')).toHaveCSS('font-style', 'italic')
  await expect(book.getByText('source')).toHaveCSS('font-style', 'normal')
  const nested = book.getByText('voice', { exact: true })
  await expect(nested).toHaveCSS('font-variant-caps', 'small-caps')
  await expect(nested).toHaveCSS('display', 'inline')
  await expect(book.getByText('A word from the shore')).toHaveCSS('padding-inline-start', '84px')
  await expect(book.getByText('Next stanza').locator('..')).toHaveCSS('margin-top', '31.5px')
  await expect(book.getByText('* * *')).toHaveCSS('text-align', 'center')
  await expect(book.getByText('* * *')).toHaveCSS('margin-top', '42px')
  await expect(book.locator('hr')).toBeVisible()
  await expect(book.getByText('After the break')).toHaveCSS('text-indent', '0px')
  await expect(book.getByText('Still readable')).toHaveCSS('padding-left', '0px')
  const hanging = book.getByText('A hanging entry', { exact: false })
  expect(
    await hanging.evaluate((el) => {
      const range = document.createRange()
      range.selectNodeContents(el)
      const [a, b] = range.getClientRects()
      return b.left - a.left
    }),
  ).toBeCloseTo(21, 0)
  await expect(
    book.locator('style,script,link,[onclick],[class="verse"],[style*="url"]'),
  ).toHaveCount(0)
  await expect(p.locator('body')).not.toHaveAttribute('data-publisher', 'ran')
  await expect(r.button('Reading settings')).toBeInViewport()
  await r.button('Reading settings').click()
  await r.button('Font family').click()
  await r.menu('Georgia').click()
  await r.button('Increase text size').click()
  await r.button('Night').click()
  await r.button('Spacing & alignment').click()
  await r.label('Line spacing').press('End')
  await r.label('Paragraph spacing').press('End')
  await r.label('Letter spacing').press('End')
  await p.getByRole('switch', { name: 'Justify text' }).click()
  await p.keyboard.press('Escape')
  await expect(second).toHaveCSS('text-align', 'justify')
  await expect(second).toHaveCSS('font-family', /Georgia/)
  await expect(second).toHaveCSS('font-size', '22px')
  await expect(second).toHaveCSS('line-height', '49.5px')
  await expect(second).toHaveCSS('letter-spacing', '3.08px')
  await expect(second).toHaveCSS('margin-bottom', '33px')
  await expect(second).toHaveCSS('text-indent', '22px')
  await expect(second).toHaveCSS('color', await book.evaluate((el) => getComputedStyle(el).color))
  await expect(second).toHaveCSS('position', 'static')
  await expect(second).toHaveCSS('transform', 'none')
  await expect(second).toHaveCSS('display', 'block')
})
