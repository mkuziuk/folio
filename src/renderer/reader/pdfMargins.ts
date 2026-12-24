import { fullImage } from '../../shared/geometry'
import type { Box } from '../../shared/model'

// Round the span outwards, not the two edges independently. Mirrored gutters
// and small registration shifts in scans then produce the same magnification.
const gutter = 1 / 64
function trimAxis(start: number, end: number) {
  const span = Math.max(0.7, Math.ceil((end - start + 2 * gutter) * 32) / 32)
  const offset = Math.max(0, Math.min(1 - span, (start + end - span) / 2))
  return { offset, span }
}

export function inkBounds({ data, width, height }: ImageData, links: Box[]): Box {
  let left = width,
    top = height,
    right = 0,
    bottom = 0,
    ink = 0
  for (let y = 0, i = 0; y < height; y++) {
    for (let x = 0; x < width; x++, i += 4) {
      // Include faint rules and colored marginalia. Never discard an isolated
      // speck as noise: on a noisy border it's safer to show the full page.
      const channel = Math.min(data[i], data[i + 1], data[i + 2])
      if (channel >= 252) continue
      if (channel < 200) ink++
      left = Math.min(left, x)
      top = Math.min(top, y)
      right = Math.max(right, x + 1)
      bottom = Math.max(bottom, y + 1)
    }
  }
  if (ink < width * height * 0.001 || right - left < width * 0.35 || bottom - top < height * 0.35)
    return fullImage
  left /= width
  top /= height
  right /= width
  bottom /= height
  for (const { x, y, w, h } of links) {
    left = Math.min(left, x)
    top = Math.min(top, y)
    right = Math.max(right, x + w)
    bottom = Math.max(bottom, y + h)
  }
  if (Math.min(left, top, 1 - right, 1 - bottom) < gutter) return fullImage
  const x = trimAxis(left, right)
  const y = trimAxis(top, bottom)
  return { x: x.offset, y: y.offset, w: x.span, h: y.span }
}

// Sample only the already rendered, untinted PDF. Bound the readback even at
// maximum zoom and never request an extra page, text layer or OCR pass.
export function pdfMargins(canvas: HTMLCanvasElement, links: Box[]): Box {
  try {
    const scale = Math.min(1, 768 / Math.max(canvas.width, canvas.height))
    const width = Math.round(canvas.width * scale)
    const height = Math.round(canvas.height * scale)
    if (Math.min(width, height) < 160) return fullImage
    const context = new OffscreenCanvas(width, height).getContext('2d', {
      willReadFrequently: true,
    })
    if (!context) return fullImage
    context.imageSmoothingQuality = 'high'
    context.drawImage(canvas, 0, 0, width, height)
    return inkBounds(context.getImageData(0, 0, width, height), links)
  } catch {
    return fullImage
  }
}
