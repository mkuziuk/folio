import { describe, expect, it } from 'vitest'
import { inkBounds } from '../src/renderer/reader/pdfMargins'
import { fullImage } from '../src/shared/geometry'

function sheet() {
  const width = 400,
    height = 500
  const data = new Uint8ClampedArray(width * height * 4).fill(255)
  function ink(x: number, y: number, w: number, h: number, color = 0) {
    for (let row = y; row < y + h; row++)
      for (let col = x; col < x + w; col++) data[4 * (row * width + col)] = color
  }
  return { image: { width, height, data } as ImageData, ink }
}

describe('PDF margin detection', () => {
  it('keeps mirrored and slightly shifted pages at the same scale', () => {
    const bounds = [36, 57, 59].map((left, i) => {
      const { image, ink } = sheet()
      ink(left, 50 + i, 304 + i, 400)
      return inkBounds(image, [])
    })
    expect(bounds[0].w).toBeLessThan(0.85)
    for (const box of bounds) {
      expect(box.w).toBe(bounds[0].w)
      expect(box.h).toBe(bounds[0].h)
    }
    expect(bounds[2].x - bounds[0].x).toBeCloseTo(24 / 400)
  })

  it('leaves room for a page number, faint marginalia, a figure and an invisible link', () => {
    const { image, ink } = sheet()
    ink(80, 90, 240, 280)
    ink(350, 30, 8, 8)
    ink(24, 308, 1, 1, 245)
    ink(55, 442, 280, 2)
    const box = inkBounds(image, [{ x: 0.87, y: 0.3, w: 0.08, h: 0.03 }])
    expect(box.x).toBeLessThan(24 / 400)
    expect(box.y).toBeLessThan(30 / 500)
    expect(box.x + box.w).toBeGreaterThan(0.95)
    expect(box.y + box.h).toBeGreaterThan(444 / 500)
    expect(box.w).toBeLessThan(1)
  })

  it('shows the full sheet for blank, sparse, low contrast or edge content', () => {
    const { image, ink } = sheet()
    expect(inkBounds(image, [])).toEqual(fullImage)
    ink(120, 40, 100, 8)
    expect(inkBounds(image, [])).toEqual(fullImage)
    const faint = sheet()
    faint.ink(45, 50, 310, 400, 238)
    expect(inkBounds(faint.image, [])).toEqual(fullImage)
    ink(40, 40, 320, 420)
    expect(inkBounds(image, [{ x: 0, y: 0.1, w: 0.1, h: 0.1 }])).toEqual(fullImage)
    ink(399, 280, 1, 1)
    expect(inkBounds(image, [])).toEqual(fullImage)
  })
})
