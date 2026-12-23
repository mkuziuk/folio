import { readFile } from 'node:fs/promises'
import { test, expect, type ReaderApp } from './app'
import type { Mark } from '../../src/shared/model'

const board = (r: ReaderApp) => r.page.locator('.drawing-board')
async function startNote(r: ReaderApp) {
  await r.pdf()
  await r.button('Table of contents').click()
  await r.button('Notes').click()
  await r.button('Add canvas note').click()
  // The dialog translates and scales on entry. A box measured mid-animation
  // can put the pointer several pixels away from the ink we later sample.
  await r.page.locator('.note-editor').evaluate(async (dialog) => {
    await Promise.all(dialog.getAnimations().map((animation) => animation.finished))
  })
  await board(r).hover()
  return (await r.shelf()).books.find((b) => b.title === 'Harbor Almanac')!
}
async function art(r: ReaderApp, mark: Mark) {
  return r.page.evaluate(({ book, id, key }) => window.rillo.getCanvas(book, id, key), {
    book: mark.bookId,
    id: mark.id,
    key: mark.canvas!.key,
  })
}
async function drag(r: ReaderApp, x: number, y: number, u: number, v: number) {
  const b = (await board(r).boundingBox())!
  const mouse = r.page.mouse
  await mouse.move(b.x + x, b.y + y)
  await mouse.down()
  await mouse.move(b.x + u, b.y + v, { steps: 10 })
  await mouse.up()
}
function pixelsAt(r: ReaderApp, ...points: [number, number][]) {
  return board(r).evaluate((el, points) => {
    const c = el as HTMLCanvasElement
    const ctx = c.getContext('2d')!
    const ratio = c.width / c.clientWidth
    return points.map(([x, y]) => [...ctx.getImageData(x * ratio, y * ratio, 1, 1).data])
  }, points)
}
async function picture(r: ReaderApp, how: 'drop' | 'paste', target = '.drawing-board') {
  await r.page.locator(target).evaluate(async (el, method) => {
    const canvas = document.createElement('canvas')
    canvas.width = 240
    canvas.height = 140
    const ctx = canvas.getContext('2d')!
    ctx.fillStyle = '#fff'
    ctx.fillRect(0, 0, 240, 140)
    ctx.fillStyle = '#374ef2'
    ctx.fillRect(40, 0, 200, 100)
    ctx.fillStyle = '#fff'
    ctx.font = '20px sans-serif'
    ctx.fillText('Harbor', 50, 60)
    ctx.clearRect(0, 80, 40, 20)
    ctx.clearRect(140, 80, 20, 20)
    const blob = await new Promise<Blob>((resolve) => canvas.toBlob((b) => resolve(b!)))
    const transfer = new DataTransfer()
    transfer.items.add(new File([blob], 'Harbor.png', { type: 'image/png' }))
    const init = { bubbles: true, cancelable: true }
    const b = el.getBoundingClientRect()
    if (method === 'paste')
      el.dispatchEvent(new ClipboardEvent('paste', { ...init, clipboardData: transfer }))
    else {
      const point = { ...init, clientX: b.x + 180, clientY: b.y + 160, dataTransfer: transfer }
      el.dispatchEvent(new DragEvent('dragover', point))
      el.dispatchEvent(new DragEvent('drop', point))
    }
  }, how)
}

test('keeps self-crossings and separate highlighter passes even while drawing and after restart', async ({
  reader: r,
}) => {
  const book = await startNote(r)
  const b = (await board(r).boundingBox())!
  const mouse = r.page.mouse
  const x = b.width / 2,
    y = b.height / 2
  const move = (dx: number, dy = 0) => mouse.move(b.x + x + dx, b.y + y + dy)
  // Sample the single pass, its self-intersection, the overlap and the extension.
  const samples = () => pixelsAt(r, [x - 130, y], [x - 70, y], [x, y], [x + 120, y])
  await board(r).press('h')
  await move(-180)
  await mouse.down()
  await move(40)
  await move(40, -80)
  await move(-70, -80)
  await move(-70, 80)
  await expect.poll(async () => (await pixelsAt(r, [x - 70, y + 50]))[0][3]).toBeGreaterThan(0)
  const [single] = await samples()
  expect(single[3]).toBeGreaterThan(90)
  expect(single[3]).toBeLessThan(128)
  const first = [single, single, single, [0, 0, 0, 0]]
  await expect.poll(samples).toEqual(first)
  await mouse.up()
  await r.button('Stroke thickness').click()
  await r.button('36 px').click()
  await move(-20)
  await mouse.down()
  await move(180)
  const both = [single, single, single, single]
  await expect.poll(samples).toEqual(both)
  await mouse.up()
  await expect.poll(samples).toEqual(both)
  await r.button('Undo drawing').click()
  await expect.poll(samples).toEqual(first)
  await r.button('Redo drawing').click()
  await expect.poll(samples).toEqual(both)
  await r.button('Save').click()
  await expect(r.button('Read note on page 1')).toBeVisible()
  await r.restart()
  const [mark] = await r.marks(book.id)
  expect(await art(r, mark)).toMatchObject([
    { type: 'highlighter', color: 'yellow', size: 24 },
    { type: 'highlighter', color: 'yellow', size: 36 },
  ])
  await r.open(book.title)
  await r.button('Read note on page 1').click()
  await r.button('Edit canvas').click()
  await expect.poll(samples).toEqual(both)
  await board(r).click({ position: { x: x + 120, y } })
  await r.button('Ink color').click()
  await r.button('Use blue').click()
  const edited = await samples()
  expect(edited[0]).toEqual(single)
  expect(edited[2][3]).toBeGreaterThan(single[3])
  expect(edited[3]).not.toEqual(single)
  await board(r).press('Delete')
  await expect.poll(samples).toEqual(first)
})

test('keeps the mix of two highlighter colors on a picture when retracing one color', async ({
  reader: r,
}) => {
  await startNote(r)
  const x = 180,
    y = 180
  const sample = () => pixelsAt(r, [x - 50, y], [x, y], [x + 30, y])
  // A highlight hidden behind the dropped image must not block a fresh pass.
  await board(r).press('h')
  await drag(r, x - 65, y, x + 40, y)
  await picture(r, 'drop')
  await expect(r.button('Select and move')).toHaveAttribute('aria-pressed', 'true')
  // Trim the transparent cutout from the left margin. Stretching the whole
  // image into the crop when testing coverage would leave a hole at x - 50.
  await drag(r, 54, 160, 94, 160)
  await expect.poll(async () => (await pixelsAt(r, [84, 140]))[0][3]).toBe(0)
  const original = await sample()
  await board(r).press('h')
  await drag(r, x - 80, y, x + 80, y)
  const yellow = await sample()
  expect(yellow[0]).not.toEqual(original[0])
  // The cutout inside the crop still shows the first pass through the image.
  expect(original[2][3]).toBeGreaterThan(90)
  expect(original[2][3]).toBeLessThan(128)
  expect(yellow[2]).toEqual(original[2])
  await r.button('Ink color').click()
  await r.button('Use blue').click()
  await drag(r, x, y - 45, x, y + 45)
  const mixed = await sample()
  expect(mixed[0]).toEqual(yellow[0])
  expect(mixed[1]).not.toEqual(yellow[1])
  await r.button('Ink color').click()
  await r.button('Use yellow').click()
  await board(r).click({ position: { x, y } })
  expect(await sample()).toEqual(mixed)
  await drag(r, x - 60, y, x + 100, y)
  expect(await sample()).toEqual(mixed)
  // Repeated color changes reuse cached coverage. An opaque picture
  // inserted afterwards must clear it for a fresh pass.
  for (let i = 0; i < 16; i++) {
    await r.button('Ink color').click()
    await r.button(i % 2 ? 'Use yellow' : 'Use blue').click()
    await board(r).click({ position: { x, y } })
  }
  expect(await sample()).toEqual(mixed)
  await picture(r, 'drop')
  await expect(r.button('Select and move')).toHaveAttribute('aria-pressed', 'true')
  await board(r).press('h')
  await drag(r, x - 80, y, x + 80, y)
  expect(await sample()).toEqual(yellow)
})

test('remembers each tool width per book and changes selected strokes in one undo step', async ({
  reader: r,
}) => {
  const book = await startNote(r)
  const setWidth = async (value: number, button = 'Stroke thickness') => {
    await r.button(button).click()
    await r.button(value + ' px').click()
  }
  await setWidth(1)
  await expect(r.button('Save')).toBeDisabled()
  await expect(r.button('Undo drawing')).toBeDisabled()
  await drag(r, 120, 160, 320, 160)
  await r.button('Highlighter').click()
  await setWidth(36)
  await drag(r, 120, 220, 320, 220)
  await r.button('Line').click()
  await setWidth(2)
  await drag(r, 120, 280, 320, 280)
  await r.button('Arrow').click()
  await setWidth(5)
  await drag(r, 120, 340, 320, 340)
  await r.button('Pen').click()
  await drag(r, 120, 400, 320, 400)
  await r.button('Eraser').click()
  await setWidth(4, 'Eraser size')
  await board(r).click({ position: { x: 205, y: 413 } })
  await setWidth(36, 'Eraser size')
  await board(r).click({ position: { x: 205, y: 413 } })
  await r.button('Undo drawing').click()
  await r.button('Select and move').click()
  await expect(r.button('Stroke thickness')).toBeDisabled()
  await board(r).click({ position: { x: 200, y: 160 } })
  await r.button('Stroke thickness').click()
  const slider = r.page.getByRole('slider', { name: 'Pen thickness' })
  await expect(slider).toHaveValue('1')
  const box = (await slider.boundingBox())!
  const y = box.y + box.height / 2
  await r.page.mouse.move(box.x + 10, y)
  await r.page.mouse.down()
  await r.page.mouse.move(box.x + box.width * 0.8, y, { steps: 10 })
  await r.page.mouse.up()
  expect(Number(await slider.inputValue())).toBeGreaterThan(10)
  await r.button('Stroke thickness').click()
  await r.button('Undo drawing').click()
  await board(r).click({ position: { x: 200, y: 280 } })
  await setWidth(8)
  await r.button('Save').click()
  await expect(r.button('Read note on page 1')).toBeVisible()
  await r.restart()
  const [saved] = await r.marks(book.id)
  expect(await art(r, saved)).toMatchObject([
    { type: 'pen', size: 1 },
    { type: 'highlighter', size: 36 },
    { type: 'line', size: 8 },
    { type: 'arrow', size: 5 },
    { type: 'pen', size: 1 },
  ])
  const books = (await r.shelf()).books
  expect(books.find((b) => b.id === book.id)?.canvasWidths).toEqual({
    pen: 1,
    highlighter: 36,
    line: 2,
    arrow: 5,
    eraser: 36,
  })
  expect(books.filter((b) => b.id !== book.id).every((b) => !b.canvasWidths)).toBe(true)
  await r.open(book.title)
  await r.button('Add canvas note').click()
  await r.button('Stroke thickness').click()
  await expect(r.button('1 px')).toHaveAttribute('aria-pressed', 'true')
  await r.button('1 px').click()
  await r.button('Highlighter').click()
  await r.button('Stroke thickness').click()
  await expect(r.button('36 px')).toHaveAttribute('aria-pressed', 'true')
})

test('draws, drags and edits a mixed note, exports it and reopens its objects after a restart', async ({
  reader: r,
}) => {
  const book = await startNote(r)
  await expect(r.button('Save')).toBeDisabled()
  await expect(r.button('Pen')).toHaveAttribute('aria-pressed', 'true')
  await drag(r, 90, 120, 190, 218)
  await r.button('Highlighter').click()
  await r.page.keyboard.down('Shift')
  await drag(r, 110, 310, 284, 311)
  await r.page.keyboard.up('Shift')
  await r.button('Eraser').click()
  await board(r).click({ position: { x: 140, y: 169 } })
  await r.button('Undo drawing').click()
  await r.button('Redo drawing').click()
  await board(r).press('Control+z')
  await r.button('Text box').click()
  await board(r).click({ position: { x: 430, y: 132 } })
  const text = r.label('Canvas text')
  await text.fill('Water level')
  await text.press('Enter')
  await drag(r, 451, 144, 560, 264)
  await board(r).dblclick({ position: { x: 562, y: 264 } })
  await text.fill('Tide height')
  await text.press('Enter')
  await r.button('Ink color').click()
  await r.button('Use green').click()
  await r.label('Note page number').fill('3')
  await r.button('Edit').click()
  await r.label('Note').fill('A **tidal** chart.')
  await r.button('Read').click()
  await expect(r.page.locator('.read-canvas img')).toBeVisible()
  await expect(r.page.locator('.note-reading strong')).toHaveText('tidal')
  await r.button('Save').click()
  await expect(r.button('Read note on page 3').locator('img')).toBeVisible()
  const [mark] = await r.marks(book.id)
  expect(mark).toMatchObject({
    page: 3,
    type: 'note',
    note: 'A **tidal** chart.',
    canvas: { label: 'Tide height' },
  })
  expect(mark.canvas?.items).toBeUndefined()
  const items = await art(r, mark)
  expect(items).toMatchObject([
    { type: 'pen' },
    { type: 'highlighter' },
    { type: 'text', text: 'Tide height', color: 'green' },
  ])
  if (items[1].type === 'highlighter') expect(items[1].points).toHaveLength(4)
  if (items[2].type === 'text') expect(items[2].x).toBeGreaterThan(480)
  const dest = r.path('notes.md')
  await r.saveTo(dest)
  await r.button('Export').click()
  await expect
    .poll(async () =>
      (await readFile(dest, 'utf8').catch(() => '')).includes('![Canvas](data:image/webp;base64,'),
    )
    .toBe(true)
  await r.restart()
  await r.open(book.title)
  await r.button('Read note on page 3').click()
  await r.button('Edit canvas').click()
  await expect(board(r)).toBeVisible()
  await r.button('Zoom canvas in').click()
  await r.button('Fit drawing').click()
  await r.button('Delete note').click()
  await r.button('Undo').click()
  await expect(r.button('Read note on page 3')).toBeVisible()
  expect(await art(r, mark)).toEqual(items)
})

test('draws straight lines and arrows, snaps live with Shift and leaves no accidental dots', async ({
  reader: r,
}) => {
  const book = await startNote(r)
  const p = r.page,
    mouse = p.mouse
  const b = (await board(r).boundingBox())!
  const move = (x: number, y: number) => mouse.move(b.x + x, b.y + y)
  const inkAt = (x: number, y: number) =>
    board(r).evaluate(
      (el, [x, y]) => {
        const c = el as HTMLCanvasElement
        const ratio = c.width / c.clientWidth
        return c.getContext('2d')!.getImageData(Math.round(x * ratio), Math.round(y * ratio), 1, 1)
          .data[3]
      },
      [x, y],
    )
  await r.button('Line').click()
  await board(r).dispatchEvent('keydown', { key: 'ф', code: 'KeyA' })
  await expect(r.button('Arrow')).toHaveAttribute('aria-pressed', 'true')
  await board(r).dispatchEvent('keydown', { key: 'д', code: 'KeyL' })
  await expect(r.button('Line')).toHaveAttribute('aria-pressed', 'true')
  await board(r).click({ position: { x: 120, y: 210 } })
  await drag(r, 120, 210, 121, 210)
  await expect(r.button('Save')).toBeDisabled()
  await expect(r.button('Undo drawing')).toBeDisabled()

  await move(120, 210)
  await mouse.down()
  await move(200, 125)
  await move(440, 250)
  await expect.poll(() => inkAt(280, 230)).toBeGreaterThan(0)
  expect(await inkAt(200, 125)).toBe(0)
  await p.keyboard.down('Shift')
  await expect.poll(() => inkAt(280, 210)).toBeGreaterThan(0)
  expect(await inkAt(280, 230)).toBe(0)
  await p.keyboard.up('Shift')
  await expect.poll(() => inkAt(280, 230)).toBeGreaterThan(0)
  await p.keyboard.down('Shift')
  await mouse.up()
  await p.keyboard.up('Shift')

  await board(r).press('a')
  await expect(r.button('Arrow')).toHaveAttribute('aria-pressed', 'true')
  await move(460, 315)
  await mouse.down()
  await move(180, 315)
  await expect.poll(() => inkAt(195, 322)).toBeGreaterThan(0)
  await p.keyboard.press('Escape')
  await mouse.up()
  await expect.poll(() => inkAt(195, 322)).toBe(0)
  await drag(r, 460, 315, 180, 315)
  await expect.poll(() => inkAt(195, 308)).toBeGreaterThan(0)
  // The head and shaft erase and undo together, including when only the wing is hit.
  await board(r).press('e')
  await board(r).click({ position: { x: 195, y: 323 } })
  await expect.poll(() => inkAt(300, 315)).toBe(0)
  await r.button('Undo drawing').click()
  await expect.poll(() => inkAt(300, 315)).toBeGreaterThan(0)
  await r.button('Save').click()
  await expect(board(r)).toHaveCount(0)
  const [mark] = await r.marks(book.id)
  const items = await art(r, mark)
  expect(items).toMatchObject([{ type: 'line' }, { type: 'arrow' }])
  for (const [i, item] of items.entries()) {
    if (!('points' in item)) throw Error('Expected a stroke')
    const [x, y, u, v] = item.points
    expect(item.points).toHaveLength(4)
    expect(v).toBe(y)
    expect(u - x).toBe(i === 0 ? 320 : -280)
  }
  const dest = r.path('diagram.md')
  await r.saveTo(dest)
  await r.button('Export').click()
  await expect
    .poll(async () =>
      (await readFile(dest, 'utf8').catch(() => '')).includes(
        '![Canvas](' + mark.canvas!.preview + ')',
      ),
    )
    .toBe(true)
})

test('reshapes either end, moves the entire arrow and keeps its direction across restart', async ({
  reader: r,
}) => {
  const book = await startNote(r)
  await r.button('Arrow').click()
  await drag(r, 180, 215, 480, 215)
  await board(r).press('v')
  await board(r).dblclick({ position: { x: 320, y: 215 } })
  await expect(r.label('Canvas text')).toHaveCount(0)
  await r.page.keyboard.down('Shift')
  await drag(r, 480, 215, 390, 385)
  await r.page.keyboard.up('Shift')
  // The snapped tip is now at (370,405). Move the tail while keeping the tip in place.
  await drag(r, 180, 215, 80, 175)
  await drag(r, 225, 290, 265, 300)
  await r.button('Ink color').click()
  await r.button('Use blue').click()
  await board(r).press('ArrowRight')
  await board(r).press('l')
  await expect(r.button('Line')).toHaveAttribute('aria-pressed', 'true')
  await drag(r, 540, 230, 640, 130)
  await board(r).press('v')
  await board(r).click({ position: { x: 590, y: 180 } })
  await r.page.keyboard.down('Shift')
  await drag(r, 640, 130, 563, 90)
  await r.page.keyboard.up('Shift')
  await r.button('Undo drawing').click()
  await r.button('Redo drawing').click()
  await r.button('Save').click()
  await expect(board(r)).toHaveCount(0)
  const [mark] = await r.marks(book.id)
  const [arrow, line] = await art(r, mark)
  expect(arrow).toMatchObject({ type: 'arrow', color: 'blue', size: 3 })
  expect(line.type).toBe('line')
  if (!('points' in arrow && 'points' in line)) throw Error('Expected two strokes')
  const [x, y, u, v] = arrow.points
  const [a, b, c, d] = line.points
  expect([u - x, v - y, a - x, b - y, c - a, d - b]).toEqual([290, 230, 419, 45, 0, -140])
  await r.restart()
  await r.open(book.title)
  await r.button('Read note on page 1').click()
  await r.button('Edit canvas').click()
  await expect(board(r)).toBeVisible()
  expect(await art(r, mark)).toEqual([arrow, line])
})

test('keeps canvas labels searchable and the passage linked when saving from a text box', async ({
  reader: r,
}) => {
  await r.open('Moby Dick')
  const book = (await r.shelf()).books.find((b) => b.title === 'Moby Dick')!
  const paragraph = r.page.locator('.flow-book p').filter({ hasText: 'Call me Ishmael.' }).first()
  const point = await paragraph.evaluate((el) => {
    const box = el.getClientRects()[0]
    return { x: box.x + 25, y: box.y + 13 }
  })
  await r.page.mouse.click(point.x, point.y, { button: 'right' })
  await r.button('Add note').click()
  await r.button('Canvas').click()
  await expect(board(r)).toBeVisible()
  await expect(r.label('Note page number')).toHaveCount(0)
  await drag(r, 120, 125, 235, 184)
  await board(r).press('t')
  const b = (await board(r).boundingBox())!
  await board(r).click({ position: { x: b.width - 30, y: 122 } })
  const input = r.label('Canvas text')
  await input.fill('Sketch of the Pequod')
  const field = (await input.boundingBox())!
  expect(field.x + field.width).toBeLessThan(b.x + b.width)
  await input.press('Control+Enter')
  await expect(r.page.locator('.note-editor')).toHaveCount(0)
  const [mark] = await r.marks(book.id)
  expect(mark).toMatchObject({
    type: 'note',
    note: '',
    quote: expect.stringContaining('Call me Ishmael.'),
    span: expect.any(Object),
    canvas: { label: 'Sketch of the Pequod' },
  })
  expect(await art(r, mark)).toMatchObject([
    { type: 'pen' },
    { type: 'text', text: 'Sketch of the Pequod' },
  ])
  await r.button('Table of contents').click()
  await r.button('Notes').click()
  const search = r.label('Search notes')
  await search.fill('Nonexistent')
  await expect(r.page.locator('.saved-note')).toHaveCount(0)
  await search.fill('pequod')
  await r.page.locator('.saved-note').click()
  await expect(r.page.locator('.note-source')).toContainText('Call me Ishmael.')
  await r.button('Edit canvas').click()
  await board(r).press('h')
  await drag(r, 310, 220, 420, 223)
  await r.button('Save').click()
  await expect(r.page.locator('.note-editor')).toHaveCount(0)
  const [updated] = await r.marks(book.id)
  expect(updated).toMatchObject({ id: mark.id, span: mark.span, quote: mark.quote })
  expect(await art(r, updated)).toHaveLength(3)
})

test('cancels a text draft, edits through a highlight and finds space for a new graph', async ({
  reader: r,
}) => {
  const book = await startNote(r)
  const spot = { position: { x: 464, y: 292 } }
  await board(r).press('t')
  await board(r).click(spot)
  const input = r.label('Canvas text')
  await input.fill('Discard me')
  await input.press('Escape')
  await expect(r.button('Save')).toBeDisabled()
  await expect(r.button('Undo drawing')).toBeDisabled()
  await board(r).press('t')
  await board(r).click(spot)
  await input.fill('Wave')
  await input.press('Enter')
  await board(r).press('h')
  await drag(r, 458, 306, 537, 306)
  await board(r).press('v')
  await board(r).dblclick({ position: { x: 479, y: 306 } })
  await expect(input).toHaveValue('Wave')
  await input.fill('Phase')
  await input.press('Enter')
  await board(r).press('g')
  await r.button('Plot').click()
  await r.button('Save').click()
  await expect(r.button('Read note on page 1')).toBeVisible()
  const [mark] = await r.marks(book.id)
  const items = await art(r, mark)
  expect(items).toMatchObject([
    { type: 'text', text: 'Phase' },
    { type: 'highlighter' },
    { type: 'plot' },
  ])
  const [text, , plot] = items
  if (text.type === 'text' && plot.type === 'plot') {
    expect(
      text.x + 64 < plot.x ||
        text.x > plot.x + plot.width ||
        text.y + 30 < plot.y ||
        text.y > plot.y + plot.height,
    ).toBe(true)
  }
})

test('previews valid plots, edits their expression and discards a pending change', async ({
  reader: r,
}) => {
  const book = await startNote(r)
  await r.button('Plot function').click()
  const input = r.label('Function of x')
  await input.fill('foo()')
  await expect(r.button('Plot')).toBeDisabled()
  await input.fill('x²')
  await r.label('Minimum x').fill('-3')
  await r.label('Maximum x').fill('3')
  await r.button('Plot').click()
  await board(r).dblclick()
  await expect(input).toHaveValue('x²')
  await input.fill('cos(x)')
  await r.button('Update').click()
  await r.button('Save').click()
  await expect(r.button('Read note on page 1')).toBeVisible()
  const [mark] = await r.marks(book.id)
  expect(mark.note).toBe('')
  expect(await art(r, mark)).toMatchObject([
    { type: 'plot', from: -3, to: 3, expression: 'cos(x)' },
  ])
  await r.button('Read note on page 1').click()
  await r.button('Canvas').click()
  await board(r).click()
  await r.page.keyboard.press('Delete')
  await expect(r.button('Save')).toBeDisabled()
  await r.button('Cancel').click()
  await r.button('Discard changes').click()
  expect(await r.marks(book.id)).toEqual([mark])
})

test('pastes, drops and resizes images without importing books, and rejects invalid media', async ({
  reader: r,
}) => {
  const book = await startNote(r)
  const count = (await r.shelf()).books.length
  await r.page
    .locator('.canvas-workspace input[type=file]')
    .setInputFiles({ name: 'invalid.png', mimeType: 'image/png', buffer: Buffer.from('bad') })
  await expect(r.page.locator('.canvas-feedback')).toContainText('Choose a PNG')
  await picture(r, 'drop')
  await expect(r.button('Save')).toBeEnabled()
  const zoom =
    parseInt(await r.page.locator('.canvas-zoom button:not(.icon-btn)').innerText()) / 100
  const cornerX = 180 + 120 * zoom + 6,
    cornerY = 160 + 70 * zoom + 6
  await drag(r, cornerX, cornerY, cornerX + 90, cornerY + 50)
  await board(r).press('t')
  await board(r).click({ position: { x: 482, y: 95 } })
  await r.label('Canvas text').fill('Before paste')
  await picture(r, 'paste', '.canvas-text')
  await expect(r.button('Save')).toBeEnabled()
  await r.button('Save').click()
  await expect(r.button('Read note on page 1')).toBeVisible()
  const [mark] = await r.marks(book.id)
  const items = await art(r, mark)
  expect(items).toMatchObject([
    { type: 'image', src: expect.stringMatching(/^data:image\/webp/) },
    { type: 'text', text: 'Before paste' },
    { type: 'image', width: 240 },
  ])
  if (items[0].type === 'image') expect(items[0].width).toBeGreaterThan(300)
  expect((await r.shelf()).books.length).toBe(count)
})

test('crops pasted margins, resizes the remaining diagram and can reveal the source after restart', async ({
  reader: r,
}) => {
  const book = await startNote(r)
  await picture(r, 'paste')
  const hint = r.page.locator('.canvas-hint')
  await expect(hint).toContainText('crop')
  const b = (await board(r).boundingBox())!
  const x = b.width / 2,
    y = b.height / 2
  const alpha = (dx: number, dy: number) =>
    board(r).evaluate(
      (el, [dx, dy]) => {
        const c = el as HTMLCanvasElement
        const scale = c.width / c.clientWidth
        return c
          .getContext('2d')!
          .getImageData(c.width / 2 + dx * scale, c.height / 2 + dy * scale, 1, 1).data[3]
      },
      [dx, dy],
    )
  // Preview follows the edge, and Escape discards the entire gesture.
  const mouse = r.page.mouse
  await mouse.move(b.x + x, b.y + y + 76)
  await expect(board(r)).toHaveCSS('cursor', 'ns-resize')
  await mouse.down()
  await mouse.move(b.x + x, b.y + y + 36)
  await expect.poll(() => alpha(0, 55)).toBe(0)
  await r.page.keyboard.press('Escape')
  await mouse.up()
  await expect.poll(() => alpha(0, 55)).toBe(255)
  await drag(r, x, y + 76, x + 20, y + 36)
  await expect.poll(() => alpha(0, 55)).toBe(0)
  await r.button('Undo drawing').click()
  await expect.poll(() => alpha(0, 55)).toBe(255)
  await r.button('Redo drawing').click()
  await expect.poll(() => alpha(0, 55)).toBe(0)
  await board(r).click()
  await drag(r, x - 126, y - 20, x - 86, y - 20)
  await board(r).click({ position: { x: x - 100, y } })
  await expect(hint).toHaveCount(0)
  await board(r).click()
  await drag(r, x + 126, y + 36, x + 226, y + 86)
  await drag(r, x, y, x + 20, y + 10)
  await r.button('Read').click()
  const preview = r.page.locator('.read-canvas img')
  // A scaled-down copy of the full bitmap would still be white here.
  const red = await preview.evaluate(async (el: HTMLImageElement) => {
    await el.decode()
    const ctx = document.createElement('canvas').getContext('2d')!
    ctx.drawImage(el, 0, 0, 100, 100)
    return ctx.getImageData(12, 80, 1, 1).data[0]
  })
  expect(red).toBeLessThan(100)
  await r.button('Save').click()
  await expect(r.button('Read note on page 1')).toBeVisible()
  const [mark] = await r.marks(book.id)
  const [image] = await art(r, mark)
  expect(image).toMatchObject({
    type: 'image',
    x: 420,
    y: 210,
    width: 300,
    height: 150,
    crop: { left: 40 / 240, top: 0, right: 1, bottom: 100 / 140 },
  })
  if (image.type !== 'image') throw Error('Expected the cropped image')
  const file = r.path('diagram.md')
  await r.saveTo(file)
  await r.button('Export').click()
  await expect
    .poll(async () => {
      const markdown = await readFile(file, 'utf8').catch(() => '')
      return markdown.includes(mark.canvas!.preview) && !markdown.includes(image.src)
    })
    .toBe(true)
  await r.restart()
  await r.open(book.title)
  await r.button('Read note on page 1').click()
  await r.button('Edit canvas').click()
  await board(r).click()
  await r.button('Zoom canvas in').click()
  const fit = (await board(r).boundingBox())!
  const u = fit.width / 2,
    v = fit.height / 2 + 8 * 1.2
  await drag(r, u - 186, v, u - 300, v)
  await drag(r, u - 36, v + 96, u - 36, v + 200)
  await r.button('Save').click()
  await expect(board(r)).toHaveCount(0)
  const [updated] = await r.marks(book.id)
  expect(updated.id).toBe(mark.id)
  expect(await art(r, updated)).toEqual([
    { ...image, crop: undefined, x: 360, width: 360, height: 210 },
  ])
})

test('composites live pen strokes on a file image and keeps the view while reading', async ({
  reader: r,
}) => {
  const book = await startNote(r)
  const bitmap = await r.page.evaluate(() => {
    const tile = document.createElement('canvas')
    tile.width = 200
    tile.height = 120
    const ctx = tile.getContext('2d')!
    ctx.fillStyle = '#135577'
    ctx.fillRect(0, 0, tile.width, tile.height)
    return tile.toDataURL().split(',')[1]
  })
  await r.label('Choose canvas image').setInputFiles({
    name: 'ocean.png',
    mimeType: 'image/png',
    buffer: Buffer.from(bitmap, 'base64'),
  })
  await expect(r.button('Save')).toBeEnabled()
  await r.button('Pen').click()
  await r.button('Ink color').click()
  await r.button('Use white').click()
  const b = (await board(r).boundingBox())!
  const x = b.x + b.width / 2,
    y = b.y + b.height / 2
  const redAtCenter = () =>
    board(r).evaluate((el) => {
      const node = el as HTMLCanvasElement
      return node.getContext('2d')!.getImageData(node.width / 2, node.height / 2, 1, 1).data[0]
    })
  await expect.poll(redAtCenter).toBeLessThan(80)
  const mouse = r.page.mouse
  await mouse.move(x - 65, y)
  await mouse.down()
  await mouse.move(x + 65, y, { steps: 10 })
  await expect.poll(redAtCenter).toBeGreaterThan(220)
  await r.page.keyboard.press('Escape')
  await mouse.up()
  await expect.poll(redAtCenter).toBeLessThan(80)
  await drag(r, b.width / 2 - 65, b.height / 2, b.width / 2 + 65, b.height / 2)
  await expect.poll(redAtCenter).toBeGreaterThan(220)
  await r.button('Zoom canvas in').click()
  const view = () =>
    board(r).evaluate((el) => [el.style.backgroundSize, el.style.backgroundPosition])
  const zoomed = await view()
  await r.page.keyboard.down('Space')
  await drag(r, 300, 212, 340, 240)
  await r.page.keyboard.up('Space')
  const moved = await view()
  expect(moved).not.toEqual(zoomed)
  await r.button('Read').click()
  await r.button('Edit canvas').click()
  await expect(board(r)).toBeVisible()
  expect(await view()).toEqual(moved)
  await r.button('Save').click()
  await expect(board(r)).toHaveCount(0)
  const [mark] = await r.marks(book.id)
  expect(await art(r, mark)).toMatchObject([
    { type: 'image', width: 200 },
    { type: 'pen', color: 'white' },
  ])
})

test('draws on a selected PDF area, retaining the original clipping and its anchor', async ({
  reader: r,
}) => {
  await r.pdf()
  const book = (await r.shelf()).books.find((b) => b.title === 'Harbor Almanac')!
  const sheet = (await r.sheet(1).boundingBox())!
  const mouse = r.page.mouse
  await r.button('Select area').click()
  await mouse.move(sheet.x + 0.13 * sheet.width, sheet.y + 0.24 * sheet.height)
  await mouse.down()
  await mouse.move(sheet.x + 0.88 * sheet.width, sheet.y + 0.54 * sheet.height, { steps: 10 })
  await mouse.up()
  await r.button('Add note').click()
  await r.button('Canvas').click()
  await expect(r.label('Note page number')).toHaveCount(0)
  await r.button('Draw on clipping').click({ delay: 150 })
  await expect(r.button('Select and move')).toHaveAttribute('aria-pressed', 'true')
  await r.button('Pen').click()
  await drag(r, 360, 290, 530, 360)
  await r.button('Eraser').click()
  await drag(r, 370, 330, 590, 319)
  await r.button('Highlighter').click()
  await drag(r, 370, 310, 610, 310)
  await r.button('Save').click()
  await expect(board(r)).toHaveCount(0)
  const [mark] = await r.marks(book.id)
  expect(mark.type).toBe('clip')
  expect(mark.image).toMatch(/^data:image/)
  expect(mark.image).not.toEqual(mark.canvas?.preview)
  expect(await art(r, mark)).toMatchObject([{ type: 'image' }, { type: 'highlighter' }])
  await r.button('Table of contents').click()
  await r.button('Notes').click()
  await r.button('Read note on page 1').click()
  await expect(r.button('Edit canvas').locator('img')).toBeVisible()
  await expect(r.page.getByRole('img', { name: 'Selected area' })).toHaveCount(0)
  await r.button('Show clipping').click()
  await expect(r.page.locator('.note-editor > img')).toHaveAttribute('src', mark.image!)
})

test('Codex can revise a reader drawing after it is attached and preserves the written note', async ({
  reader: r,
}) => {
  const book = await startNote(r)
  await drag(r, 120, 255, 360, 122)
  await board(r).press('t')
  await board(r).click({ position: { x: 120, y: 114 } })
  await r.label('Canvas text').fill('Potential')
  await r.button('Edit').click()
  await r.label('Note').fill('Compare $x^2$ with a line.')
  await r.button('Save').click()
  await expect(r.button('Read note on page 1')).toBeVisible()
  const [before] = await r.marks(book.id)
  await r.button('Ask Codex').click()
  await r.button('Full access').click()
  await r.ask('Explain this note')
  const questions = async () => (await r.audit()).filter((e) => e.type === 'question')
  expect(JSON.stringify((await questions()).at(-1))).not.toContain('Potential')
  await r.button('Add a reference').click()
  await r.page.locator('.add-context > button').filter({ hasText: 'Notes & bookmarks' }).click()
  await r.page.locator('.attach-marks button').first().click()
  await r.ask('Turn my rough line into a plot')
  expect((await questions()).at(-1).savedNotes[0].canvas).toContain('Potential')
  const marks = await r.marks(book.id)
  expect(marks).toHaveLength(1)
  const [after] = marks
  expect(after).toMatchObject({ id: before.id, page: before.page, note: before.note })
  expect(after.canvas?.key).not.toEqual(before.canvas?.key)
  expect(await art(r, after)).toMatchObject([
    { type: 'text', x: 50, y: 30, text: 'Potential' },
    { type: 'plot', expression: 'x^2', x: 50, y: 100 },
  ])
  await r.button('Note saved · p. 1').click()
  await r.button('Edit canvas').click()
  await board(r).press('p')
  await drag(r, 330, 210, 387, 203)
  await r.button('Save').click()
  await expect(board(r)).toHaveCount(0)
  const [final] = await r.marks(book.id)
  expect(await art(r, final)).toMatchObject([{ type: 'text' }, { type: 'plot' }, { type: 'pen' }])
})

test('Codex receives ordered endpoints, reverses an arrow and rejects a collapsed one', async ({
  reader: r,
}) => {
  await r.pdf()
  const book = (await r.shelf()).books.find((b) => b.title === 'Harbor Almanac')!
  await r.button('Ask Codex').click()
  await r.button('Full access').click()
  await r.ask('Draw an axis and a vector')
  const [original] = await r.marks(book.id)
  const first = await art(r, original)
  expect(first).toMatchObject([
    { type: 'line', points: [80, 300, 540, 300] },
    { type: 'arrow', points: [80, 300, 460, 110] },
  ])
  await r.ask('Reverse the vector')
  const audit = await r.audit()
  expect(audit.filter((e) => e.type === 'question').at(-1).savedNotes[0].canvas).toContain(
    'points [80,300,460,110]',
  )
  expect(audit.at(-1)).toMatchObject({ success: true, hasImage: true })
  const [edited] = await r.marks(book.id)
  expect(edited.id).toBe(original.id)
  expect(edited.canvas!.preview).not.toEqual(original.canvas!.preview)
  expect(await art(r, edited)).toEqual([first[0], { ...first[1], points: [460, 110, 80, 300] }])
  await r.ask('Collapse the vector')
  expect((await r.audit()).at(-1).success).toBe(false)
  expect(await r.marks(book.id)).toEqual([edited])
})

test('Codex creates an editable canvas, updates the same note, uses shared images and leaves failed edits untouched', async ({
  reader: r,
}) => {
  await r.pdf()
  const book = (await r.shelf()).books.find((b) => b.title === 'Harbor Almanac')!
  await r.button('Ask Codex').click()
  await r.ask('Sketch the wave')
  expect(await r.marks(book.id)).toEqual([])
  expect((await r.audit()).find((e) => e.type === 'thread').drawingTools).toEqual([])
  await r.button('Full access').click()
  await r.ask('Sketch the wave')
  await r.button('Note saved · p. 1').click()
  await expect(r.button('Edit canvas')).toBeVisible()
  await r.button('Done').click()
  const [mark] = await r.marks(book.id)
  const first = await art(r, mark)
  expect(first).toMatchObject([
    { type: 'text' },
    { type: 'plot' },
    { type: 'highlighter' },
    { type: 'pen' },
  ])
  const audit = await r.audit()
  expect(audit.filter((e) => e.type === 'thread').at(-1).drawingTools).toEqual([
    'add_note',
    'update_note',
  ])
  expect(audit.at(-1)).toMatchObject({ type: 'result', hasImage: true, success: true })
  await r.ask('Label the same drawing')
  const [updated] = await r.marks(book.id)
  expect(updated.id).toBe(mark.id)
  expect(updated.note).toBe('Period $2π$')
  expect(
    (await r.audit()).filter((e) => e.type === 'question').at(-1).savedNotes[0].canvas,
  ).toContain('#1 text')
  const items = await art(r, updated)
  expect(items).toMatchObject([
    { text: 'Amplitude' },
    first[1],
    first[2],
    { type: 'pen' },
    { text: 'Peak' },
  ])
  expect(items[3]).not.toEqual(first[3])
  await r.ask('Break the drawing')
  expect(await r.marks(book.id)).toEqual([updated])
  expect((await r.audit()).at(-1).success).toBe(false)
  await picture(r, 'paste', '.chat-pane')
  await expect(r.page.locator('.chat-pane img').last()).toBeVisible()
  await r.ask('Use the supplied picture')
  const [withPhoto] = await r.marks(book.id)
  const photo = (await art(r, withPhoto)).at(-1)
  expect(photo).toMatchObject({ type: 'image', width: 200, x: 610 })
  await r.ask('Crop the supplied picture')
  const [trimmed] = await r.marks(book.id)
  expect(trimmed.id).toBe(withPhoto.id)
  expect(await art(r, trimmed)).toEqual([
    ...items,
    {
      ...photo,
      x: 650,
      width: 160,
      height: 81.7,
      crop: { left: 0.2, top: 0, right: 1, bottom: 0.7 },
    },
  ])
  await r.button('Add a reference').click()
  await r.page.locator('.add-context > button').filter({ hasText: 'Notes & bookmarks' }).click()
  await r.page.locator('.attach-marks button').first().click()
  await r.ask('Explain this note')
  const question = (await r.audit()).filter((e) => e.type === 'question').at(-1)
  expect(question.images).toBeGreaterThan(0)
  expect(question.savedNotes[0].canvas).toContain('#6 image [650,120,160,82] crop')
  expect(question.references.some((c: { text: string }) => c.text.includes('Amplitude'))).toBe(true)
  expect(JSON.stringify(question)).not.toContain('base64')
})
