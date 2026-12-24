import { readFile } from 'node:fs/promises'
import { test, expect } from './app'

test('keeps a checked visual interactive through streaming, resizing and enlargement', async ({
  reader: r,
}) => {
  const page = r.page
  await r.pdf()
  await r.button('Ask Codex').click()
  await r.allowSpoilers()
  await r.label('Question for Codex').fill('Make the square interactive')
  await r.button('Send question').click()
  const frame = page.frameLocator('iframe[title="Area of a square"]')
  const slider = frame.getByRole('slider')
  await expect(slider).toBeVisible()
  await expect(r.button('Stop answer')).toBeVisible()
  await slider.press('ArrowRight')
  await expect(frame.locator('output')).toHaveText('16')
  await expect(r.button('Stop answer')).toHaveCount(0)
  await expect(frame.locator('output')).toHaveText('16')
  await expect(page.locator('.chat-answer math')).toHaveCount(1)
  await expect(r.button('Go to cited page 2')).toBeVisible()
  const [, , preview, render] = await r.audit()
  expect(preview).toMatchObject({ success: true, hasImage: true })
  expect(render).toMatchObject({ success: true, hasImage: false })
  const inline = page.locator('.chat-answer iframe')
  const height = () => inline.evaluate((node) => node.clientHeight)
  const before = await height()
  expect(JSON.parse(preview.text)).toMatchObject({
    width: await inline.evaluate((node) => node.clientWidth),
    height: before,
    warnings: [],
  })
  // Offscreen Electron routes pointer events to the target renderer. Send
  // a real mouse click to the out-of-process frame in its own coordinates.
  const target = page.frames().find((f) => f.url().startsWith('rillo-visual://'))!
  const client = await page.context().newCDPSession(target)
  const explain = frame.getByRole('button', { name: 'Explain' })
  const point = await explain.evaluate((node) => {
    const rect = node.getBoundingClientRect()
    return { x: rect.x + rect.width / 2, y: rect.y + rect.height / 2 }
  })
  await page.locator('.chat-visual').hover()
  expect(
    await inline.evaluate((node, point) => {
      const rect = node.getBoundingClientRect()
      return document.elementFromPoint(rect.x + point.x, rect.y + point.y) === node
    }, point),
  ).toBe(true)
  for (const type of ['mouseMoved', 'mousePressed', 'mouseReleased'] as const)
    await client.send('Input.dispatchMouseEvent', { type, ...point, button: 'left', clickCount: 1 })
  await client.detach()
  await expect(frame.locator('math')).toBeVisible()
  await expect.poll(() => frame.locator('p').evaluate((p) => p.clientHeight)).toBe(120)
  const measured = () =>
    frame.locator('html').evaluate((node) => Math.ceil(node.getBoundingClientRect().height))
  const revealed = await measured()
  expect(revealed).toBeGreaterThan(before + 95)
  await expect.poll(height).toBe(revealed)
  await explain.press('Enter')
  await expect.poll(height).toBe(before)
  await page.getByRole('separator', { name: 'Resize chat' }).press('ArrowLeft')
  await expect(frame.locator('output')).toHaveText('16')
  await page.locator('.chat-visual').hover()
  await r.button('Enlarge visual').click()
  await expect(page.getByRole('dialog', { name: 'Area of a square' })).toBeVisible()
  await expect(frame.locator('output')).toHaveText('16')
  await expect(page.locator('.visual-dialog iframe')).toBeVisible()
  await explain.press('Enter')
  await expect.poll(() => frame.locator('p').evaluate((p) => p.clientHeight)).toBe(120)
  await page.evaluate(() => {
    Object.defineProperty(navigator.clipboard, 'writeText', {
      value: async (text: string) => {
        document.body.dataset.copied = text
      },
    })
  })
  await r.button('Copy HTML').click()
  await expect(r.button('Copied')).toBeVisible()
  await expect(page.locator('body')).toHaveAttribute('data-copied', /slider.oninput/)
  await slider.press('ArrowRight')
  await expect(frame.locator('output')).toHaveText('25')
  await slider.press('Escape')
  await expect(page.getByRole('dialog')).toHaveCount(0)
  await expect(inline).toBeVisible()
  await expect(frame.locator('output')).toHaveText('25')
  await expect.poll(height).toBe(revealed)
  // Escape can arrive while the first resize in the dialog is still queued.
  await page.mouse.move(20, 20)
  const enlarge = r.button('Enlarge visual')
  await enlarge.focus()
  await expect(enlarge).toHaveCSS('opacity', '1')
  await enlarge.press('Enter')
  await expect(page.locator('.visual-dialog iframe')).toBeVisible()
  await slider.press('Escape')
  await expect(page.getByRole('dialog')).toHaveCount(0)
  await expect(frame.locator('output')).toHaveText('25')
  await enlarge.press('Enter')
  await expect(r.button('Copy HTML')).toBeFocused()
  await page.keyboard.press('Escape')
  await expect(enlarge).toBeFocused()
  await r.button('Go to cited page 2').click()
  await expect(r.sheet(2)).toBeVisible()
})

test('restores a visual-only reply with book search off and exports inert source', async ({
  reader: r,
}) => {
  const page = r.page
  await r.pdf()
  await r.button('Ask Codex').click()
  await r.button('Book access').click()
  await page.getByRole('switch', { name: 'Search the open book' }).click()
  await page.keyboard.press('Escape')
  await r.button('Remove current page').click()
  await r.ask('Just the graph')
  const frame = page.frameLocator('iframe[title="Graph only"]')
  await expect(frame.locator('circle')).toBeVisible()
  await expect(page.locator('.chat-problem')).toHaveCount(0)
  expect((await r.audit())[0]).toMatchObject({
    methods: ['html_preview', 'html_render'],
    sandbox: 'read-only',
    shell: false,
  })
  const color = () => frame.locator('html').evaluate((node) => getComputedStyle(node).colorScheme)
  expect(await color()).toBe('light')
  await r.button('Reading settings').click()
  await r.button('Dusk').click()
  await page.keyboard.press('Escape')
  await expect.poll(color).toBe('light')
  await r.button('Settings').click()
  await r.button('Dark').click()
  await expect.poll(color).toBe('dark')
  await r.button('Light').click()
  await expect.poll(color).toBe('light')
  await r.button('Increase chat font size').click()
  await page.keyboard.press('Escape')
  await expect(frame.locator('html')).toHaveCSS('font-size', '15px')
  await r.ask('Explain that graph')
  const history = (await r.audit()).at(-1).earlierConversation
  expect(history[1].text).toContain('Graph only')
  expect(history[1].text).not.toContain('<svg')
  const filename = r.path('graph.md')
  await r.saveTo(filename)
  await r.button('Chat history').click()
  await r.button('Export current chat…').click()
  await expect(page.locator('.toast')).toContainText('Conversation exported')
  expect(await readFile(filename, 'utf8')).toMatch(/```html\n<svg[^]*<\/svg>\n```/)
  await r.restart()
  await r.open('Harbor Almanac')
  await expect(r.page.frameLocator('iframe[title="Graph only"]').locator('circle')).toBeVisible()
  await r.button('New chat').click()
  await expect(r.page.locator('iframe')).toHaveCount(0)
  await r.ask('Show the HTML source')
  await expect(r.page.locator('.chat-answer code')).toHaveText('<button>Source</button>')
  await expect(r.page.locator('.chat-answer iframe, .chat-answer script')).toHaveCount(0)
})

test('reports drawing errors to Codex before publishing so it can repair the plot', async ({
  reader: r,
}) => {
  await r.pdf()
  await r.button('Ask Codex').click()
  await r.ask('Repair a plot')
  const results = (await r.audit()).filter((event) => event.type === 'result')
  expect(results[0]).toMatchObject({
    success: false,
    text: expect.stringContaining('Missing series'),
  })
  expect(results[1]).toMatchObject({ success: false, text: expect.stringContaining('page height') })
  expect(results[2]).toMatchObject({ success: true })
  await expect(r.page.locator('iframe')).toHaveCount(1)
  await expect(r.page.frameLocator('iframe[title="Adjusted plot"]').locator('p')).toHaveText(
    'Series A',
  )
})

test('can stop after a visual, close chat, and return to the partial answer', async ({
  reader: r,
}) => {
  await r.pdf()
  await r.button('Ask Codex').click()
  await r.label('Question for Codex').fill('Hold after the visual')
  await r.button('Send question').click()
  await r.button('Close chat').click()
  await expect
    .poll(async () => (await r.audit()).filter((event) => event.type === 'result').length)
    .toBe(2)
  await r.button('Ask Codex').click()
  const frame = r.page.frameLocator('iframe[title="Area of a square"]')
  await expect(frame.getByRole('slider')).toBeVisible()
  await frame.getByRole('slider').press('ArrowRight')
  await r.button('Stop answer').click()
  await expect(r.page.locator('.chat-answer')).toContainText('Partial reply')
  await expect(r.page.locator('.chat-answer')).not.toContainText('Note saved')
  await expect(frame.locator('output')).toHaveText('16')
  await r.button('Close chat').click()
  await r.button('Ask Codex').click()
  await expect(frame.locator('output')).toHaveText('16')
})

test('only keeps nearby and previously used figures running in a long conversation', async ({
  reader: r,
}) => {
  await r.pdf()
  await r.button('Ask Codex').click()
  await r.ask('Just the graph')
  const book = (await r.shelf()).books.find((b) => b.title === 'Harbor Almanac')!
  await r.page.evaluate(async (bookId) => {
    const [chat] = await window.rillo.chats(bookId)
    const time = Date.now()
    for (let i = 1; i <= 20; i++) {
      await window.rillo.saveMessage({
        id: crypto.randomUUID(),
        time: time + i,
        chatId: chat.id,
        bookId,
        role: 'assistant',
        text: 'Change the angle.',
        model: 'Demo',
        visuals: [
          {
            title: 'Plot ' + i,
            height: 258,
            html: '<div style="height:250px"><input type="range" value="60"></div>',
          },
        ],
      })
    }
  }, book.id)
  await r.restart()
  await r.open(book.title)
  const page = r.page
  await expect(page.locator('.chat-visual')).toHaveCount(21)
  const last = page.frameLocator('iframe[title="Plot 20"]').getByRole('slider')
  await last.press('ArrowRight')
  await expect(last).toHaveValue('61')
  await expect(page.locator('iframe[title="Graph only"]')).toHaveCount(0)
  await page.locator('.chat-log').evaluate((el) => (el.scrollTop = 0))
  await expect(page.frameLocator('iframe[title="Graph only"]').locator('circle')).toBeVisible()
  await expect(page.locator('iframe[title="Plot 19"]')).toHaveCount(0)
  await r.button('Scroll to latest reply').click()
  await expect(last).toHaveValue('61')
  await expect(page.locator('iframe[title="Graph only"]')).toHaveCount(0)

  // Closing one plot from its slider must not take focus back from the
  // next plot's button if both dialogs close before the next paint.
  const previous = page.locator('button[aria-description="Plot 19"]')
  await page.locator('button[aria-description="Plot 20"]').press('Enter')
  await expect(page.getByRole('dialog', { name: 'Plot 20' })).toBeVisible()
  await last.press('Escape')
  await expect(page.getByRole('dialog')).toHaveCount(0)
  await previous.press('Enter')
  await expect(page.getByRole('dialog', { name: 'Plot 19' })).toBeVisible()
  await page.keyboard.press('Escape')
  await expect(previous).toBeFocused()
})

test('isolates scripts from the reader, local data and navigation even with Full access', async ({
  reader: r,
}) => {
  await r.pdf()
  await r.button('Ask Codex').click()
  await r.button('Full access').click()
  await expect(r.button('Full access')).toHaveAttribute('aria-pressed', 'true')
  await r.ask('Just the graph')
  expect((await r.audit())[0]).toMatchObject({ shell: true, sandbox: 'danger-full-access' })
  const page = r.page
  const child = page.frameLocator('iframe[title="Graph only"]').locator('circle')
  await expect(child).toBeVisible()
  await expect(page.locator('iframe')).toHaveAttribute('sandbox', 'allow-scripts')
  const results = await child.evaluate(async () => {
    const denied = (fn: () => unknown) => {
      try {
        fn()
        return false
      } catch {
        return true
      }
    }
    return {
      origin: window.origin,
      app: 'rillo' in window,
      node: 'require' in window || 'process' in window,
      parent: denied(() => window.parent.document),
      storage: denied(() => window.localStorage),
      popup: window.open('about:blank') === null,
      local: await fetch('rillo://app/index.html').then(
        () => true,
        () => false,
      ),
      network: await fetch('https://invalid.invalid/').then(
        () => true,
        () => false,
      ),
    }
  })
  expect(results).toEqual({
    origin: 'null',
    app: false,
    node: false,
    parent: true,
    storage: true,
    popup: true,
    local: false,
    network: false,
  })
  await page.locator('.chat-visual').hover()
  await r.button('Enlarge visual').click()
  await expect(page.locator('.visual-dialog iframe')).toBeVisible()
  await child.evaluate(() => {
    location.href = 'rillo://app/index.html'
  })
  await expect(page.getByRole('dialog')).toHaveCount(0)
  await r.ask('After a blocked navigation')
  await expect(page.locator('.visual-error')).toContainText('Graph only')
  await r.button('Retry').click()
  await expect(child).toBeVisible()
  await expect(page.locator('.chat-answer').last()).toContainText('The answer is here')
  expect(await r.app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows().length)).toBe(1)
})
