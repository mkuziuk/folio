import { describe, expect, it } from 'vitest'
import { canvasEdits, checkCanvas, maxItems, type Stroke } from '../src/shared/canvas'
import { compilePlot, samplePlot } from '../src/shared/plot'
import { paperInk, inkColor } from '../src/renderer/canvas/paint'
import { trimPictures } from '../src/renderer/canvas/document'
import {
  boxFor,
  extent,
  fitView,
  hit,
  moveBy,
  scaled,
  screenToPage,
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
