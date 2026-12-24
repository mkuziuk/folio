import { test, expect, type ReaderApp } from './app'

test('overlays a zoomed PDF without resizing, repainting or turning its pages', async ({
  reader: r,
}) => {
  const p = r.page
  await r.size(920, 660)
  await r.pdf()
  await r.go(2)
  await r.button('Zoom in').click()
  await expect(r.button('Page zoom')).toHaveText('125%')
  const host = p.locator('.fixed-host')
  const sheet = r.sheet(2)
  const open = r.button('Table of contents')
  const panel = p.getByRole('complementary', { name: 'Book navigation' })
  const canvas = await sheet.locator('canvas').elementHandle()
  await host.evaluate((el) => (el.scrollTop = 55))
  const before = await sheet.boundingBox()
  const top = await host.evaluate((el) => el.scrollTop)
  expect(top).toBeGreaterThan(0)
  await open.click()
  await expect(panel).toBeVisible()
  await expect(open).toHaveAttribute('aria-expanded', 'true')
  expect(
    await panel.evaluate((el) => {
      const nav = el.getBoundingClientRect()
      const bar = document.querySelector('.reader-bar')!.getBoundingClientRect()
      const style = getComputedStyle(el)
      return {
        flush: nav.left === 0 && nav.top === bar.bottom && nav.bottom === innerHeight,
        opaque: style.backgroundColor.startsWith('rgb(') && style.backdropFilter === 'none',
        pageUnderneath: document.querySelector('.reader-stage')!.getBoundingClientRect().left === 0,
      }
    }),
  ).toEqual({ flush: true, opaque: true, pageUnderneath: true })
  for (const tab of ['Bookmarks', 'Notes', 'Contents']) {
    await r.button(tab).click()
    await expect(r.button(tab)).toHaveAttribute('aria-pressed', 'true')
    expect(await sheet.boundingBox()).toEqual(before)
    expect(await host.evaluate((el) => el.scrollTop)).toBe(top)
  }
  await r.button('Close navigation').focus()
  await p.keyboard.press('Escape')
  await expect(open).toBeFocused()
  await p.keyboard.press('Enter')
  await expect(panel).toBeVisible()
  // An outside click dismisses the overlay without hitting the next-page edge.
  await p.mouse.click(911, 320)
  await expect(open).toHaveAttribute('aria-expanded', 'false')
  await expect(sheet).toBeVisible()
  await expect(r.button('Page zoom')).toHaveText('125%')
  expect(await sheet.boundingBox()).toEqual(before)
  expect(await canvas.evaluate((el) => el.isConnected)).toBe(true)
  await open.click()
  await expect(panel).toBeVisible()
  await r.button('Page zoom').focus()
  await expect(panel).toBeHidden()
  await expect(r.button('Page zoom')).toBeFocused()
  await r.size(760, 540)
  await r.button('Ask Codex').click()
  await expect(p.locator('.chat-top')).toBeVisible()
  await open.click()
  await expect(panel).toBeVisible()
  expect(
    await panel.evaluate(
      (el) =>
        el.getBoundingClientRect().right ===
        document.querySelector('.chat-pane')!.getBoundingClientRect().left,
    ),
  ).toBe(true)
  await p.keyboard.press('Escape')
  await expect(panel).toBeHidden()
  await expect(r.button('Page zoom')).toHaveText('125%')
  await expect(sheet).toBeVisible()
})

test('keeps the EPUB text, line breaks and pagination fixed under book navigation', async ({
  reader: r,
}) => {
  await r.size(840, 650)
  await r.open('Moby Dick')
  const p = r.page
  const paragraph = p.locator('.flow-book p').filter({ hasText: 'Call me Ishmael.' }).first()
  await expect(paragraph).toBeInViewport()
  const layout = () =>
    paragraph.evaluate((el) => {
      const range = document.createRange()
      range.selectNodeContents(el)
      return {
        lines: [...range.getClientRects()].map(({ x, y, width, height }) => [x, y, width, height]),
        font: getComputedStyle(el).fontSize,
        page: document.querySelector<HTMLElement>('[aria-label="Go to page"]')!.innerText,
      }
    })
  const original = await layout()
  await r.button('Table of contents').click()
  await expect(r.button('Close navigation')).toBeVisible()
  expect(await layout()).toEqual(original)
  await r.button('Close navigation').click()
  await expect(r.button('Table of contents')).toHaveAttribute('aria-expanded', 'false')
  expect(await layout()).toEqual(original)
  await r.button('Table of contents').click()
  const chapter = p.locator('.chapter-row').nth(40)
  await chapter.click()
  await expect(r.button('Close navigation')).toBeHidden()
  await expect(r.button('Go to page')).not.toHaveText(original.page)
  await r.button('Table of contents').click()
  await expect(chapter).toBeInViewport({ ratio: 1 })
  // When reopening mid-book, the header must not cut through a line of type.
  const clipped = await p.locator('.book-panel-body').evaluate((list) => {
    const top = list.getBoundingClientRect().top
    const range = document.createRange()
    return [...list.querySelectorAll('.chapter-row')].some((row) => {
      range.selectNodeContents(row)
      return [...range.getClientRects()].some((line) => line.top < top && line.bottom > top)
    })
  })
  expect(clipped).toBe(false)
})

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

test('follows app appearance in Codex without changing the open book’s paper or ink', async ({
  reader: r,
}) => {
  const p = r.page
  await r.open('The Great Gatsby')
  await r.button('Ask Codex').click()
  await expect(r.label('Question for Codex')).toBeFocused()
  const chat = p.locator('.chat-pane')
  for (const paper of ['Night', 'Dusk', 'Paper', 'Sepia']) {
    await r.button('Reading settings').click()
    const swatch = r.button(paper)
    await swatch.click()
    const [background, ink] = await swatch.evaluate((button) => {
      const style = getComputedStyle(button)
      return [style.backgroundColor, style.color]
    })
    await p.keyboard.press('Escape')
    const check = async (scheme: 'light' | 'dark') => {
      const dark = scheme === 'dark'
      const surface = dark ? 'rgb(41, 41, 39)' : 'rgb(255, 255, 255)'
      await expect(chat).toHaveCSS('color-scheme', scheme)
      await expect(chat).toHaveCSS('color', dark ? 'rgb(244, 243, 239)' : 'rgb(39, 38, 34)')
      await expect(chat).toHaveCSS('background-color', surface)
      await expect(p.locator('.composer')).toHaveCSS('background-color', surface)
      await expect(p.locator('.reading-pane')).toHaveCSS('background-color', background)
      await expect(p.locator('.flow-book')).toHaveCSS('color', ink)
    }
    await p.emulateMedia({ colorScheme: 'light' })
    await check('light')
    await r.button('Settings').click()
    await r.button('Dark').click()
    await check('dark')
    await p.emulateMedia({ colorScheme: 'dark' })
    await r.button('Light').click()
    await check('light')
    await r.button('System').click()
    await r.button('Close').click()
    await check('dark')
    await p.emulateMedia({ colorScheme: 'light' })
    await check('light')
    await p.emulateMedia({ colorScheme: 'dark' })
    await check('dark')
  }
})

test('keeps reader and canvas panels dark on Night paper while chat menus stay light', async ({
  reader: r,
}) => {
  const p = r.page
  await r.pdf()
  await r.button('Reading settings').click()
  await r.button('Night').click()
  await expect(p.locator('.reading-settings')).toHaveCSS('color-scheme', 'dark')
  await p.keyboard.press('Escape')
  await r.button('Ask Codex').click()
  await expect(r.label('Question for Codex')).toBeFocused()
  await p.getByRole('separator', { name: 'Resize chat' }).press('End')
  await r.button('Settings').click()
  await expect(p.locator('.preferences')).toHaveCSS('color-scheme', 'light')
  await r.button('Close').click()
  await r.button('Chat history').click()
  await expect(p.locator('.chat-history')).toHaveCSS('color-scheme', 'light')
  await p.keyboard.press('Escape')
  await r.button('Close chat').click()
  await r.button('Table of contents').click()
  await r.button('Notes').click()
  await expect(p.locator('.book-panel')).toHaveCSS('color-scheme', 'dark')
  await r.button('Add canvas note').click()
  await expect(p.locator('.note-editor')).toHaveCSS('color-scheme', 'dark')
  await r.button('Plot function').click()
  await expect(p.locator('.plot-pop')).toHaveCSS('color-scheme', 'dark')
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

test('scales the whole app with Settings and shortcuts without changing book or chat sizes', async ({
  reader: r,
}) => {
  const scale = () =>
    r.app.evaluate(({ BrowserWindow }) =>
      Math.round(BrowserWindow.getAllWindows()[0].webContents.getZoomFactor() * 100),
    )
  const original = (await r.shelf()).settings
  await r.page.keyboard.press('Control+=')
  await expect.poll(scale).toBe(110)
  await r.button('Settings').click()
  await expect(r.label('App scale')).toHaveText('110%')
  await r.page.keyboard.press('Control+Shift+=')
  await expect(r.label('App scale')).toHaveText('120%')
  await r.page.keyboard.press('Control+-')
  await expect(r.label('App scale')).toHaveText('110%')
  await r.button('Increase app scale').click()
  await expect.poll(scale).toBe(120)
  await r.restart()
  await expect.poll(scale).toBe(120)
  await r.pdf()
  await r.button('Zoom in').click()
  await r.button('Ask Codex').click()
  await r.label('Question for Codex').fill('Keep this draft')
  await r.page.keyboard.press('Control+0')
  await expect.poll(scale).toBe(100)
  await expect(r.button('Page zoom')).toHaveText('125%')
  await expect(r.label('Question for Codex')).toHaveValue('Keep this draft')
  const { bookSize, reader, chatFontSize } = original
  expect((await r.shelf()).settings).toMatchObject({ bookSize, reader, chatFontSize })
  await r.size(760, 540)
  await r.button('Settings').click()
  for (let i = 0; i < 5; i++) await r.page.keyboard.press('Control+=')
  await expect(r.button('Increase app scale')).toBeDisabled()
  await expect(r.button('Reset app scale')).toBeInViewport()
  await r.button('Reset app scale').click()
  await expect.poll(scale).toBe(100)
})

test('expands chat past 700 pixels to the whole window and restores the page from a citation', async ({
  reader: r,
}) => {
  await r.pdf()
  await r.button('Ask Codex').click()
  await r.allowSpoilers()
  await r.ask('Refine the partitions')
  const divider = r.page.getByRole('separator', { name: 'Resize chat' })
  const box = (await divider.boundingBox())!
  await r.page.mouse.move(box.x + box.width / 2, 200)
  await r.page.mouse.down()
  await r.page.mouse.move(box.x + box.width / 2 - 460, 200, { steps: 4 })
  await r.page.mouse.up()
  await expect(divider).toHaveAttribute('aria-valuenow', '830')
  await expect(r.button('Go to page')).toBeInViewport()
  await divider.press('End')
  await expect(divider).toHaveAttribute('aria-valuenow', '1280')
  await expect(r.button('Close chat')).toBeInViewport()
  await r.size(900, 600)
  await expect(divider).toHaveAttribute('aria-valuenow', '900')
  await r.button('Go to cited page 2').click()
  await expect(r.page.locator('.chat-pane')).toBeHidden()
  await expect(r.sheet(2)).toBeVisible()
  await r.button('Ask Codex').click()
  await expect(divider).toHaveAttribute('aria-valuenow', '900')
  await divider.press('ArrowRight')
  await expect(divider).toHaveAttribute('aria-valuenow', '880')
  await divider.dblclick()
  await expect(divider).toHaveAttribute('aria-valuenow', '370')
  await expect(r.sheet(2)).toBeVisible()
})

async function zoomWithScrollbars(r: ReaderApp) {
  // Force permanent scrollbars even on Macs that hide them by default.
  await r.page.addStyleTag({
    content: `
      .fixed-host { scrollbar-width: auto; scrollbar-color: auto }
      .fixed-host::-webkit-scrollbar { width: 10px; height: 10px }
    `,
  })
  await r.button('Page zoom').click()
  await r.menu('300%').click()
  const host = r.page.locator('.fixed-host')
  await expect
    .poll(() => host.evaluate((el) => el.scrollWidth - el.clientWidth))
    .toBeGreaterThan(80)
  // The new horizontal bar reduces the height available for page fit.
  // Wait for the second fit before checking the final horizontal position.
  await host.evaluate(
    () =>
      new Promise<void>((done) => requestAnimationFrame(() => requestAnimationFrame(() => done()))),
  )
}

test('keeps a PDF pan that starts while the viewer is refitting its height', async ({
  reader: r,
}) => {
  await r.size(760, 540)
  await r.pdf()
  await zoomWithScrollbars(r)
  const pan = await r.page.locator('.fixed-host').evaluate(async (host) => {
    // A horizontal scrollbar can take a row of space just as the first pan arrives.
    const height = () => host.querySelector<HTMLElement>('.fixed-sheet')!.offsetHeight
    const before = height()
    await new Promise<void>((done) => {
      const observer = new ResizeObserver(() => {
        observer.disconnect()
        host.scrollTo(45, 55)
        requestAnimationFrame(() => requestAnimationFrame(() => done()))
      })
      observer.observe(host)
      host.style.bottom = '14px'
    })
    return { before, after: height(), top: host.scrollTop, left: host.scrollLeft }
  })
  expect(pan.after).toBeLessThan(pan.before)
  expect(pan.left).toBeGreaterThan(0)
  expect(Math.abs(pan.top - (55 * pan.after) / pan.before)).toBeLessThan(1)
})

test('pans an enlarged PDF first and turns once on the next swipe at the edge', async ({
  reader: r,
}) => {
  await r.size(920, 660)
  await r.pdf()
  await expect(r.button('Lock horizontal position')).toHaveCount(0)
  await zoomWithScrollbars(r)
  const host = r.page.locator('.fixed-host')
  const x = () => host.evaluate((el) => el.scrollLeft)
  const center = await x()
  expect(center).toBeGreaterThan(40)
  await r.page.mouse.move(400, 300)
  await r.page.mouse.wheel(80, 0)
  await expect.poll(x).toBeGreaterThan(center)
  await r.page.mouse.wheel(1200, 0)
  await expect
    .poll(() => host.evaluate((el) => el.scrollWidth - el.clientWidth - el.scrollLeft))
    .toBeLessThan(2)
  await expect(r.sheet(1)).toBeVisible()
  // The next input starts a new trackpad gesture, beyond the momentum tail.
  await r.page.waitForTimeout(200)
  await r.page.mouse.wheel(130, 4)
  await expect(r.sheet(2)).toBeVisible()
  await expect
    .poll(() =>
      host.evaluate((el) => Math.round((el.scrollWidth - el.clientWidth) / 2) - el.scrollLeft),
    )
    .toBe(0)
  await host.evaluate((el) => (el.scrollLeft = 0))
  await r.page.mouse.wheel(-120, 0)
  await expect(r.sheet(1)).toBeVisible()
})

test('locks the horizontal position across PDF swipes, scrolling, resize and restart', async ({
  reader: r,
}) => {
  await r.size(920, 660)
  await r.pdf()
  await zoomWithScrollbars(r)
  const host = () => r.page.locator('.fixed-host')
  const offset = () =>
    host().evaluate((el) => Math.round((el.scrollLeft * 100) / (el.scrollWidth - el.clientWidth)))
  await expect.poll(offset).toBe(50)
  await host().evaluate((el) => (el.scrollLeft = (el.scrollWidth - el.clientWidth) / 4))
  await r.button('Lock horizontal position').click()
  await expect(r.button('Unlock horizontal position')).toHaveAttribute('aria-pressed', 'true')
  await expect.poll(offset).toBe(25)
  await r.page.mouse.move(440, 300)
  await r.page.mouse.wheel(0, 100)
  await expect.poll(() => host().evaluate((el) => el.scrollTop)).toBeGreaterThan(0)
  await r.page.mouse.wheel(120, 10)
  await expect(r.sheet(2)).toBeVisible()
  await expect.poll(offset).toBe(25)
  await r.page.mouse.wheel(-120, 0)
  await expect(r.sheet(1)).toBeVisible()
  await expect.poll(offset).toBe(25)
  await r.restart()
  await r.open('Harbor Almanac')
  await expect(r.button('Unlock horizontal position')).toBeVisible()
  await expect.poll(offset).toBe(25)
  await r.size(850, 710)
  await expect.poll(offset).toBe(25)
  await r.button('Reading settings').click()
  await r.button('Scroll').click()
  await r.page.keyboard.press('Escape')
  await expect.poll(offset).toBe(25)
  await r.page.mouse.move(370, 300)
  await r.page.keyboard.down('Shift')
  await r.page.mouse.wheel(0, 100)
  await r.page.keyboard.up('Shift')
  await expect(r.pageCount()).toHaveText(/^2 of /)
  await expect.poll(offset).toBe(25)
  await r.button('Unlock horizontal position').click()
  await expect.poll(offset).toBe(25)
  await r.page.mouse.move(370, 300)
  await r.page.mouse.wheel(-100, 0)
  await expect.poll(offset).toBeLessThan(25)
})

test('accepts a single sideways touch on a locked page and ignores vertical or multi-touch gestures', async ({
  reader: r,
}) => {
  await r.size(920, 660)
  await r.pdf()
  const host = r.page.locator('.fixed-host')
  // Pan as soon as the enlarged page appears, before the scrollbar forces
  // another fit. The reader must not recenter the page under the finger.
  await host.evaluate((el) => {
    const pan = new MutationObserver(() => {
      if (el.scrollWidth <= el.clientWidth) return
      pan.disconnect()
      el.scrollLeft = 0
    })
    pan.observe(el.querySelector('.fixed-track')!, { attributes: true, attributeFilter: ['style'] })
  })
  await zoomWithScrollbars(r)
  const left = () => host.evaluate((el) => el.scrollLeft)
  expect(await left()).toBe(0)
  await r.button('Lock horizontal position').click()
  await expect(r.button('Unlock horizontal position')).toHaveAttribute('aria-pressed', 'true')
  expect(await left()).toBe(0)
  const swipe = (dx: number, dy: number, pinch = false) =>
    host.evaluate(
      (el, { dx, dy, pinch }) => {
        const touch = (x: number, y: number, identifier = 1) =>
          new Touch({ target: el, identifier, clientX: x, clientY: y })
        const start = touch(400, 200)
        el.dispatchEvent(new TouchEvent('touchstart', { bubbles: true, touches: [start] }))
        if (pinch)
          el.dispatchEvent(
            new TouchEvent('touchstart', { bubbles: true, touches: [start, touch(370, 230, 2)] }),
          )
        el.dispatchEvent(
          new TouchEvent('touchend', {
            bubbles: true,
            touches: [],
            changedTouches: [touch(400 + dx, 200 + dy)],
          }),
        )
      },
      { dx, dy, pinch },
    )
  await swipe(-120, 10, true)
  await swipe(-61, 120)
  await expect(r.sheet(1)).toBeVisible()
  await swipe(-120, 4)
  await expect(r.sheet(2)).toBeVisible()
  expect(await left()).toBe(0)
  await swipe(120, 4)
  await expect(r.sheet(1)).toBeVisible()
  expect(await left()).toBe(0)
  await r.button('Unlock horizontal position').click()
  await swipe(-120, 4)
  await expect(r.sheet(1)).toBeVisible()
})
