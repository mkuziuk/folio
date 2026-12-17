import type { Box } from './model'

// Stored rectangles always use the source page, independent of the current
// view. All turns are clockwise and are limited to multiples of 90 degrees.
export function quarterTurn(degrees: number) {
  return (((Math.round(degrees / 90) % 4) + 4) % 4) * 90
}
export function rotatedSize(
  { width, height }: { width: number; height: number },
  rotation: number,
) {
  return rotation % 180 ? { width: height, height: width } : { width, height }
}
export function rotateBox(box: Box, rotation: number): Box {
  const { x, y, w, h } = box
  switch (quarterTurn(rotation)) {
    case 90:
      return { ...box, x: 1 - y - h, y: x, w: h, h: w }
    case 180:
      return { ...box, x: 1 - x - w, y: 1 - y - h }
    case 270:
      return { ...box, x: y, y: 1 - x - w, w: h, h: w }
    default:
      return box
  }
}

// A normalized source rectangle keeps the same detail centered when the
// window resizes and allows an exact crop without taking a screen capture.
export const fullImage: Box = { x: 0, y: 0, w: 1, h: 1 }
export function moveImage(view: Box, dx: number, dy: number): Box {
  return {
    ...view,
    x: Math.max(0, Math.min(1 - view.w, view.x - dx * view.w)),
    y: Math.max(0, Math.min(1 - view.h, view.y - dy * view.h)),
  }
}
export function zoomImage(view: Box, factor: number, pivotX = 0.5, pivotY = 0.5): Box {
  const side = Math.max(1 / 8, Math.min(1, view.w / factor))
  return moveImage(
    {
      w: side,
      h: side,
      x: view.x + pivotX * (view.w - side),
      y: view.y + pivotY * (view.h - side),
    },
    0,
    0,
  )
}
