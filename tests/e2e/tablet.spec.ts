import { mkdir, readdir, rename } from 'node:fs/promises'
import type { Page } from '@playwright/test'
import { test, expect, type ReaderApp } from './app'

// Use a second, isolated offscreen Chromium renderer. It has no preload,
// no persistent storage and no network access to the user's real LAN.
async function tablet(r: ReaderApp) {
  const opening = r.app.waitForEvent('window')
  await r.app.evaluate(({ BrowserWindow }) => {
    const window = new BrowserWindow({
      show: false,
      focusable: false,
      width: 1024,
      height: 768,
      webPreferences: {
        partition: 'tablet-test',
        offscreen: true,
        backgroundThrottling: false,
        sandbox: true,
        contextIsolation: true,
        nodeIntegration: false,
      },
    })
    window.webContents.session.webRequest.onBeforeRequest((request, done) => {
      done({
        cancel: !/^(?:https?|ws):\/\/127\.0\.0\.1:\d+\/|^(?:data|about|blob):/.test(request.url),
      })
    })
    void window.loadURL('about:blank')
  })
  const pad = await opening
  pad.on('pageerror', (e) => r.failures.push(e.message))
  await r.page.evaluate(() => {
    Object.defineProperty(navigator.clipboard, 'writeText', {
      value: async (value: string) => {
        document.body.dataset.invitation = value
      },
    })
  })
  return pad
}

async function pair(r: ReaderApp, pad: Page, save = false) {
  await r.button('Write on tablet').click()
  const modal = r.page.locator('.tablet-pair')
  await expect(modal.locator('.tablet-qr')).toBeVisible()
  await r.button('Copy pairing link').click()
  await expect(r.button('Link copied')).toBeVisible()
  const url = await r.page.evaluate(() => document.body.dataset.invitation!)
  expect(url).toMatch(/^http:\/\/127\.0\.0\.1:\d+\/#/)
  await pad.goto(url)
  const code = await modal.locator('.tablet-code').innerText()
  await expect(pad.locator('.pair strong')).toHaveText(code)
  await expect(pad.locator('canvas')).toHaveCount(0)
  expect(await pad.evaluate(() => [location.hash, typeof window.rillo])).toEqual(['', 'undefined'])
  await r.button(save ? 'Save and allow' : 'Allow tablet').click()
  await expect(pad.getByRole('toolbar')).toBeVisible()
  await expect(r.button('Show tablet canvas')).toBeVisible()
  await expect(r.page.locator('.book-panel')).toBeHidden()
  return new URL(url).origin
}

async function enableWriting(r: ReaderApp) {
  await r.button('Settings').click()
  const writing = r.page.getByRole('switch', { name: 'Tablet writing' })
  await expect(writing).not.toBeChecked()
  await writing.click()
  await r.page.keyboard.press('Escape')
}

async function enable(r: ReaderApp) {
  await enableWriting(r)
  await r.pdf()
  await r.button('Table of contents').click()
  await r.button('Notes').click()
  await r.button('Add canvas note').click()
  await r.page.locator('.drawing-board').waitFor()
  return (await r.shelf()).books.find((b) => b.title === 'Harbor Almanac')!.id
}

// Hold the tablet offline until the desktop edit is durable. A simulated
// offline event alone lets the reconnect timer race the test on slower PCs.
async function disconnect(pad: Page) {
  const network = await pad.context().newCDPSession(pad)
  async function setOffline(offline: boolean) {
    await network.send('Network.emulateNetworkConditions', {
      offline,
      latency: 0,
      downloadThroughput: -1,
      uploadThroughput: -1,
    })
    await pad.evaluate(
      (event) => window.dispatchEvent(new Event(event)),
      offline ? 'offline' : 'online',
    )
  }
  await setOffline(true)
  await expect(pad.locator('header [role=status]')).toContainText('Reconnecting')
  return async () => {
    await setOffline(false)
    await network.detach()
  }
}

async function draw(pad: Page, x: number) {
  await pad.mouse.move(x, 300)
  await pad.mouse.down()
  await pad.mouse.move(x + 55, 345, { steps: 10 })
  await pad.mouse.up()
}

test('tablet writing is opt-in, saves editable ink and keeps the original page', async ({
  reader: r,
}) => {
  await expect(r.page.evaluate(() => window.rillo.startTablet())).rejects.toThrow(/Settings/)
  const id = await enable(r)
  const pad = await tablet(r)
  const origin = await pair(r, pad)
  expect(await r.marks(id)).toHaveLength(0)
  await viewLock(pad).click()
  await expect(pad.getByRole('button', { name: 'Draw with finger' })).toHaveAttribute(
    'aria-pressed',
    'false',
  )
  await pad.getByRole('button', { name: 'Draw with finger' }).click()
  await pad.getByRole('button', { name: 'Ink color' }).click()
  await pad.getByRole('button', { name: 'Use blue' }).click()
  await r.go(2)
  await draw(pad, 160)
  await expect(pad.getByRole('status')).toContainText('Saved to computer')
  const [first] = await r.marks(id)
  expect(first.page).toBe(1)
  await expect(r.page.evaluate((m) => window.rillo.putMark(m), first)).rejects.toThrow(
    /shared canvas/,
  )
  await expect(r.page.evaluate((m) => window.rillo.removeMark(m), first.id)).rejects.toThrow(
    /shared canvas/,
  )
  await pad.getByRole('button', { name: 'Undo' }).click()
  await expect.poll(() => r.marks(id)).toHaveLength(0)
  await pad.getByRole('button', { name: 'Redo' }).click()
  await expect.poll(() => r.marks(id)).toHaveLength(1)
  await r.button('Show tablet canvas').click()
  await expect(r.page.locator('.tablet-mirror .drawing-board')).toBeVisible()
  await r.button('End session').click()
  await expect(pad.locator('canvas')).toHaveCount(0)
  await expect(pad.locator('body')).toContainText('Session ended')
  await expect(fetch(origin)).rejects.toThrow()
  await r.restart()
  const [mark] = await r.marks(id)
  expect(mark.id).toBe(first.id)
  const items = await r.page.evaluate(
    (m) => window.rillo.getCanvas(m.bookId, m.id, m.canvas!.key),
    mark,
  )
  expect(items).toMatchObject([{ type: 'pen', color: 'blue' }])
  expect((await r.shelf()).settings.tabletWriting).toBe(true)
  expect((await r.shelf()).books.find((b) => b.id === id)?.tabletTools).toEqual({
    pen: 'blue',
    highlighter: 'yellow',
    touch: true,
  })
  await r.open('Harbor Almanac')
  await r.button('Table of contents').click()
  await r.button('Notes').click()
  await r.button('Add canvas note').click()
  const again = await tablet(r)
  await pair(r, again)
  await expect(viewLock(again)).toHaveAttribute('aria-pressed', 'true')
  await expect(again.getByRole('button', { name: 'Draw with finger' })).toHaveAttribute(
    'aria-pressed',
    'true',
  )
  await again.getByRole('button', { name: 'Ink color' }).click()
  await expect(again.getByRole('button', { name: 'Use blue' })).toHaveAttribute(
    'aria-pressed',
    'true',
  )
  await again.getByRole('button', { name: 'Choose canvas note' }).click()
  await again.getByRole('button', { name: 'End session' }).click()
  await expect(r.button('Show tablet canvas')).toBeHidden()
  expect(await r.marks(id)).toHaveLength(1)
})

test('declining leaves the draft alone, approving saves it and closing the book revokes the tablet', async ({
  reader: r,
}) => {
  const id = await enable(r)
  const pad = await tablet(r)
  await r.button('Edit').click()
  await r.label('Note').fill('Private $x^2$')
  await r.button('Canvas').click()
  await r.button('Write on tablet').click()
  await r.button('Copy pairing link').click()
  await expect(r.button('Link copied')).toBeVisible()
  const url = await r.page.evaluate(() => document.body.dataset.invitation!)
  await pad.goto(url)
  await r.button('Decline').click()
  await expect(pad.locator('.pair')).toContainText('Session ended')
  await expect(r.page.locator('.drawing-board')).toBeVisible()
  expect(await r.marks(id)).toHaveLength(0)
  await expect(fetch(url)).rejects.toThrow()
  await pair(r, pad, true)
  await expect(pad.locator('body')).not.toContainText('Private')
  const [saved] = await r.marks(id)
  expect(saved.note).toBe('Private $x^2$')
  await pad.getByRole('button', { name: 'Highlighter' }).click()
  await draw(pad, 270)
  await expect(pad.getByRole('status')).toContainText('Saved to computer')
  await r.button('Back to library').click()
  await expect(pad.locator('.pair')).toContainText('Session ended')
  const [updated] = await r.marks(id)
  expect(updated.note).toEqual(saved.note)
  expect(updated.canvas?.description).toContain('highlighter')
})

async function selectArea(r: ReaderApp, page: number) {
  const sheet = (await r.sheet(page).boundingBox())!
  await r.button('Select area').click()
  await r.page.mouse.move(sheet.x + 0.13 * sheet.width, sheet.y + 0.24 * sheet.height)
  await r.page.mouse.down()
  await r.page.mouse.move(sheet.x + 0.88 * sheet.width, sheet.y + 0.54 * sheet.height, {
    steps: 10,
  })
  await r.page.mouse.up()
}

test('shares only a chosen clipping, accepts quick touch taps once, and stops when disabled', async ({
  reader: r,
}) => {
  const id = await enable(r)
  await r.button('Cancel').click()
  await r.page.keyboard.press('Escape')
  const pad = await tablet(r)
  await selectArea(r, 1)
  const origin = await pair(r, pad, true)
  const contents = async () =>
    r.page.evaluate(async (book) => {
      const [mark] = await window.rillo.getMarks(book)
      const items = await window.rillo.getCanvas(book, mark.id, mark.canvas!.key)
      return { image: !!mark.image, type: mark.type, items: items.map((item) => item.type) }
    }, id)
  expect(await contents()).toEqual({ image: true, type: 'clip', items: ['image'] })
  await draw(pad, 160)
  await draw(pad, 300)
  await expect(pad.getByRole('status')).toContainText('Saved to computer')

  const tap = async (click: boolean) =>
    pad.getByRole('button', { name: 'Undo' }).evaluate((b, click) => {
      const rect = b.getBoundingClientRect()
      const event = {
        clientX: rect.left + 10,
        clientY: rect.top + 10,
        pointerType: 'touch',
        pointerId: 23,
        button: 0,
        isPrimary: true,
        bubbles: true,
      }
      b.dispatchEvent(new PointerEvent('pointerdown', event))
      b.dispatchEvent(new PointerEvent('pointerup', event))
      if (click) b.dispatchEvent(new PointerEvent('click', { ...event, detail: 1 }))
    }, click)
  await tap(true)
  await expect(pad.getByRole('status')).toContainText('Saved to computer')
  expect((await contents()).items).toEqual(['image', 'pen'])
  await tap(false)
  await expect(pad.getByRole('status')).toContainText('Saved to computer')
  expect((await contents()).items).toEqual(['image'])

  await r.go(2)
  await selectArea(r, 2)
  await pad.mouse.move(110, 255)
  await pad.mouse.down()
  await r.button('Add to p. 1').click()
  await expect(pad.getByRole('status')).toContainText('Updating canvas')
  await pad.mouse.move(275, 295, { steps: 10 })
  await pad.mouse.up()
  await expect(r.page.getByText('Added to tablet canvas on page 1')).toBeVisible()
  expect((await contents()).items).toEqual(['image', 'pen', 'image'])
  await pad.getByRole('button', { name: 'Undo' }).click()
  await expect(pad.getByRole('status')).toContainText('Saved to computer')
  expect((await contents()).items).toEqual(['image', 'pen'])
  await pad.getByRole('button', { name: 'Redo' }).click()
  await expect(pad.getByRole('status')).toContainText('Saved to computer')
  expect((await contents()).items).toEqual(['image', 'pen', 'image'])
  const marks = await r.marks(id)
  expect(marks).toHaveLength(1)
  expect(marks[0].page).toBe(1)

  await r.button('Settings').click()
  await r.page.getByRole('switch', { name: 'Tablet writing' }).click()
  await expect(pad.locator('canvas')).toHaveCount(0)
  await expect(fetch(origin)).rejects.toThrow()
  await r.page.keyboard.press('Escape')
  await expect(r.button('Show tablet canvas')).toBeHidden()
})

test('starts a new page without another scan and waits for the pen to lift', async ({
  reader: r,
}) => {
  const id = await enable(r)
  const pad = await tablet(r)
  const origin = await pair(r, pad)
  await viewLock(pad).click()
  await r.go(2)
  await r.button('Show tablet canvas').click()
  await pad.mouse.move(150, 280)
  await pad.mouse.down()
  await pad.mouse.move(200, 320, { steps: 10 })
  await r.button('Choose canvas note').click()
  await r.button('New canvas on p. 2').click()
  await expect(pad.getByRole('status')).toContainText('Updating canvas')
  expect(await r.marks(id)).toHaveLength(0)
  await pad.mouse.move(290, 330, { steps: 10 })
  await pad.mouse.up()
  await expect(pad.locator('header strong')).toContainText('2')
  await expect(viewLock(pad)).toHaveAttribute('aria-pressed', 'false')
  await expect(pad.getByRole('button', { name: 'Undo' })).toBeDisabled()
  expect(await r.marks(id)).toMatchObject([{ page: 1, type: 'note' }])
  await draw(pad, 320)
  await expect(pad.getByRole('status')).toContainText('Saved to computer')
  expect(new URL(pad.url()).origin).toBe(origin)
  const marks = await r.marks(id)
  expect(marks.map((m) => m.page)).toEqual([2, 1])
  for (const mark of marks) {
    const items = await r.page.evaluate(
      (m) => window.rillo.getCanvas(m.bookId, m.id, m.canvas!.key),
      mark,
    )
    expect(items).toMatchObject([{ type: 'pen' }])
    if (mark.page === 1 && 'points' in items[0]) expect(items[0].points).toHaveLength(42)
  }
  await pad.getByRole('button', { name: 'Choose canvas note' }).click()
  await pad.getByRole('button', { name: 'End session' }).click()
  await expect(r.button('Show tablet canvas')).toBeHidden()
})

test('a cancelled palm leaves the pen intact and offline ink catches up once', async ({
  reader: r,
}) => {
  const id = await enable(r)
  const pad = await tablet(r)
  await pair(r, pad)
  const { input, touch } = await tabletInput(pad)
  const pen = (type: 'mousePressed' | 'mouseMoved' | 'mouseReleased', x: number) =>
    input.send('Input.dispatchMouseEvent', {
      type,
      x,
      y: 310,
      button: 'left',
      buttons: type === 'mouseReleased' ? 0 : 1,
      pointerType: 'pen',
    })
  const origin = await position(pad)
  await pen('mousePressed', 125)
  await pen('mouseMoved', 148)
  await touch('touchStart', [700, 600])
  await touch('touchMove', [625, 555])
  await touch('touchCancel')
  await pen('mouseMoved', 305)
  await pen('mouseReleased', 325)
  await expect(pad.getByRole('status')).toContainText('Saved to computer')
  expect(await position(pad)).toEqual(origin)
  await input.detach()
  const [first] = await r.marks(id)
  expect(first.canvas).toBeDefined()

  const reconnect = await disconnect(pad)
  await draw(pad, 420)
  await draw(pad, 580)
  await expect(pad.locator('header [role=status]')).toContainText('2 waiting')
  await expect(pad.getByRole('button', { name: 'Choose canvas note' })).toBeDisabled()
  await expect(pad.getByRole('button', { name: 'Save a picture' })).toBeVisible()
  expect((await r.marks(id))[0].canvas?.key).toBe(first.canvas?.key)
  await reconnect()
  await expect(pad.locator('header [role=status]')).toContainText('Saved to computer')
  const [updated] = await r.marks(id)
  const items = await r.page.evaluate(
    (m) => window.rillo.getCanvas(m.bookId, m.id, m.canvas!.key),
    updated,
  )
  expect(items).toHaveLength(3)
  expect(items[0].type).toBe('pen')
  if ('points' in items[0]) expect(items[0].points.at(-2)! - items[0].points[0]).toBe(200)
  await pad.getByRole('button', { name: 'Choose canvas note' }).click()
  await pad.getByRole('button', { name: 'End session' }).click()
  await expect(r.button('Show tablet canvas')).toBeHidden()
})

test('a note removed during pairing stays removed and no drawing is sent', async ({
  reader: r,
}) => {
  const id = await enable(r)
  await r.button('Edit').click()
  await r.label('Note').fill('A private explanation')
  await r.button('Save').click()
  const [mark] = await r.marks(id)
  await r.button('Read note on page 1').first().click()
  await r.button('Canvas').click()
  const pad = await tablet(r)
  await r.button('Write on tablet').click()
  await r.button('Copy pairing link').click()
  await expect(r.button('Link copied')).toBeVisible()
  const url = await r.page.evaluate(() => document.body.dataset.invitation!)
  await pad.goto(url)
  await expect(r.button('Allow tablet')).toBeVisible()
  await r.page.evaluate((id) => window.rillo.removeMark(id), mark.id)
  await r.button('Allow tablet').click()
  await expect(r.page.locator('.tablet-pair [role=alert]')).toContainText('changed or was removed')
  await expect(pad.locator('canvas')).toHaveCount(0)
  expect(await r.marks(id)).toHaveLength(0)
  await r.button('New code').click()
  await expect(pad.locator('body')).toContainText('Session ended')
  await expect(r.button('Copy pairing link')).toBeVisible()
  await expect(fetch(url)).rejects.toThrow()
  await r.page.keyboard.press('Escape')
  await expect(r.page.locator('.tablet-pair')).toBeHidden()
})

const tool = (page: Page, name: string) => page.getByRole('button', { name, exact: true })
const viewLock = (pad: Page) => tool(pad, 'Lock horizontal scrolling and zoom')
async function gesture(page: Page, x: number, y: number, u: number, v: number) {
  const box = (await page.locator('.drawing-board').boundingBox())!
  await page.mouse.move(box.x + x, box.y + y)
  await page.mouse.down()
  await page.mouse.move(box.x + u, box.y + v, { steps: 8 })
  await page.mouse.up()
}
async function itemsFor(r: ReaderApp, book: string, id?: string) {
  return r.page.evaluate(
    async ({ book, id }) => {
      const mark = (await window.rillo.getMarks(book)).find((m) => (id ? m.id === id : m.canvas))
      if (!mark?.canvas) return []
      try {
        return await window.rillo.getCanvas(book, mark.id, mark.canvas.key)
      } catch (error) {
        // A save can finish between these two IPC calls while an assertion
        // is polling. Retry only a newer revision of that very same note.
        if (!String(error).includes('This canvas changed or was removed')) throw error
        const current = (await window.rillo.getMarks(book)).find((m) => m.id === mark.id)
        if (!current?.canvas || current.canvas.key === mark.canvas.key) throw error
        return window.rillo.getCanvas(book, current.id, current.canvas.key)
      }
    },
    { book, id },
  )
}
const saved = (pad: Page) =>
  expect(pad.locator('header [role=status]')).toHaveText('Saved to computer')

const position = (pad: Page) =>
  pad
    .locator('.drawing-board')
    .evaluate((el) => [
      parseFloat(el.style.backgroundPositionX),
      parseFloat(el.style.backgroundPositionY),
    ])

async function tabletInput(pad: Page) {
  const input = await pad.context().newCDPSession(pad)
  await input.send('Emulation.setTouchEmulationEnabled', { enabled: true, maxTouchPoints: 5 })
  const touch = (
    type: 'touchStart' | 'touchMove' | 'touchEnd' | 'touchCancel',
    ...points: [number, number][]
  ) =>
    input.send('Input.dispatchTouchEvent', {
      type,
      touchPoints: points.map(([x, y], id) => ({ x, y, id })),
    })
  return { input, touch }
}

test('a distant highlight paints only its own strip until the finger crosses earlier ink', async ({
  reader: r,
}) => {
  const id = await enable(r)
  const pad = await tablet(r)
  await pair(r, pad)
  await tool(pad, 'Draw with finger').click()
  await tool(pad, 'Highlighter').click()
  const { input, touch } = await tabletInput(pad)
  const canvas = pad.locator('.drawing-board')
  const b = (await canvas.boundingBox())!
  const point = (x: number, y: number): [number, number] => [b.x + b.width * x, b.y + b.height * y]
  const samples = () =>
    canvas.evaluate((node: HTMLCanvasElement) => {
      const ctx = node.getContext('2d')!
      const alpha = (x: number, y: number) =>
        ctx.getImageData(node.width * x, node.height * y, 1, 1).data[3]
      return [alpha(0.3, 0.2), alpha(0.8, 0.2), alpha(0.3, 0.8), alpha(0.8, 0.5)]
    })
  await touch('touchStart', point(0.05, 0.2))
  await touch('touchMove', point(0.95, 0.2))
  await touch('touchEnd')
  await saved(pad)
  const [single] = await samples()
  expect(single).toBeGreaterThan(90)
  expect(single).toBeLessThan(128)

  // Measure the area blended into the board instead of timing a CI machine.
  const masks = await canvas.evaluateHandle((node: HTMLCanvasElement) => {
    const ctx = node.getContext('2d')!
    const heights: number[] = []
    ctx.drawImage = new Proxy(ctx.drawImage, {
      apply(draw, target, args) {
        if (target.globalAlpha < 1) heights.push(args[8] / node.height)
        return Reflect.apply(draw, target, args)
      },
    })
    return heights
  })
  await touch('touchStart', point(0.05, 0.8))
  await touch('touchMove', point(0.4, 0.8))
  await touch('touchMove', point(0.8, 0.8))
  await expect.poll(samples).toEqual([single, single, single, 0])
  const heights = await masks.jsonValue()
  expect(heights.length).toBeGreaterThan(0)
  expect(Math.max(...heights)).toBeLessThan(0.1)

  await touch('touchMove', point(0.8, 0.1))
  await expect.poll(samples).toEqual([single, single, single, single])
  await touch('touchEnd')
  await input.detach()
  await saved(pad)
  expect(await samples()).toEqual([single, single, single, single])
  await expect.poll(() => itemsFor(r, id)).toHaveLength(2)
})

test('the tablet locks horizontal motion and zoom without moving the canvas on toggle', async ({
  reader: r,
}) => {
  const id = await enable(r)
  const pad = await tablet(r)
  await pair(r, pad)
  const { input, touch } = await tabletInput(pad)
  const lock = viewLock(pad)
  const scale = pad.locator('.pad-zoom')
  await expect(lock).toHaveAttribute('aria-pressed', 'true')
  await expect(scale).toHaveText('100%')
  const [x, y] = await position(pad)
  await touch('touchStart', [300, 320])
  await touch('touchMove', [390, 260])
  await touch('touchEnd')
  await expect.poll(() => position(pad)).toEqual([x, y - 60])

  await touch('touchStart', [300, 300], [500, 300])
  await touch('touchMove', [250, 300], [550, 300])
  await touch('touchEnd')
  await expect(scale).toHaveText('100%')
  expect(await position(pad)).toEqual([x, y - 60])

  const button = (await lock.boundingBox())!
  await touch('touchStart', [button.x + button.width / 2, button.y + button.height / 2])
  await touch('touchEnd')
  await expect(lock).toHaveAttribute('aria-pressed', 'false')
  expect(await position(pad)).toEqual([x, y - 60])
  await expect(scale).toHaveText('100%')
  await touch('touchStart', [300, 320])
  await touch('touchMove', [390, 260])
  await touch('touchEnd')
  await expect.poll(() => position(pad)).toEqual([x + 90, y - 120])
  await touch('touchStart', [300, 300], [500, 300])
  await touch('touchMove', [250, 300], [550, 300])
  await expect(scale).toHaveText('150%')
  const [zoomX, zoomY] = await position(pad)

  // Relock with both fingers down. The next move must not jump back to
  // the view from the start of the pinch.
  await lock.press('Enter')
  await expect(lock).toHaveAttribute('aria-pressed', 'true')
  expect(await position(pad)).toEqual([zoomX, zoomY])
  await touch('touchMove', [200, 300], [600, 300])
  await touch('touchEnd')
  expect(await position(pad)).toEqual([zoomX, zoomY])
  await expect(scale).toHaveText('150%')
  await tool(pad, 'Draw with finger').click()
  // Both the distance between the fingers and their midpoint change.
  await touch('touchStart', [300, 300], [500, 300])
  await touch('touchMove', [225, 380], [675, 380])
  await touch('touchEnd')
  await expect.poll(() => position(pad)).toEqual([zoomX, zoomY + 80])
  await expect(scale).toHaveText('150%')
  await expect(tool(pad, 'Undo drawing')).toBeDisabled()
  expect(await r.marks(id)).toHaveLength(0)

  await touch('touchStart', [300, 320])
  await touch('touchMove', [420, 320])
  await touch('touchEnd')
  await saved(pad)
  expect(await itemsFor(r, id)).toMatchObject([{ type: 'pen' }])
  expect(await position(pad)).toEqual([zoomX, zoomY + 80])

  // With finger drawing on, Text still waits for a tap before editing.
  // A two-finger scroll must follow the resized canvas, not the old view.
  await tool(pad, 'Text box').click()
  await touch('touchStart', [300, 300], [500, 300])
  await pad.locator('.drawing-board').evaluate((node) => {
    node.style.width = 'calc(100% - 80px)'
  })
  await expect.poll(() => position(pad)).toEqual([zoomX - 40, zoomY + 80])
  await touch('touchMove', [280, 350], [600, 350])
  await touch('touchEnd')
  await expect.poll(() => position(pad)).toEqual([zoomX - 40, zoomY + 130])
  await expect(scale).toHaveText('150%')
  await expect(pad.locator('.canvas-text')).toHaveCount(0)
  await touch('touchStart', [300, 320])
  await touch('touchEnd')
  await expect(pad.locator('.canvas-text')).toBeFocused()
  await input.detach()
})

test('the tablet lock leaves desktop pan and zoom independent on a shared canvas', async ({
  reader: r,
}) => {
  const id = await enable(r)
  const pad = await tablet(r)
  await pair(r, pad)
  await r.button('Show tablet canvas').click()
  await expect(r.page.locator('.tablet-mirror .drawing-board')).toBeVisible()
  await expect(viewLock(r.page)).toHaveCount(0)
  const scroll = (page: Page) =>
    page.locator('.drawing-board').dispatchEvent('wheel', { deltaX: 45, deltaY: 10 })
  const [x, y] = await position(pad)
  await scroll(pad)
  await expect.poll(() => position(pad)).toEqual([x, y - 10])
  await r.button('Zoom canvas in').click()
  await expect(r.button('Actual size')).toHaveText('120%')
  const [left, top] = await position(r.page)
  await scroll(r.page)
  await expect.poll(() => position(r.page)).toEqual([left - 45, top - 10])

  await viewLock(pad).click()
  await scroll(pad)
  await expect.poll(() => position(pad)).toEqual([x - 45, y - 20])
  await viewLock(pad).click()
  const board = pad.locator('.drawing-board')
  await board.dispatchEvent('wheel', { ctrlKey: true, deltaY: -35 })
  await board.press('=')
  await board.press('0')
  await scroll(pad)
  await expect.poll(() => position(pad)).toEqual([x - 45, y - 30])
  await expect(pad.locator('.pad-zoom')).toHaveText('100%')
  expect(await position(r.page)).toEqual([left - 45, top - 10])
  await expect(r.button('Actual size')).toHaveText('120%')
  expect(await r.marks(id)).toHaveLength(0)

  // Keep the locked view for an image already on screen. Fit the drawing
  // if the same image arrives outside the viewport.
  await viewLock(pad).click()
  await tool(pad, 'Zoom canvas in').click()
  await viewLock(pad).click()
  const at = await position(pad)
  await r.label('Choose canvas image').setInputFiles('resources/icon/Rillo.png')
  await saved(pad)
  expect(await position(pad)).toEqual(at)
  await expect(pad.locator('.pad-zoom')).toHaveText('120%')
  await r.button('Undo drawing').click()
  await expect(tool(pad, 'Redo drawing')).toBeEnabled()
  await board.dispatchEvent('wheel', { deltaY: 1000 })
  await expect.poll(() => position(pad)).toEqual([at[0], at[1] - 1000])
  await r.button('Redo drawing').click()
  await saved(pad)
  await expect(pad.locator('.pad-zoom')).toHaveText('100%')
})

async function shareDiagram(r: ReaderApp) {
  const id = await enable(r)
  const pad = await tablet(r)
  await pair(r, pad)
  await r.button('Show tablet canvas').click()
  const png = await pad.evaluate(() => {
    const c = document.createElement('canvas')
    c.width = 240
    c.height = 160
    c.getContext('2d')!.fillRect(0, 0, c.width, c.height)
    return c.toDataURL().split(',')[1]
  })
  await pad.getByLabel('Choose canvas image').setInputFiles({
    name: 'diagram.png',
    mimeType: 'image/png',
    buffer: Buffer.from(png, 'base64'),
  })
  await expect
    .poll(() => itemsFor(r, id))
    .toMatchObject([{ type: 'image', width: 240, height: 160 }])
  await saved(pad)
  return { id, pad }
}

test('a tablet resize that finishes after a desktop crop preserves the visible image ratio', async ({
  reader: r,
}) => {
  const { id, pad } = await shareDiagram(r)
  await r.button('Select and move').click()
  const mirror = r.page.locator('.drawing-board')
  const box = (await mirror.boundingBox())!
  const u = box.width / 2,
    v = box.height / 2 + 8
  await mirror.click({ position: { x: u, y: v } })
  const b = (await pad.locator('.drawing-board').boundingBox())!
  const x = b.x + b.width / 2,
    y = b.y + b.height / 2
  await pad.mouse.move(x + 126, y + 86)
  await expect(pad.locator('.drawing-board')).toHaveCSS('cursor', 'nwse-resize')
  await pad.mouse.down()
  await pad.mouse.move(x + 186, y + 126, { steps: 5 })
  await gesture(r.page, u - 126, v, u - 66, v)
  await expect
    .poll(() => itemsFor(r, id))
    .toMatchObject([{ x: 420, width: 180, height: 160, crop: { left: 0.25 } }])
  await pad.mouse.up()
  await saved(pad)
  await expect
    .poll(() => itemsFor(r, id))
    .toMatchObject([{ x: 435, y: 190, width: 225, height: 200, crop: { left: 0.25 } }])
  await r.button('Undo drawing').click()
  await expect
    .poll(() => itemsFor(r, id))
    .toMatchObject([{ x: 420, width: 180, height: 160, crop: { left: 0.25 } }])
  await tool(pad, 'Redo drawing').click()
  await expect
    .poll(() => itemsFor(r, id))
    .toMatchObject([{ x: 435, y: 190, width: 225, height: 200, crop: { left: 0.25 } }])
  await r.button('End session').click()
  await expect(pad.locator('canvas')).toHaveCount(0)
})

test('a finger can crop a selected image and both screens render the same undoable edges', async ({
  reader: r,
}) => {
  const { id, pad } = await shareDiagram(r)
  const alpha = (page: Page, dx: number, dy: number) =>
    page.locator('.drawing-board').evaluate(
      (c: HTMLCanvasElement, [dx, dy]) => {
        const k = c.width / c.clientWidth
        return c.getContext('2d')!.getImageData(c.width / 2 + dx * k, c.height / 2 + dy * k, 1, 1)
          .data[3]
      },
      [dx, dy],
    )
  await expect.poll(() => alpha(r.page, 0, 55)).toBe(255)
  const b = (await pad.locator('.drawing-board').boundingBox())!
  const x = b.x + b.width / 2,
    y = b.y + b.height / 2
  const { input, touch } = await tabletInput(pad)
  await touch('touchStart', [x, y + 86])
  await touch('touchMove', [x, y + 6])
  await touch('touchEnd')
  await input.detach()
  await expect.poll(() => alpha(r.page, 0, 55)).toBe(0)
  await expect.poll(() => itemsFor(r, id)).toMatchObject([{ height: 80, crop: { bottom: 0.5 } }])
  await r.button('Undo drawing').click()
  await expect.poll(() => alpha(pad, 0, 55)).toBe(255)
  await tool(pad, 'Redo drawing').click()
  await expect.poll(() => alpha(r.page, 0, 55)).toBe(0)
  await r.button('Select and move').click()
  const mirror = r.page.locator('.drawing-board')
  const box = (await mirror.boundingBox())!
  const u = box.width / 2,
    v = box.height / 2 - 32
  await mirror.click({ position: { x: u, y: v } })
  await gesture(r.page, u + 126, v, u + 66, v)
  await expect.poll(() => alpha(pad, 95, -40)).toBe(0)
  await expect
    .poll(() => itemsFor(r, id))
    .toMatchObject([
      { width: 180, height: 80, crop: { left: 0, top: 0, right: 0.75, bottom: 0.5 } },
    ])
  await r.button('End session').click()
  await expect(pad.locator('canvas')).toHaveCount(0)
})

test('one finger pans at the current zoom without editing the shared note', async ({
  reader: r,
}) => {
  const id = await enable(r)
  const pad = await tablet(r)
  await pair(r, pad)
  const { input, touch } = await tabletInput(pad)
  const scale = tool(pad, 'Actual size')
  await viewLock(pad).click()
  await tool(pad, 'Zoom canvas in').click()
  await expect(scale).toHaveText('120%')
  const [x, y] = await position(pad)
  await touch('touchStart', [300, 320])
  await touch('touchMove', [390, 260])
  await expect.poll(() => position(pad)).toEqual([x + 90, y - 60])
  await touch('touchEnd')
  await expect(scale).toHaveText('120%')
  await expect(tool(pad, 'Undo drawing')).toBeDisabled()
  expect(await r.marks(id)).toHaveLength(0)

  await tool(pad, 'Draw with finger').click()
  await touch('touchStart', [320, 320])
  await touch('touchMove', [400, 320])
  await touch('touchEnd')
  await saved(pad)
  const [mark] = await r.marks(id)
  const strokes = await itemsFor(r, id)
  expect(strokes).toMatchObject([{ type: 'pen' }])
  expect(await position(pad)).toEqual([x + 90, y - 60])

  await tool(pad, 'Draw with finger').click()
  await tool(pad, 'Eraser').click()
  await touch('touchStart', [360, 320])
  await touch('touchMove', [270, 380])
  await touch('touchEnd')
  await expect.poll(() => position(pad)).toEqual([x, y])
  await expect(scale).toHaveText('120%')
  expect((await r.marks(id))[0].canvas?.key).toBe(mark.canvas?.key)
  expect(await itemsFor(r, id)).toEqual(strokes)
  await tool(pad, 'Undo drawing').click()
  await expect.poll(() => r.marks(id)).toHaveLength(0)
  await tool(pad, 'Choose canvas note').click()
  await tool(pad, 'End session').click()
  await expect(r.button('Show tablet canvas')).toBeHidden()
  await input.detach()
})

test('a finger can keep moving after a pinch without placing text', async ({ reader: r }) => {
  const id = await enable(r)
  const pad = await tablet(r)
  await pair(r, pad)
  await viewLock(pad).click()
  await tool(pad, 'Text box').click()
  const [x, y] = await position(pad)
  await pad.locator('.drawing-board').evaluate((node: HTMLCanvasElement) => {
    const box = node.getBoundingClientRect()
    // Deliver both transitions before the browser paints the next frame.
    node.setPointerCapture = () => {}
    const finger = (type: string, id: number, x: number, y: number) =>
      node.dispatchEvent(
        new PointerEvent(type, {
          pointerType: 'touch',
          pointerId: id,
          isPrimary: id === 1,
          bubbles: true,
          clientX: box.left + x,
          clientY: box.top + y,
        }),
      )
    // A previous contact interrupted by switching apps must not join the pinch.
    finger('pointerdown', 3, 560, 400)
    window.dispatchEvent(new Event('blur'))
    finger('pointerdown', 1, 240, 280)
    finger('pointermove', 1, 280, 310)
    finger('pointerdown', 2, 480, 310)
    finger('pointermove', 2, 580, 310)
    finger('pointerup', 2, 580, 310)
    finger('pointermove', 1, 310, 290)
    finger('pointerup', 1, 325, 290)
    Reflect.deleteProperty(node, 'setPointerCapture')
  })
  await expect(tool(pad, 'Actual size')).toHaveText('150%')
  // The page point under the first finger remains under it throughout.
  await expect.poll(() => position(pad)).toEqual([325 + (x - 240) * 1.5, 290 + (y - 280) * 1.5])
  await expect(pad.locator('.canvas-text')).toHaveCount(0)
  expect(await r.marks(id)).toHaveLength(0)
  const { input, touch } = await tabletInput(pad)
  await touch('touchStart', [340, 310])
  await touch('touchEnd')
  await expect(pad.locator('.canvas-text')).toBeFocused()
  await input.detach()
})

test('rapid pen strokes appear and save separately while the first receipt is delayed', async ({
  reader: r,
}) => {
  const id = await enable(r)
  const pad = await tablet(r)
  const receipt = Promise.withResolvers<void>()
  let holdReplies = false
  await pad.routeWebSocket('**/ink', (ws) => {
    const host = ws.connectToServer()
    host.onMessage(async (message) => {
      if (holdReplies) await receipt.promise
      ws.send(message)
    })
  })
  await pair(r, pad)
  holdReplies = true
  await draw(pad, 120)
  await expect.poll(() => itemsFor(r, id)).toHaveLength(1)

  const canvas = pad.locator('.drawing-board')
  // More than one batch of edits, with no render between contacts.
  const xs = Array.from({ length: 24 }, (_, i) => 200 + i * 20)
  await canvas.evaluate((node: HTMLCanvasElement, xs) => {
    // Synthetic pen events have no system pointer to capture.
    node.setPointerCapture = () => {}
    for (const clientX of xs) {
      const pen = { pointerType: 'pen', pointerId: 23, isPrimary: true, bubbles: true, clientX }
      node.dispatchEvent(new PointerEvent('pointerdown', { ...pen, buttons: 1, clientY: 350 }))
      node.dispatchEvent(new PointerEvent('pointerup', { ...pen, clientY: 365 }))
    }
    Reflect.deleteProperty(node, 'setPointerCapture')
  }, xs)
  await expect(pad.locator('header [role=status]')).toHaveText('Saving…')
  const visible = await canvas.evaluate((node: HTMLCanvasElement, xs) => {
    const ctx = node.getContext('2d')!
    const rect = node.getBoundingClientRect()
    const scale = node.width / rect.width
    return xs.filter(
      (x) => ctx.getImageData((x - rect.x) * scale, (355 - rect.y) * scale, 1, 1).data[3],
    )
  }, xs)
  // A desktop edit lands between the first receipt and the queued batches.
  // It must survive the next desktop patch after those batches are saved.
  await r.button('Show tablet canvas').click()
  await addLabel(r.page, 'Slope')
  await expect.poll(() => itemsFor(r, id)).toHaveLength(2)
  receipt.resolve()
  await saved(pad)
  expect(visible).toEqual(xs)
  const strokes = await itemsFor(r, id)
  expect(strokes).toHaveLength(2 + xs.length)
  await r.button('Undo drawing').click()
  await expect(tool(pad, 'Redo drawing')).toBeEnabled()
  await expect(pad.locator('header em')).toHaveText('Slope')
  expect(await itemsFor(r, id)).toEqual(strokes.slice(0, -1))
  await tool(pad, 'Redo drawing').click()
  await saved(pad)
  expect(await itemsFor(r, id)).toEqual(strokes)
})

test('the tablet claims Pencil touches on the drawing surface and tools only', async ({
  reader: r,
}) => {
  await enable(r)
  const pad = await tablet(r)
  await pair(r, pad)
  const prevented = (selector: string, type: string, touchType: string) =>
    pad.locator(selector).evaluate(
      (target, { type, touchType }) => {
        // WebKit exposes a stylus on the Touch events accompanying the pen pointer.
        const event = new Event(type, { bubbles: true, cancelable: true })
        Object.defineProperty(event, 'changedTouches', { value: [{ touchType }] })
        target.dispatchEvent(event)
        return event.defaultPrevented
      },
      { type, touchType },
    )
  const pen = 'button[aria-label="Pen"] svg'
  expect(await prevented('.drawing-board', 'touchstart', 'stylus')).toBe(true)
  expect(await prevented('.drawing-board', 'touchmove', 'stylus')).toBe(true)
  expect(await prevented('.drawing-board', 'touchstart', 'direct')).toBe(false)
  expect(await prevented(pen, 'touchstart', 'stylus')).toBe(true)
  expect(await prevented(pen, 'touchend', 'stylus')).toBe(true)
  expect(await prevented(pen, 'touchstart', 'direct')).toBe(false)
  await tool(pad, 'Text box').click()
  await pad.locator('.drawing-board').click({ position: { x: 360, y: 210 } })
  expect(await prevented('.canvas-text', 'touchstart', 'stylus')).toBe(false)
  expect(await prevented('.canvas-text', 'touchmove', 'stylus')).toBe(false)
})

async function addLabel(page: Page, caption: string) {
  await tool(page, 'Text box').click()
  await page.locator('.drawing-board').click({ position: { x: 330, y: 205 } })
  const box = page.getByLabel('Canvas text', { exact: true })
  await box.fill(caption)
  await box.press('Enter')
}

test('the same note accepts overlapping edits on both screens, including a change made during offline ink', async ({
  reader: r,
}) => {
  const id = await enable(r)
  const pad = await tablet(r)
  await pair(r, pad)
  await r.button('Show tablet canvas').click()
  await expect(r.page.locator('.tablet-mirror .drawing-board')).toBeVisible()
  await r.button('Arrow').click()
  await pad.mouse.move(370, 315)
  await pad.mouse.down()
  await pad.mouse.move(410, 340, { steps: 3 })
  await gesture(r.page, 220, 150, 280, 210)
  await expect.poll(() => itemsFor(r, id)).toMatchObject([{ type: 'arrow' }])
  await pad.mouse.move(450, 315, { steps: 4 })
  await pad.mouse.up()
  await saved(pad)
  await expect.poll(() => itemsFor(r, id)).toMatchObject([{ type: 'arrow' }, { type: 'pen' }])
  await r.button('Undo drawing').click()
  await expect(tool(pad, 'Redo drawing')).toBeEnabled()
  await expect.poll(() => itemsFor(r, id)).toMatchObject([{ type: 'arrow' }])
  await tool(pad, 'Redo drawing').click()
  await saved(pad)
  const [mark] = await r.marks(id)
  await r.button('Back to book').click()
  await r.go(2)
  await r.button('Show tablet canvas').click()
  await expect(r.button('Choose canvas note')).toContainText('p. 1')
  await addLabel(r.page, 'x = 2')
  await expect.poll(() => itemsFor(r, id)).toHaveLength(3)
  const reconnect = await disconnect(pad)
  await draw(pad, 470)
  await r.button('Line').click()
  await gesture(r.page, 180, 180, 240, 180)
  await expect.poll(() => itemsFor(r, id)).toHaveLength(4)
  await reconnect()
  await saved(pad)
  expect((await itemsFor(r, id)).map((i) => i.type)).toEqual([
    'arrow',
    'pen',
    'text',
    'line',
    'pen',
  ])
  await tool(pad, 'Undo drawing').click()
  await saved(pad)
  expect((await itemsFor(r, id)).map((i) => i.type)).toEqual(['arrow', 'pen', 'text', 'line'])
  expect(await r.marks(id)).toMatchObject([{ id: mark.id, page: 1 }])
  // The host can undo a line originally drawn while the tablet was
  // offline. Both devices must still agree about what that Undo means.
  await r.button('Undo drawing').click()
  await expect.poll(() => itemsFor(r, id)).toHaveLength(3)
  await expect(tool(pad, 'Redo drawing')).toBeEnabled()
  await tool(pad, 'Redo drawing').click()
  await saved(pad)
  await expect.poll(() => itemsFor(r, id)).toHaveLength(4)
  await r.button('End session').click()
  await expect(pad.locator('canvas')).toHaveCount(0)
})

test('shares stroke thickness and undo while keeping separate desktop and tablet tool sizes', async ({
  reader: r,
}) => {
  const id = await enable(r)
  const pad = await tablet(r)
  await r.button('Stroke thickness').click()
  await r.button('2 px').click()
  await pair(r, pad)
  await r.button('Show tablet canvas').click()
  const width = tool(pad, 'Stroke thickness')
  const pen = tool(pad, 'Pen')
  await width.click()
  await expect(tool(pad, '3.2 px')).toHaveAttribute('aria-pressed', 'true')
  await tool(pad, '8 px').click()
  await expect
    .poll(async () => (await r.shelf()).books.find((b) => b.id === id)?.tabletTools?.widths?.pen)
    .toEqual(8)
  expect(await r.marks(id)).toHaveLength(0)
  await gesture(pad, 160, 240, 310, 240)
  await saved(pad)
  await r.button('Pen').click()
  await gesture(r.page, 180, 370, 310, 370)
  await expect
    .poll(() => itemsFor(r, id))
    .toMatchObject([
      { type: 'pen', size: 8 },
      { type: 'pen', size: 2 },
    ])
  await tool(pad, 'Select and move').click()
  await pad.locator('.drawing-board').click({ position: { x: 215, y: 240 } })
  await width.click()
  await expect(tool(pad, '8 px')).toHaveAttribute('aria-pressed', 'true')
  await tool(pad, '1 px').click()
  await saved(pad)
  await expect.poll(() => itemsFor(r, id)).toMatchObject([{ size: 1 }, { size: 2 }])
  await r.button('Undo drawing').click()
  await expect(tool(pad, 'Redo drawing')).toBeEnabled()
  expect(await itemsFor(r, id)).toMatchObject([{ size: 8 }, { size: 2 }])
  await tool(pad, 'Redo drawing').click()
  await saved(pad)
  await tool(pad, 'Highlighter').click()
  await width.click()
  await tool(pad, '52 px').click()
  await gesture(pad, 160, 390, 310, 390)
  await saved(pad)
  await pen.click()
  await gesture(pad, 160, 475, 310, 475)
  await saved(pad)
  expect(await itemsFor(r, id)).toMatchObject([
    { size: 1 },
    { size: 2 },
    { type: 'highlighter', size: 52 },
    { type: 'pen', size: 8 },
  ])
  await tool(pad, 'Eraser').click()
  await tool(pad, 'Eraser size').click()
  await tool(pad, '22 px').click()
  await r.button('End session').click()
  await expect(pad.locator('canvas')).toHaveCount(0)
  await r.restart()
  const book = (await r.shelf()).books.find((b) => b.id === id)!
  expect(book.tabletTools?.widths).toMatchObject({ pen: 8, highlighter: 52, eraser: 22 })
  expect(book.canvasWidths).toMatchObject({ pen: 2, highlighter: 24, eraser: 12 })
  await r.open('Harbor Almanac')
  await r.button('Table of contents').click()
  await r.button('Notes').click()
  await r.button('Add canvas note').click()
  const again = await tablet(r)
  await pair(r, again)
  await tool(again, 'Stroke thickness').click()
  await expect(tool(again, '8 px')).toHaveAttribute('aria-pressed', 'true')
  await tool(again, '8 px').click()
  await tool(again, 'Highlighter').click()
  await tool(again, 'Stroke thickness').click()
  await expect(tool(again, '52 px')).toHaveAttribute('aria-pressed', 'true')
  await tool(again, '52 px').click()
  await tool(again, 'Choose canvas note').click()
  await tool(again, 'End session').click()
  await expect(r.button('Show tablet canvas')).toBeHidden()
})

test('reconnect merges offline thickness with a desktop color change on the same line', async ({
  reader: r,
}) => {
  const id = await enable(r)
  const pad = await tablet(r)
  await pair(r, pad)
  await r.button('Show tablet canvas').click()
  // Start with both boards open and centered on the same blank canvas.
  await expect(r.page.locator('.tablet-mirror .drawing-board')).toBeVisible()
  const box = (await pad.locator('.drawing-board').boundingBox())!
  const x = box.width / 2,
    y = box.height / 2
  await tool(pad, 'Line').click()
  await gesture(pad, x - 80, y, x + 80, y)
  await saved(pad)
  const [original] = await r.marks(id)
  const reconnect = await disconnect(pad)
  for (const page of [pad, r.page]) {
    await tool(page, 'Select and move').click()
    await page.locator('.drawing-board').click()
    await expect(tool(page, 'Stroke thickness')).toBeEnabled()
  }
  // Picking the current color must not queue a stale replacement of the line.
  await tool(pad, 'Ink color').click()
  await tool(pad, 'Use ink').click()
  await tool(pad, 'Stroke thickness').click()
  await tool(pad, '1 px').click()
  await tool(pad, 'Arrow').click()
  await tool(pad, 'Stroke thickness').click()
  await tool(pad, '5 px').click()
  await r.button('Ink color').click()
  await r.button('Use blue').click()
  const line = { type: 'line', color: 'blue', size: 3 }
  await expect.poll(() => itemsFor(r, id)).toMatchObject([line])
  await reconnect()
  await saved(pad)
  await expect.poll(() => itemsFor(r, id)).toMatchObject([{ ...line, size: 1 }])
  await expect
    .poll(async () => (await r.shelf()).books.find((b) => b.id === id)?.tabletTools?.widths?.arrow)
    .toBe(5)
  await r.button('Undo drawing').click()
  await expect.poll(() => itemsFor(r, id)).toMatchObject([line])
  expect(await r.marks(id)).toMatchObject([{ id: original.id }])
  await r.button('End session').click()
  await expect(pad.locator('canvas')).toHaveCount(0)
})

test('the tablet can select, move, recolor, label, plot and insert a picture into the desktop canvas', async ({
  reader: r,
}) => {
  const id = await enable(r)
  const pad = await tablet(r)
  await pair(r, pad)
  await r.button('Show tablet canvas').click()
  await viewLock(pad).click()
  for (const name of [
    'Select and move',
    'Pen',
    'Highlighter',
    'Eraser',
    'Line',
    'Arrow',
    'Text box',
    'Insert image',
    'Plot function',
    'Ink color',
    'Zoom canvas out',
    'Actual size',
    'Zoom canvas in',
    'Fit drawing',
  ]) {
    await expect(tool(pad, name)).toBeVisible()
    await expect(r.button(name)).toBeVisible()
  }
  await tool(pad, 'Line').click()
  await gesture(pad, 220, 190, 340, 190)
  await tool(pad, 'Arrow').click()
  await gesture(pad, 220, 240, 340, 240)
  await saved(pad)
  const [, before] = await itemsFor(r, id)
  await tool(pad, 'Select and move').click()
  await gesture(pad, 280, 240, 300, 270)
  await tool(pad, 'Ink color').click()
  await tool(pad, 'Use green').click()
  await gesture(pad, 360, 270, 391, 289)
  await saved(pad)
  const [, after] = await itemsFor(r, id)
  expect(after).toMatchObject({ type: 'arrow', color: 'green' })
  if ('points' in before && 'points' in after)
    expect(after.points.map((value, i) => value - before.points[i])).toEqual([20, 30, 51, 49])
  await addLabel(pad, 'Area Δx')
  await tool(pad, 'Edit text').click()
  await pad.getByLabel('Canvas text', { exact: true }).fill('Area ≈ ⅓')
  await tool(pad, 'Finish text').click()
  await saved(pad)
  await tool(pad, 'Plot function').click()
  await pad.getByLabel('Function of x').fill('x^2')
  await tool(pad, 'Plot').click()
  await saved(pad)
  await tool(pad, 'Edit plot').click()
  await pad.getByLabel('Function of x').fill('cos(x)')
  await tool(pad, 'Update').click()
  await saved(pad)
  const data = await pad.evaluate(() => {
    const c = document.createElement('canvas')
    c.width = 240
    c.height = 120
    c.getContext('2d')!.fillRect(5, 5, 50, 45)
    return c.toDataURL().split(',')[1]
  })
  await pad.getByLabel('Choose canvas image').setInputFiles({
    name: 'illustration.png',
    mimeType: 'image/png',
    buffer: Buffer.from(data, 'base64'),
  })
  await expect
    .poll(() => itemsFor(r, id))
    .toMatchObject([
      { type: 'line' },
      { type: 'arrow' },
      { type: 'text', text: 'Area ≈ ⅓' },
      { type: 'plot', expression: 'cos(x)' },
      { type: 'image' },
    ])
  await tool(pad, 'Delete selection').click()
  await saved(pad)
  await expect.poll(() => itemsFor(r, id)).toHaveLength(4)
  await r.button('Undo drawing').click()
  await expect.poll(() => itemsFor(r, id)).toHaveLength(5)
  await r.button('End session').click()
  await expect(pad.locator('canvas')).toHaveCount(0)
})

test('chooses existing canvases from either device without pairing again, making a copy or sharing private text', async ({
  reader: r,
}) => {
  const id = await enable(r)
  const pad = await tablet(r)
  await r.button('Edit').click()
  await r.label('Note').fill('Private proof on desktop')
  await r.button('Canvas').click()
  const origin = await pair(r, pad, true)
  const picker = tool(pad, 'Choose canvas note')
  await addLabel(pad, 'First sketch')
  await saved(pad)
  const [first] = await r.marks(id)
  await r.go(2)
  await picker.click()
  await expect(pad.locator('.pad-picker')).not.toContainText('Private proof')
  await expect(pad.locator('.canvas-choices img')).toHaveCount(1)
  await r.go(3)
  await tool(pad, 'New canvas on p. 2').click()
  await expect(picker).toContainText('2')
  await r.go(2)
  await addLabel(pad, 'Second sketch')
  await saved(pad)
  const [second] = await r.marks(id)
  expect(second.id).not.toBe(first.id)
  expect(second.page).toBe(2)
  await r.button('Show tablet canvas').click()
  await r.button('Choose canvas note').click()
  await r.page
    .locator('.desktop-picker .canvas-choices button')
    .filter({ hasText: 'First sketch' })
    .click()
  await expect(picker).toContainText('1')
  await expect(r.button('Choose canvas note')).toContainText('1')
  await draw(pad, 215)
  await saved(pad)
  expect(await itemsFor(r, id, first.id)).toMatchObject([
    { type: 'text', text: 'First sketch' },
    { type: 'pen' },
  ])
  await r.button('Text box').click()
  await r.page.locator('.drawing-board').click({ position: { x: 210, y: 280 } })
  await r.label('Canvas text').fill('Last label on first')
  await picker.click()
  await pad.locator('.canvas-choices button').filter({ hasText: 'Second sketch' }).click()
  await expect(pad.locator('header')).toContainText('Updating canvas')
  await expect(r.label('Canvas text')).toBeVisible()
  await r.label('Canvas text').press('Enter')
  await expect(picker).toContainText('2')
  await expect(r.button('Choose canvas note')).toContainText('2')
  await r.button('Pen').click()
  await gesture(r.page, 310, 210, 380, 250)
  await expect
    .poll(() => itemsFor(r, id, second.id))
    .toMatchObject([{ type: 'text', text: 'Second sketch' }, { type: 'pen' }])
  expect(await itemsFor(r, id, first.id)).toMatchObject([
    { type: 'text' },
    { type: 'pen' },
    { type: 'text', text: 'Last label on first' },
  ])
  await r.button('Back to book').click()
  await r.button('Switch tablet canvas').click()
  await r.page
    .locator('.desktop-picker .canvas-choices button')
    .filter({ hasText: 'First sketch' })
    .click()
  await expect(picker).toContainText('1')
  await expect(r.page.locator('.tablet-mirror')).toBeHidden()
  await expect(r.sheet(2)).toBeVisible()
  await r.button('Switch tablet canvas').click()
  await r.page
    .locator('.desktop-picker .canvas-choices button')
    .filter({ hasText: 'Second sketch' })
    .click()
  await expect(picker).toContainText('2')
  await r.button('Table of contents').click()
  await r.button('Notes').click()
  await r.button('Read note on page 1').first().click()
  await expect(picker).toContainText('1')
  await expect(r.page.locator('.tablet-mirror .drawing-board')).toBeVisible()
  await r.button('Back to book').click()
  await r.button('Add canvas note').click()
  await expect(picker).toContainText('2')
  await draw(pad, 200)
  await saved(pad)
  await picker.click()
  await expect(pad.locator('.canvas-choices button')).toHaveCount(3)
  await expect(pad.locator('[aria-current=true]')).toHaveCount(1)
  await pad.locator('.canvas-choices button').filter({ hasText: 'Second sketch' }).click()
  await expect(tool(pad, 'Undo drawing')).toBeDisabled()
  await draw(pad, 520)
  await saved(pad)
  expect(await itemsFor(r, id, second.id)).toHaveLength(3)
  const marks = await r.marks(id)
  expect(marks).toHaveLength(3)
  expect(marks.find((m) => m.id === first.id)?.note).toBe('Private proof on desktop')
  expect(new URL(pad.url()).origin).toBe(origin)
  expect(await pad.evaluate(() => performance.getEntriesByType('navigation').length)).toBe(1)
  await r.button('End session').click()
  await expect(pad.locator('canvas')).toHaveCount(0)
})

test('editing private note text while the tablet draws preserves the newer ink', async ({
  reader: r,
}) => {
  const id = await enable(r)
  const pad = await tablet(r)
  await r.button('Edit').click()
  await r.label('Note').fill('My private proof')
  await r.button('Canvas').click()
  await pair(r, pad, true)
  await draw(pad, 160)
  await saved(pad)
  const [original] = await r.marks(id)
  await r.button('Show tablet canvas').click()
  await r.button('Read note text').click()
  await expect(r.page.locator('.note-reading')).toContainText('My private proof')
  await r.button('Edit').click()
  await r.label('Note').fill('My revised private proof')
  await draw(pad, 260)
  await saved(pad)
  await r.button('Canvas').click()
  await expect(r.page.locator('.tablet-mirror .drawing-board')).toBeVisible()
  await expect(pad.locator('header')).toContainText('Saved to computer')
  expect(await r.marks(id)).toMatchObject([{ id: original.id, note: 'My revised private proof' }])
  expect(await itemsFor(r, id)).toHaveLength(2)
  await expect(tool(pad, 'Undo drawing')).toBeEnabled()
  await tool(pad, 'Undo drawing').click()
  await saved(pad)
  expect(await itemsFor(r, id)).toHaveLength(1)
  await r.button('Redo drawing').click()
  await expect.poll(() => itemsFor(r, id)).toHaveLength(2)
  await draw(pad, 365)
  await saved(pad)
  expect(await itemsFor(r, id)).toHaveLength(3)
  await tool(pad, 'Choose canvas note').click()
  await expect(pad.locator('.canvas-choices button')).toHaveCount(1)
  await expect(pad.locator('body')).not.toContainText('private')
  await tool(pad, 'End session').click()
  await expect(r.button('Show tablet canvas')).toBeHidden()
})

test('Codex color edits preserve the active clipping', async ({ reader: r }) => {
  const id = await enable(r)
  await r.button('Cancel').click()
  await r.page.keyboard.press('Escape')
  const pad = await tablet(r)
  await selectArea(r, 1)
  await r.button('Add note').click()
  await r.label('Note').fill('About the passage')
  await r.button('Save').click()
  await expect.poll(() => r.marks(id)).toHaveLength(1)
  const [before] = await r.marks(id)
  await r.button('Table of contents').click()
  await r.button('Notes').click()
  await r.button('Read note on page 1').first().click()
  await pair(r, pad)
  await r.button('Ask Codex').click()
  await r.button('Full access').click()
  await r.button('Add a reference').click()
  await r.page.locator('.add-context > button').filter({ hasText: 'Notes & bookmarks' }).click()
  await r.page.locator('.attach-marks button').first().click()
  await r.ask('Recolor my note')
  expect(await r.marks(id)).toEqual([{ ...before, color: 'purple' }])
  await draw(pad, 180)
  await saved(pad)
  expect(await itemsFor(r, id, before.id)).toMatchObject([{ type: 'image' }, { type: 'pen' }])
  await tool(pad, 'Undo drawing').click()
  await expect.poll(() => r.marks(id)).toEqual([{ ...before, color: 'purple' }])
  // The desktop can commit before the tablet receives the acknowledgement.
  // Closing a tablet with pending edits triggers its unsaved-changes guard.
  await saved(pad)
})

test('an authorized Codex drawing revision updates the paired page and preserves later pen edits', async ({
  reader: r,
}) => {
  const id = await enable(r)
  const pad = await tablet(r)
  await pair(r, pad)
  await draw(pad, 160)
  await addLabel(pad, 'Potential')
  await saved(pad)
  const [first] = await r.marks(id)
  await r.button('Ask Codex').click()
  await r.button('Full access').click()
  await r.button('Add a reference').click()
  await r.page.locator('.add-context > button').filter({ hasText: 'Notes & bookmarks' }).click()
  await r.page.locator('.attach-marks button').first().click()
  await r.ask('Turn my rough line into a plot')
  await expect
    .poll(() => itemsFor(r, id))
    .toMatchObject([
      { type: 'text', text: 'Potential' },
      { type: 'plot', expression: 'x^2' },
    ])
  await expect(tool(pad, 'Undo drawing')).toBeDisabled()
  await tool(pad, 'Pen').click()
  await draw(pad, 210)
  await saved(pad)
  expect(await itemsFor(r, id)).toMatchObject([{ type: 'text' }, { type: 'plot' }, { type: 'pen' }])
  expect(await r.marks(id)).toMatchObject([{ id: first.id, page: 1 }])
  await tool(pad, 'Choose canvas note').click()
  await tool(pad, 'End session').click()
  await expect(r.button('Show tablet canvas')).toBeHidden()
})

test('the selection shortcut and the next note use the same tablet and finish the old stroke first', async ({
  reader: r,
}) => {
  await r.pdf()
  const id = (await r.shelf()).books.find((b) => b.title === 'Harbor Almanac')!.id
  const select = (text: string) =>
    r.page.locator('.textLayer span').filter({ hasText: text }).first().click({ button: 'right' })
  const send = r.button('Write on tablet')
  await select('sea birds')
  await expect(r.button('Add note')).toBeVisible()
  await expect(send).toHaveCount(0)
  await r.page.keyboard.press('Escape')
  await enableWriting(r)
  await select('sea birds')
  await expect(send).toHaveText('')
  const pad = await tablet(r)
  const origin = await pair(r, pad)
  expect(await r.marks(id)).toHaveLength(0)
  await draw(pad, 115)
  await saved(pad)
  const [first] = await r.marks(id)
  expect(first).toMatchObject({
    page: 1,
    quote: expect.stringContaining('sea birds'),
    boxes: expect.any(Array),
  })
  await r.go(2)
  await select('seventeen seals')
  await r.button('Add note').click()
  await expect(send).toBeEnabled()
  await r.label('Note').fill('Private $x^2$')
  await r.button('Read').click()
  await expect(send).toBeEnabled()
  await r.button('Canvas').click()
  await expect(send).toHaveText('Write on tablet')
  await addLabel(r.page, 'Second drawing')
  await pad.mouse.move(160, 280)
  await pad.mouse.down()
  await pad.mouse.move(210, 305)
  await send.click()
  await expect(pad.locator('header')).toContainText('Updating canvas')
  expect(await r.marks(id)).toHaveLength(1)
  await pad.mouse.move(245, 320)
  await pad.mouse.up()
  await expect(pad.locator('header')).toContainText('Second drawing')
  await expect(r.page.locator('.note-editor')).toBeHidden()
  expect(await itemsFor(r, id, first.id)).toHaveLength(2)
  const [second] = await r.marks(id)
  expect(second).toMatchObject({
    note: 'Private $x^2$',
    quote: expect.stringContaining('seventeen seals'),
    page: 2,
  })
  await draw(pad, 240)
  await saved(pad)
  expect(await itemsFor(r, id, second.id)).toMatchObject([{ type: 'text' }, { type: 'pen' }])
  await r.go(1)
  await r.page.locator('.textLayer span').filter({ hasText: 'sea birds' }).first().click()
  await expect(r.button('Edit note')).toBeVisible()
  await send.click()
  await expect(pad.locator('header strong')).toContainText('1')
  await draw(pad, 305)
  await saved(pad)
  expect(await itemsFor(r, id, first.id)).toHaveLength(3)
  expect(await r.marks(id)).toHaveLength(2)
  expect(new URL(pad.url()).origin).toBe(origin)
  expect(await pad.evaluate(() => performance.getEntriesByType('navigation').length)).toBe(1)
})

test('the tablet can revisit blank canvases and pick newly saved notes before their first stroke', async ({
  reader: r,
}) => {
  const id = await enable(r)
  const pad = await tablet(r)
  await pair(r, pad)
  const picker = tool(pad, 'Choose canvas note')
  const rows = pad.locator('.canvas-choices button')
  await r.go(2)
  await r.button('Table of contents').click()
  await r.button('Notes').click()
  await r.button('Add page note').click()
  await r.button('Canvas').click()
  await r.button('Write on tablet').click()
  await expect(r.page.locator('.note-editor')).toBeHidden()
  await expect(picker).toContainText('2')
  await picker.click()
  await expect(rows).toHaveCount(2)
  await rows.filter({ hasText: 'Page 1' }).click()
  await expect(picker).toContainText('1')
  expect(await r.marks(id)).toHaveLength(0)
  await r.button('Bookmark page').click()
  await r.button('Table of contents').click()
  await r.button('Add page note').click()
  await r.label('Note page number').fill('4')
  await r.label('Note').fill('My private explanation')
  await picker.click()
  await expect(rows).toHaveCount(2)
  await r.button('Save').click()
  await expect(rows).toHaveCount(3)
  await expect(pad.locator('.pad-picker')).not.toContainText('private')
  await rows.filter({ hasText: 'Page note' }).click()
  await expect(picker).toContainText('4')
  const [note] = (await r.marks(id)).filter((m) => m.type === 'note')
  await draw(pad, 140)
  await saved(pad)
  expect(await itemsFor(r, id, note.id)).toMatchObject([{ type: 'pen' }])
  await tool(pad, 'Undo drawing').click()
  await expect.poll(() => r.marks(id)).toContainEqual(note)
  await picker.click()
  await tool(pad, 'New canvas on p. 2').click()
  await expect(picker).toContainText('2')
  await picker.click()
  await expect(rows.first()).toContainText('Blank canvas 2')
  await rows.filter({ hasText: 'Blank canvas 1' }).click()
  await picker.click()
  await expect(rows.first()).toContainText('Blank canvas 1')
  await rows.first().click()
  await draw(pad, 190)
  await saved(pad)
  expect((await r.marks(id)).filter((m) => m.canvas)).toMatchObject([{ page: 2 }])
  await picker.click()
  await tool(pad, 'End session').click()
  await expect(r.button('Show tablet canvas')).toBeHidden()
  expect(await r.marks(id)).toHaveLength(3)
})

test('a saved answer keeps its untouched math and citations when sent from Edit, even before ink', async ({
  reader: r,
}) => {
  const id = await enable(r)
  const pad = await tablet(r)
  await pair(r, pad)
  await r.button('Ask Codex').click()
  await r.allowSpoilers()
  await r.ask('Refine the partitions')
  await r.button('Save answer to Notes').click()
  await r.button('Write on tablet').click()
  await expect(pad.locator('header strong')).toContainText('2')
  const [answer] = await r.marks(id)
  expect(answer).toMatchObject({
    answerId: expect.any(String),
    note: expect.stringContaining('begin{aligned}'),
    question: 'Refine the partitions',
    citations: expect.arrayContaining([expect.objectContaining({ page: 2 })]),
  })
  await tool(pad, 'Choose canvas note').click()
  await expect(pad.locator('.pad-picker')).toContainText('Saved answer')
  await expect(pad.locator('.pad-picker')).not.toContainText(/partitions|aligned/)
  await pad.locator('[aria-current=true]').click()
  await draw(pad, 150)
  await saved(pad)
  await tool(pad, 'Undo drawing').click()
  await expect.poll(() => r.marks(id)).toEqual([answer])
  await r.button('Edit saved answer').click()
  await r.button('Canvas').click()
  await expect(r.page.locator('.tablet-mirror .drawing-board')).toBeVisible()
})

test('a reflowed EPUB page note can be paired from Read and keeps its text anchor', async ({
  reader: r,
}) => {
  await enableWriting(r)
  await r.open('The Great Gatsby')
  const id = (await r.shelf()).books.find((b) => b.title === 'The Great Gatsby')!.id
  await r.button('Table of contents').click()
  await r.button('Notes').click()
  await r.button('Add page note').click()
  await r.label('Note page number').fill('29')
  await r.label('Note').fill('On this page')
  await r.button('Save').click()
  await expect(r.button('Read note on page 29')).toBeVisible()
  const [before] = await r.marks(id)
  await r.button('Close navigation').click()
  await r.size(870, 580)
  await r.button('Table of contents').click()
  const note = r.page.locator('.saved-note')
  await expect(note).toBeVisible()
  await expect(note).not.toHaveAttribute('aria-label', 'Read note on page 29')
  const page = (await note.getAttribute('aria-label'))!.split(' ').at(-1)!
  await note.click()
  const pad = await tablet(r)
  await pair(r, pad)
  await expect(pad.locator('header strong')).toHaveText('Page ' + page)
  await r.button('Table of contents').click()
  await r.button('Add page note').click()
  await r.label('Note page number').fill(page)
  await r.label('Note').fill('Same page after reflow')
  await r.button('Save').click()
  await expect(note).toHaveCount(2)
  await tool(pad, 'Choose canvas note').click()
  const rows = pad.locator('.canvas-choices button')
  await expect(rows.locator('strong')).toHaveText(['Page note 1', 'Page note 2'])
  await expect(rows.locator('small')).toHaveText(['Page ' + page, 'Page ' + page])
  await rows.first().click()
  await draw(pad, 125)
  await saved(pad)
  expect((await r.marks(id)).filter((m) => m.canvas)).toMatchObject([
    { id: before.id, offset: before.offset, note: before.note },
  ])
})

test('editing a reflowed clipping keeps the image behind the tablet ink', async ({ reader: r }) => {
  await enableWriting(r)
  await r.open('The Great Gatsby')
  const id = (await r.shelf()).books.find((b) => b.title === 'The Great Gatsby')!.id
  await r.go(29)
  await r.button('Select area').click()
  await r.page.mouse.move(330, 230)
  await r.page.mouse.down()
  await r.page.mouse.move(750, 355, { steps: 10 })
  await r.page.mouse.up()
  await r.button('Save clip').click()
  await expect.poll(() => r.marks(id)).toHaveLength(1)
  const [before] = await r.marks(id)
  await r.size(870, 580)
  await r.button('Table of contents').click()
  await r.button('Notes').click()
  await r.button('Annotation options').first().click()
  await r.menu('Add note').click()
  const pad = await tablet(r)
  await pair(r, pad)
  await expect(pad.locator('header strong')).not.toHaveText('Page ' + before.page)
  await r.button('Table of contents').click()
  await r.button('Annotation options').first().click()
  await r.menu('Add note').click()
  await r.label('Note').fill('About the passage')
  await r.button('Save').click()
  await expect(r.page.locator('.note-editor')).toBeHidden()
  await draw(pad, 180)
  await saved(pad)
  expect(await itemsFor(r, id, before.id)).toMatchObject([{ type: 'image' }, { type: 'pen' }])
  await tool(pad, 'Undo drawing').click()
  await expect.poll(() => r.marks(id)).toEqual([{ ...before, note: 'About the passage' }])
  await saved(pad)
})

test('a saved highlight or clipping can gain ink without losing its anchor or making a copy', async ({
  reader: r,
}) => {
  await enableWriting(r)
  await r.pdf()
  const id = (await r.shelf()).books.find((b) => b.title === 'Harbor Almanac')!.id
  const text = r.page.locator('.textLayer span').filter({ hasText: 'sea birds' }).first()
  await text.click({ button: 'right' })
  await r.button('Highlight yellow').click()
  await expect.poll(() => r.marks(id)).toHaveLength(1)
  const [highlight] = await r.marks(id)
  await text.click()
  const pad = await tablet(r)
  await pair(r, pad)
  await draw(pad, 160)
  await saved(pad)
  await tool(pad, 'Undo drawing').click()
  await expect.poll(() => r.marks(id)).toEqual([highlight])
  await text.click()
  await expect(r.button('Remove highlight')).toHaveCount(0)
  await r.button('Highlight blue').click()
  await expect.poll(() => r.marks(id)).toEqual([{ ...highlight, color: 'blue' }])
  await text.click()
  await r.button('Add note').click()
  await r.label('Note').fill('Desktop explanation')
  await tool(pad, 'Choose canvas note').click()
  const active = pad.locator('.canvas-choices [aria-current=true]')
  await expect(active).toContainText('Highlight')
  await r.button('Save').click()
  await expect(active).toContainText('Passage note')
  await active.click()
  await expect
    .poll(() => r.marks(id))
    .toMatchObject([{ id: highlight.id, type: 'note', note: 'Desktop explanation' }])
  await expect(tool(pad, 'Redo drawing')).toBeEnabled()
  await tool(pad, 'Redo drawing').click()
  await saved(pad)
  await r.go(2)
  await selectArea(r, 2)
  await r.button('Save clip').click()
  await expect.poll(() => r.marks(id)).toHaveLength(2)
  const [clip] = await r.marks(id)
  await tool(pad, 'Choose canvas note').click()
  await pad.locator('.canvas-choices button').filter({ hasText: 'Clipping' }).click()
  await expect(pad.locator('header strong')).toContainText('2')
  expect((await r.marks(id))[0]).toEqual(clip)
  await r.button('Table of contents').click()
  await r.button('Notes').click()
  await r.page
    .locator('.saved-item')
    .filter({ has: r.page.getByAltText('Saved clipping') })
    .getByRole('button', { name: 'Annotation options' })
    .click()
  await r.menu('Add note').click()
  await r.label('Note').fill('About the diagram')
  await r.button('Save').click()
  await expect(r.page.locator('.note-editor')).toBeHidden()
  await draw(pad, 180)
  await saved(pad)
  expect(await itemsFor(r, id, clip.id)).toMatchObject([{ type: 'image' }, { type: 'pen' }])
  await tool(pad, 'Undo drawing').click()
  await expect.poll(() => r.marks(id)).toContainEqual({ ...clip, note: 'About the diagram' })
  await tool(pad, 'Redo drawing').click()
  await saved(pad)
  expect(await itemsFor(r, id, clip.id)).toMatchObject([{ type: 'image' }, { type: 'pen' }])
  expect(await r.marks(id)).toMatchObject([
    { id: clip.id, image: clip.image, type: 'clip', note: 'About the diagram' },
    { id: highlight.id, quote: highlight.quote, boxes: highlight.boxes },
  ])
  await r.button('Close navigation').click()
  await r.go(3)
  await selectArea(r, 3)
  await expect(r.button('Add to p. 2')).toBeVisible()
  await r.button('Write on tablet').click()
  await expect(pad.locator('header strong')).toContainText('3')
  expect(await r.marks(id)).toHaveLength(3)
  expect(await itemsFor(r, id)).toMatchObject([{ type: 'image' }])
})

test('a failed switch keeps the draft open and the tablet writing to its previous note', async ({
  reader: r,
}) => {
  const id = await enable(r)
  const pad = await tablet(r)
  await pair(r, pad)
  await draw(pad, 155)
  await saved(pad)
  const [current] = await r.marks(id)
  await r.go(2)
  const reconnect = await disconnect(pad)
  await expect(r.button('Show tablet canvas')).toContainText('offline')
  await r.button('Table of contents').click()
  await r.button('Notes').click()
  await r.button('Add canvas note').click()
  await expect(r.page.locator('.note-editor .drawing-board')).toBeVisible()
  await expect(r.button('Write on tablet')).toBeEnabled()
  await r.button('Cancel').click()
  await r.button('Close navigation').click()
  await r.page
    .locator('.textLayer span')
    .filter({ hasText: 'seventeen seals' })
    .first()
    .click({ button: 'right' })
  await r.button('Write on tablet').click()
  await expect(r.page.locator('.toast')).toContainText('Reconnect')
  await r.button('Add note').click()
  await r.label('Note').fill('Unsaved explanation')
  const send = r.button('Write on tablet')
  await send.click()
  await expect(send).toBeEnabled()
  await expect(r.label('Note')).toContainText('Unsaved explanation')
  expect(await r.marks(id)).toEqual([current])
  await reconnect()
  await r.button('Save').click()
  await expect(r.button('Show tablet canvas')).toContainText('Shared canvas')
  await expect.poll(() => r.marks(id)).toHaveLength(2)
  const [other] = await r.marks(id)
  await r.page.locator('.textLayer span').filter({ hasText: 'seventeen seals' }).first().click()
  await r.button('Edit note').click()
  const text = r.page.getByRole('textbox', { name: 'Note', exact: true })
  await text.fill('Keep this edit')
  await pad.mouse.move(165, 310)
  await pad.mouse.down()
  await send.click()
  await expect(pad.locator('header')).toContainText('Updating canvas')
  await r.page.evaluate((id) => window.rillo.removeMark(id), other.id)
  await pad.mouse.move(210, 330)
  await pad.mouse.up()
  await expect(r.page.locator('.toast')).toContainText('changed or was removed')
  await expect(text).toContainText('Keep this edit')
  await expect(send).toBeEnabled()
  await expect(pad.locator('header strong')).toContainText('1')
  await draw(pad, 240)
  await saved(pad)
  expect(await itemsFor(r, id, current.id)).toHaveLength(3)
  expect(await r.marks(id)).toMatchObject([{ id: current.id }])
})

test('the picker pages through this book’s notes without exposing private text or other books', async ({
  reader: r,
}) => {
  const id = await enable(r)
  await addLabel(r.page, 'Original diagram')
  await r.button('Save').click()
  await expect.poll(() => r.marks(id)).toHaveLength(1)
  const [original] = await r.marks(id)
  await r.button('Back to library').click()
  const other = (await r.shelf()).books.find((b) => b.id !== id)!
  await r.page.evaluate(
    async ({ original, other }) => {
      const note = original.canvas!
      for (let i = 0; i < 26; i++) {
        const text = i === 25 ? 'Canvas in a different book' : 'Diagram ' + (i + 1)
        await window.rillo.putMark(
          {
            ...original,
            bookId: i === 25 ? other : original.bookId,
            id: crypto.randomUUID(),
            created: original.created + i + 1,
            note: 'Private notes ' + i,
            canvas: {
              ...note,
              key: crypto.randomUUID(),
              label: text,
              items: [{ type: 'text', x: 10, y: 15, color: 'blue', size: 24, text }],
            },
          },
          null,
        )
      }
      await window.rillo.putMark(
        { ...original, id: crypto.randomUUID(), canvas: undefined, note: 'Text-only note' },
        null,
      )
    },
    { original, other: other.id },
  )
  await r.open('Harbor Almanac')
  if (!(await r.button('Add canvas note').isVisible())) {
    await r.button('Table of contents').click()
    await r.button('Notes').click()
  }
  await r.button('Add canvas note').click()
  const pad = await tablet(r)
  await pair(r, pad)
  const picker = tool(pad, 'Choose canvas note')
  await picker.click()
  const choices = pad.locator('.canvas-choices button')
  await expect(choices).toHaveCount(24)
  await expect(pad.locator('.pad-picker')).not.toContainText(
    /Private notes|different book|Text-only note/,
  )
  await tool(pad, 'More canvases').click()
  await expect(choices).toHaveCount(4)
  await expect(choices.filter({ hasText: 'Page note' })).toHaveCount(1)
  await expect(pad.locator('.pad-picker')).not.toContainText(
    /Private notes|different book|Text-only note/,
  )
  await choices.filter({ hasText: 'Original diagram' }).click()
  await expect(picker).toContainText('Original diagram')
  await draw(pad, 160)
  await saved(pad)
  expect(await itemsFor(r, id, original.id)).toMatchObject([
    { type: 'text', text: 'Original diagram' },
    { type: 'pen' },
  ])
  await picker.click()
  await choices.filter({ hasText: 'Diagram 25' }).click()
  await expect(picker).toContainText('Diagram 25')
  await draw(pad, 260)
  await saved(pad)
  const marks = await r.marks(id)
  expect(marks).toHaveLength(27)
  const chosen = marks.find((m) => m.canvas?.label === 'Diagram 25')!
  expect(chosen.id).not.toBe(original.id)
  expect(chosen.note).toBe('Private notes 24')
  expect(chosen.page).toBe(original.page)
  expect(await itemsFor(r, id, chosen.id)).toMatchObject([
    { type: 'text', text: 'Diagram 25' },
    { type: 'pen' },
  ])
  expect(await itemsFor(r, other.id)).toHaveLength(1)
  await picker.click()
  await tool(pad, 'End session').click()
  await expect(r.button('Show tablet canvas')).toBeHidden()
})

test.describe('tablet writing with Library Sync', () => {
  test.use({ starterBooks: false })
  test('sends a saved stroke automatically while the book stays open', async ({ reader: r }) => {
    const id = await enable(r)
    const pad = await tablet(r)
    await pair(r, pad)
    await mkdir(r.path('Koofr'))
    const key = await r.page.evaluate(async () => {
      await window.rillo.syncAction({ type: 'folder', suggested: true })
      const key = await window.rillo.syncRecoveryKey()
      await window.rillo.syncAction({ type: 'backedUp' })
      return key
    })
    const changes = async () =>
      (await readdir(r.path('Koofr', 'Rillo', 'changes'))).filter((name) =>
        /^[0-9a-f]{64}$/.test(name),
      ).length
    expect(await changes()).toBe(1)
    await draw(pad, 160)
    await saved(pad)
    await expect.poll(() => itemsFor(r, id)).toMatchObject([{ type: 'pen' }])
    const stroke = await itemsFor(r, id)
    // No page turn or manual sync. The tablet write must schedule its own upload.
    await expect.poll(changes, { timeout: 30000 }).toBeGreaterThan(1)
    await r.button('Back to library').click()
    await r.app.close()
    await rename(r.path('data'), r.path('first-computer'))
    await r.start()
    await r.page.evaluate(async (key) => {
      await window.rillo.syncAction({ type: 'folder', suggested: true })
      await window.rillo.syncAction({ type: 'unlock', key })
    }, key)
    expect(await itemsFor(r, id)).toEqual(stroke)
    expect((await r.shelf()).settings.tabletWriting).toBe(false)
  })
})
