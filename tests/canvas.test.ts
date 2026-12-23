import { describe, expect, it } from 'vitest'
import {
  canvasEdits,
  checkCanvas,
  cropPicture,
  fullImage,
  maxItems,
  type Picture,
  type Stroke,
} from '../src/shared/canvas'
import { compilePlot, samplePlot } from '../src/shared/plot'
import { paperInk, inkColor } from '../src/renderer/canvas/paint'
import { trimPictures } from '../src/renderer/canvas/document'
import {
  boxFor,
  cropEdge,
  cropHandles,
  extent,
  fitView,
  hit,
  moveBy,
  scaled,
  screenToPage,
  segmentEnd,
  strokePath,
  zoomAt,
} from '../src/renderer/canvas/geometry'

describe('canvas function plots', () => {
  it('handles normal textbook notation and precedence', () => {
    for (const [text, x, y] of [
      ['y = -2x² + 3x - 1', 3, -10],
      ['-x^2', -3, -9],
      ['(-x)^2', -3, 9],
      ['2^-3', 1, 0.125],
      ['(x-1)(x+1)', 4, 15],
      ['2^3^2', 0, 512],
      ['2sin(π x / 2)', 1, 2],
      ['√(abs(x))', -9, 3],
      ['sin(x)^2 + cos(x)^2', 0.7, 1],
      ['x⁻²', 2, 0.25],
      ['exp(ln(x))+log10(x)', 10, 11],
      ['2e-2 × x', 5, 0.1],
    ] as const)
      expect(compilePlot(text)(x), text).toBeCloseTo(y)
  })
  it('does not interpret scripts or unsupported syntax and bounds work before evaluating', () => {
    for (const invalid of [
      '',
      'Math.sin(x)',
      'foo(x)',
      'constructor',
      '2 3',
      'x;1',
      'x=4',
      'x.y',
      'sin x',
      'x+',
      '1.2.3',
      'sin(2x',
      'x^'.repeat(65) + 'x',
      '1e9999',
      '('.repeat(150),
    ]) {
      expect(() => compilePlot(invalid), invalid).toThrow()
    }
    expect(() => samplePlot('x', 1, -1)).toThrow()
    expect(() => samplePlot('1/0', -1, 1)).toThrow()
    expect(() => samplePlot('sqrt(x)', -3, -1)).toThrow()
  })
  it('shows narrow finite peaks and very steep endpoints without clipping them', () => {
    for (const expression of ['exp(-100x²)', 'exp(2x)', 'x^20', '2-exp(-40*x^2)', '1/(x²+0.001)']) {
      const graph = samplePlot(expression, -6, 6)
      expect(graph.high, expression).toBeGreaterThan(Math.max(...graph.values))
      expect(graph.low, expression).toBeLessThan(Math.min(...graph.values))
    }
    expect(samplePlot('exp(-100x²)', -6, 6).high).toBeGreaterThan(1)
    for (const expression of ['1/x', '1/(x-0.023)', 'tan(x)', '1/(x-0.124)^2']) {
      const graph = samplePlot(expression, -6, 6)
      expect(graph.high, expression).toBeLessThan(50)
      expect(graph.low, expression).toBeGreaterThan(-50)
    }
  })
  it('keeps constant lines, partial domains and poles visible without inventing a value at zero', () => {
    const constant = samplePlot('5', 0, 10)
    expect(constant.high).toBeGreaterThan(5)
    expect(constant.low).toBeLessThan(5)
    const reciprocal = samplePlot('1/x', -4, 4)
    expect(reciprocal.values[320]).toBeNaN()
    expect(reciprocal.high).toBeLessThan(50)
    expect(reciprocal.low).toBeGreaterThan(-50)
    const half = samplePlot('sqrt(x)', -5, 5)
    expect(half.values[0]).toBeNaN()
    expect(half.values.at(-1)).toBeCloseTo(Math.sqrt(5))
  })
})

describe('lines and arrows', () => {
  const arrow: Stroke = { type: 'arrow', points: [0, 0, 80, 0], size: 4, color: 'blue' }
  it('snaps about the fixed endpoint in all eight directions or draws at the exact angle', () => {
    const start = { x: 2, y: -3 }
    expect(segmentEnd(start, { x: 7, y: -7 }, false)).toEqual({ x: 7, y: -7 })
    expect(segmentEnd({ x: 0, y: 0 }, { x: 12, y: -10.5 }, true)).toEqual({ x: 11.3, y: -11.3 })
    for (const sx of [-1, 1]) {
      for (const sy of [-1, 1]) {
        expect(segmentEnd(start, { x: 2 + sx * 40, y: -3 + sy * 5 }, true)).toEqual({
          x: 2 + sx * 40,
          y: -3,
        })
        expect(segmentEnd(start, { x: 2 + sx * 6, y: -3 + sy * 30 }, true)).toEqual({
          x: 2,
          y: -3 + sy * 30,
        })
        expect(segmentEnd(start, { x: 2 + sx * 22, y: -3 + sy * 16 }, true)).toEqual({
          x: 2 + sx * 19,
          y: -3 + sy * 19,
        })
      }
    }
  })
  it('includes both arrowhead wings in hit tests and bounds without changing the saved endpoints', () => {
    const line: Stroke = { ...arrow, type: 'line' }
    expect(boxFor(line)).toEqual({ x: -2, y: -2, width: 84, height: 4 })
    expect(boxFor(arrow)).toEqual({ x: -2, y: -12.5, width: 84, height: 25 })
    for (const y of [-10.5, 10.5]) {
      expect(hit(arrow, { x: 59, y }, 0)).toBe(true)
      expect(hit(line, { x: 59, y }, 0)).toBe(false)
      expect(hit(arrow, { x: 20, y }, 0)).toBe(false)
    }
    expect(hit(arrow, { x: 40, y: 1.9 }, 0)).toBe(true)
    expect(moveBy(arrow, 5, -12)).toMatchObject({ points: [5, -12, 85, -12] })
    expect(arrow.points).toEqual([0, 0, 80, 0])
  })
  it('keeps the head at the second endpoint, including very short or reversed arrows', () => {
    for (const [x, y] of [
      [-80, 0],
      [0, -80],
      [12, 5],
      [-2, 1],
      [1, -3],
      [-9, -15],
    ]) {
      const shape = { ...arrow, points: [0, 0, x, y] }
      const path = strokePath(shape)
      const length = Math.hypot(x, y)
      for (const i of [4, 8]) {
        const along = (path[i] * x + path[i + 1] * y) / length
        expect(along).toBeGreaterThan(length / 2)
        expect(along).toBeLessThan(length)
        expect(hit(shape, { x: path[i], y: path[i + 1] }, 0)).toBe(true)
      }
    }
  })
  it('validates exactly two distinct endpoints on both agent and reader writes', () => {
    for (const type of ['line', 'arrow'] as const) {
      const points = [80, 0, -4.5, 90]
      expect(canvasEdits([{ type, points }], false, [])).toEqual([
        { type, points, size: 3, color: 'ink' },
      ])
      for (const invalid of [
        [],
        [1, 2],
        [5, 5, 5, 5],
        [0, 0, 1, 1, 2, 2],
        [0, 0, NaN, 1],
        [1, 0, 0, 100001],
      ]) {
        const object = { ...arrow, type, points: invalid }
        expect(() => checkCanvas([object])).toThrow()
        expect(() => canvasEdits([object], false, [])).toThrow()
      }
    }
  })
})

describe('image crops', () => {
  const picture: Picture = {
    type: 'image',
    src: 'data:image/png;base64,abc',
    x: -40,
    y: 80,
    width: 400,
    height: 200,
  }
  it('trims all four edges in place and leaves only visible pixels selectable', () => {
    const left = cropEdge(picture, 'left', 100)
    const top = cropEdge(left, 'top', 20)
    const right = cropEdge(top, 'right', -40)
    const result = cropEdge(right, 'bottom', -50)
    expect(result).toEqual({
      ...picture,
      x: 60,
      y: 100,
      width: 260,
      height: 130,
      crop: { left: 0.25, top: 0.1, right: 0.9, bottom: 0.75 },
    })
    expect(extent([result])).toEqual({ x: 60, y: 100, width: 260, height: 130 })
    expect(hit(result, { x: 59, y: 120 }, 0)).toBe(false)
    expect(hit(result, { x: 61, y: 120 }, 0)).toBe(true)
    expect(cropHandles(result, 2)).toContainEqual({ edge: 'bottom', x: 190, y: 233 })
    expect(cropPicture(result, fullImage)).toEqual(picture)
    expect(picture.crop).toBeUndefined()
  })

  it('can reveal the source again after moving and resizing, and clamps overdraw', () => {
    expect(cropEdge(picture, 'bottom', 100)).toBe(picture)
    const trimmed = cropEdge(picture, 'left', 900)
    expect(trimmed).toMatchObject({ x: 336, width: 24 })
    const scaledUp = scaled(moveBy(trimmed, 10, 5), 2)
    if (scaledUp.type !== 'image') throw Error('Expected an image')
    expect(scaledUp.crop).toEqual(trimmed.crop)
    expect(cropEdge(scaledUp, 'left', -1000)).toEqual({
      ...picture,
      x: -406,
      y: 85,
      width: 800,
      height: 400,
    })
    const large = cropEdge({ ...trimmed, width: 8000 }, 'left', -500)
    expect(large.width).toBe(8192)
    expect(cropEdge(large, 'left', -20)).toBe(large)
    checkCanvas([large])
  })

  it('keeps fractional edges valid after repeated cropping and enlargement', () => {
    const zoomed = { ...picture, crop: { ...fullImage, left: 0.00008, right: 0.001 } }
    const sliver = cropEdge(zoomed, 'right', -500)
    checkCanvas([sliver])
    expect(cropEdge(sliver, 'right', -50)).toBe(sliver)
    expect(cropEdge({ ...picture, x: 99980 }, 'left', 100)).toMatchObject({
      x: 100000,
      width: 380,
    })
  })

  it('validates source edges on saved images and Codex edits', () => {
    const crop = { ...fullImage, bottom: 0.5 }
    const edit = { type: 'crop', item: 1, crop }
    const insert = { type: 'image', reference: 1, x: 0, y: 0, crop }
    expect(canvasEdits([edit], true, [])).toEqual([edit])
    expect(canvasEdits([insert], false, [true])).toMatchObject([insert])
    expect(() => canvasEdits([edit], false, [])).toThrow()
    expect(() => canvasEdits([{ type: 'crop', crop }], true, [])).toThrow()
    expect(() => canvasEdits([{ type: 'crop', item: 1 }], true, [])).toThrow()
    for (const invalid of [
      null,
      [],
      {},
      { ...crop, extra: true },
      { ...crop, top: -1 },
      { ...crop, right: 1.1 },
      { ...crop, left: NaN },
      { ...crop, right: '1' },
      { ...crop, bottom: Infinity },
      { ...crop, top: 0.5 },
      { ...crop, left: 0.9, right: 0.1 },
    ]) {
      expect(() => checkCanvas([{ ...picture, crop: invalid } as Picture])).toThrow()
      expect(() => canvasEdits([{ ...edit, crop: invalid }], true, [])).toThrow()
      expect(() => canvasEdits([{ ...insert, crop: invalid }], false, [true])).toThrow()
    }
  })
})

describe('canvas objects', () => {
  it('retains explicit contrast on photos and keeps ink legible on either paper', () => {
    expect(paperInk('white', false, true)).toBe('#ffffff')
    expect(paperInk('black', true, true)).toBe(inkColor('black', false))
    expect(paperInk('black', true)).toBe(inkColor('ink', true))
    expect(paperInk('white', false)).toBe(inkColor('ink', false))
    expect(paperInk('blue', true)).toBe(inkColor('blue', true))
  })
  it('bounds decoded photos without breaking retained undo steps', () => {
    const pictures = Array.from({ length: 28 }, (_, i) => ({
      type: 'image' as const,
      src: 'data:image/webp;base64,abc' + i,
      x: 0,
      y: 0,
      width: 22,
      height: 20,
    }))
    const cache = new Map(pictures.map((p) => [p.src, {} as HTMLImageElement]))
    const history = pictures.slice(0, -2).map((p) => [p])
    const now = pictures.at(-1)!
    trimPictures([now], history, cache)
    expect(cache.size).toBeLessThan(pictures.length)
    expect(cache.has(pictures.at(-2)!.src)).toBe(false)
    expect(cache.has(now.src)).toBe(true)
    expect(history.length).toBeGreaterThan(0)
    for (const [image] of history) expect(cache.has(image.src)).toBe(true)
    expect(() => checkCanvas(pictures)).toThrow('16 images')
  })
  const path: Stroke = { type: 'pen', points: [-4, 0, 10, 10, 30, 40], color: 'ink', size: 4 }
  it('hits a stroke and a single dot without selecting the space around them', () => {
    expect(hit(path, { x: 20, y: 25 }, 0)).toBe(true)
    expect(hit(path, { x: 0, y: 33 }, 0)).toBe(false)
    expect(hit({ ...path, points: [5, 5] }, { x: 6, y: 6 }, 0)).toBe(true)
    expect(boxFor(path)).toEqual({ x: -6, y: -2, width: 38, height: 44 })
    const moved = moveBy(path, 100, 30)
    expect(boxFor(moved)).toEqual({ x: 94, y: 28, width: 38, height: 44 })
    expect(extent([path, moved])).toEqual({ x: -6, y: -2, width: 138, height: 74 })
    expect(boxFor(scaled(path, 2))).toMatchObject({ width: 76, height: 88 })
    expect(path.points[0]).toBe(-4)
  })
  it('keeps the point under the cursor fixed across a zoom and fits content off the initial sheet', () => {
    const at = { x: 212, y: 134 }
    const view = fitView([moveBy(path, -700, 900)], 840, 520)
    const before = screenToPage(at, view)
    const after = screenToPage(at, zoomAt(view, at, 2.4))
    expect(after.x).toBeCloseTo(before.x)
    expect(after.y).toBeCloseTo(before.y)
    expect(before.x).toBeLessThan(-600)
  })
  it('uses the same bounds for manual and agent drawing tools', () => {
    const items = canvasEdits(
      [
        { type: 'text', x: 10, y: 15, text: 'Wave' },
        { type: 'plot', x: 40, y: 20, expression: 'sin(x)' },
        { type: 'highlighter', points: [10, 24, 80, 24] },
        { type: 'image', reference: 1, x: 80, y: 220 },
      ],
      false,
      [true],
    )
    expect(items).toMatchObject([
      { type: 'text', size: 24 },
      { type: 'plot', from: -5, to: 5 },
      { type: 'highlighter', color: 'yellow' },
      { type: 'image', reference: 1 },
    ])
    for (const invalid of [
      { ...path, points: [0, 1, 2] },
      { ...path, points: [0, NaN] },
      { ...path, points: [1, Infinity] },
      { ...path, color: 'unknown' },
      { ...path, size: -1 },
      { ...path, points: Array(8194).fill(0) },
      { type: 'image', x: 0, y: 0, src: 'file:///tmp/a' },
      { type: 'image', reference: 2, x: 0, y: 0 },
      { type: 'plot', expression: 'fetch(x)', x: 0, y: 0 },
      { type: 'plot', expression: 'x', width: -1, x: 0, y: 0 },
      { type: 'text', text: '', x: 0, y: 0 },
      { type: 'text', text: 'x'.repeat(2001), x: 0, y: 0 },
      { type: 'move', item: 2, x: 0, y: 0 },
      { type: 'remove', item: 1 },
    ])
      expect(() => canvasEdits([invalid], false, [true])).toThrow()
    expect(() => canvasEdits(Array(65).fill(path), false, [])).toThrow()
    expect(() => checkCanvas(Array(maxItems + 1).fill(path))).toThrow()
    expect(() =>
      checkCanvas([
        { type: 'image', src: 'https://example.org/a.png', height: 25, width: 20, x: 0, y: 0 },
      ]),
    ).toThrow()
  })
  it('requires an unambiguous original object number for replacements and moves', () => {
    const move = { type: 'move', item: 2, x: -2, y: 14 }
    expect(canvasEdits([move, { type: 'remove', item: 1 }], true, [])).toEqual([
      move,
      { type: 'remove', item: 1 },
    ])
    expect(() => canvasEdits([move, { ...path, item: 2 }], true, [])).toThrow()
    expect(() => canvasEdits([{ type: 'remove' }], true, [])).toThrow()
  })
})
