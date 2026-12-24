import { describe, expect, it } from 'vitest'
import { fullImage } from '../src/shared/geometry'
import { facingCrop, paperBounds, protectMargins } from '../src/renderer/reader/pdfMargins'

function scan() {
  const width = 500,
    height = 700
  const data = new Uint8ClampedArray(width * height * 4).fill(255)
  function ink(x: number, y: number, w: number, h: number, shade = 0) {
    for (let row = y; row < y + h; row++) {
      for (let col = x; col < x + w; col++) data[4 * (row * width + col)] = shade
    }
  }
  function body(offset = 0) {
    for (let y = 90; y < 610; y += 14) ink(65 + offset, y, 370, 5)
  }
  return { data, width, height, ink, body }
}

describe('PDF paper bounds', () => {
  it('keeps faint marginalia, a page number and an isolated equation label inside a gutter', () => {
    const p = scan()
    p.body()
    p.ink(26, 150, 2, 4, 235)
    p.ink(400, 40, 10, 7)
    p.ink(455, 590, 12, 8)
    const b = paperBounds(p)
    expect(b.x).toBeGreaterThan(0)
    expect(b.x).toBeLessThan(26 / p.width - 0.015)
    expect(b.x + b.w).toBeGreaterThan(467 / p.width + 0.015)
    expect(b.y).toBeLessThan(40 / p.height - 0.015)
    expect(b.h).toBeLessThan(1)
  })
  it('uses the same scale for mirrored pages and small shifts in a scan', () => {
    const bounds = [-12, 0, 13].map((shift) => {
      const p = scan()
      p.body(shift)
      p.ink(65 + shift, 615, 373, 2)
      return paperBounds(p)
    })
    expect(bounds[0].w).toBeLessThan(0.85)
    for (const b of bounds) expect(b.w).toBe(bounds[0].w)
    expect(bounds[2].x - bounds[0].x).toBeCloseTo(25 / 500, 5)
  })
  it('stays at an adjacent scale across a rounding boundary only while the ink fits', () => {
    const p = scan()
    p.body()
    p.ink(65, 200, 393, 4)
    const previous = paperBounds(p)
    p.ink(65, 200, 396, 4)
    expect(paperBounds(p).w).toBeGreaterThan(previous.w)
    expect(paperBounds(p, previous).w).toBe(previous.w)
    p.ink(65, 200, 422, 4)
    expect(paperBounds(p, previous).w).toBeGreaterThan(previous.w)
  })
  it('expands both facing windows to the wider and taller bounds without cutting into either', () => {
    const a = { x: 0.1, y: 0.02, w: 0.76, h: 0.94 }
    const b = { x: 0.03, y: 0.1, w: 0.88, h: 0.82 }
    const first = facingCrop(a, b)
    const second = facingCrop(b, a)
    expect(first.w).toBe(second.w)
    expect(first.h).toBe(second.h)
    expect(protectMargins(first, [a])).toEqual(first)
    expect(protectMargins(second, [b])).toEqual(second)
    expect(facingCrop(fullImage, a)).toEqual(fullImage)
  })
  it('leaves blank, sparse, low-contrast and edge-to-edge pages intact', () => {
    const p = scan()
    expect(paperBounds(p)).toEqual(fullImage)
    p.ink(120, 120, 15, 5)
    expect(paperBounds(p)).toEqual(fullImage)
    p.ink(70, 90, 350, 520, 215)
    expect(paperBounds(p)).toEqual(fullImage)
    p.body()
    p.ink(499, 253, 1, 1)
    expect(paperBounds(p)).toEqual(fullImage)
  })
  it('does not crop through an invisible link or an annotation in the margin', () => {
    const p = scan()
    p.body()
    const b = paperBounds(p)
    expect(protectMargins(b, [{ x: 0.01, y: 0.3, w: 0.08, h: 0.02 }])).toEqual(fullImage)
    expect(protectMargins(b, [{ x: 0.4, y: 0.3, w: 0.08, h: 0.02 }])).toEqual(b)
  })
})
