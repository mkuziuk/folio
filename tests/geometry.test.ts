import { describe, it, expect } from 'vitest'
import {
  fullImage,
  moveImage,
  zoomImage,
  quarterTurn,
  rotateBox,
  rotatedSize,
} from '../src/shared/geometry'

describe('page coordinates', () => {
  it('rotates a rectangle clockwise and preserves the page', () => {
    expect(rotateBox({ page: 2, x: 0.125, y: 0.25, w: 0.5, h: 0.25 }, 90)).toEqual({
      page: 2,
      x: 0.5,
      y: 0.125,
      w: 0.25,
      h: 0.5,
    })
    expect(quarterTurn(-450)).toBe(270)
    expect(quarterTurn(720)).toBe(0)
    expect(rotatedSize({ width: 100, height: 250 }, 270)).toEqual({ width: 250, height: 100 })
  })
  it.each([-270, -180, -90, 0, 90, 180, 270, 360])(
    'restores source coordinates after %i degrees',
    (r) => {
      const box = { x: 0.12, y: 0.21, w: 0.36, h: 0.48 }
      const result = rotateBox(rotateBox(box, r), -r)
      for (const k of ['x', 'y', 'w', 'h'] as const) expect(result[k]).toBeCloseTo(box[k], 10)
    },
  )
})
describe('illustration details', () => {
  it('keeps the point under the pointer stationary through successive zooms', () => {
    const second = zoomImage(zoomImage(fullImage, 2, 0.75, 0.25), 2, 0.75, 0.25)
    expect(second.x + second.w * 0.75).toBeCloseTo(0.75)
    expect(second.y + second.h * 0.25).toBeCloseTo(0.25)
    expect(zoomImage(second, 1 / 6)).toEqual(fullImage)
  })
  it('pans by a screen fraction and clamps the visible source when dragging outside the frame', () => {
    const view = zoomImage(fullImage, 2)
    expect(moveImage(view, 0.25, -0.25)).toEqual({ x: 0.125, y: 0.375, w: 0.5, h: 0.5 })
    expect(moveImage(view, 1, 1)).toEqual({ x: 0, y: 0, w: 0.5, h: 0.5 })
    expect(moveImage(zoomImage(fullImage, 30), -5, -6)).toEqual({
      x: 0.875,
      y: 0.875,
      w: 0.125,
      h: 0.125,
    })
  })
})
