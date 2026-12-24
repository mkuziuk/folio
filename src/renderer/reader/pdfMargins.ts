import { fullImage } from '../../shared/geometry'
import { clamp, type Box } from '../../shared/model'

// Round the amount removed down, independently of the position of the binding.
// Mirrored margins and small registration differences then use the same scale.
function trimmedAxis(start: number, end: number, previous?: number) {
  const gutter = 0.016
  const step = 0.06
  const blank = 1 - (end - start)
  let remove = clamp(Math.floor((blank - 2 * gutter) / step) * step, 0, 0.3)
  // Small variations near a step boundary shouldn't alternate between zoom
  // levels. Reuse an adjacent scale only if there's still room on both sides.
  if (previous && previous < 1) {
    const padding = (previous - (end - start)) / 2
    if (padding >= 0.012 && padding <= 0.055) remove = 1 - previous
  }
  return [clamp((start + end - 1 + remove) / 2, 0, remove), 1 - remove]
}

/** Return a window in unrotated, normalized source coordinates. Only discard
 * near-white paper. Even a small separate island can be an equation number. */
export function paperBounds(
  { data, width, height }: Pick<ImageData, 'data' | 'width' | 'height'>,
  adjacent?: Box,
): Box {
  if (Math.min(width, height) < 160) return fullImage
  let left = width,
    top = height,
    right = 0,
    bottom = 0,
    ink = 0
  for (let y = 0, i = 0; y < height; y++) {
    for (let x = 0; x < width; x++, i += 4) {
      const shade = Math.min(data[i], data[i + 1], data[i + 2])
      if (shade >= 245) continue
      // An edge mark, scan border or shaded paper makes the bounds uncertain.
      if (x < 3 || y < 3 || x >= width - 3 || y >= height - 3) return fullImage
      if (shade < 190) ink++
      left = Math.min(x, left)
      right = Math.max(x + 1, right)
      top = Math.min(y, top)
      bottom = Math.max(y + 1, bottom)
    }
  }
  if (ink < width * height * 0.002 || right - left < width * 0.35 || bottom - top < height * 0.35)
    return fullImage
  const [x, w] = trimmedAxis(left / width, right / width, adjacent?.w)
  const [y, h] = trimmedAxis(top / height, bottom / height, adjacent?.h)
  return w === 1 && h === 1 ? fullImage : { x, y, w, h }
}

// Use the existing PDF render. Never request another page or read a full-size
// retina bitmap back from the GPU. Only the resulting rectangle is cached.
export function measurePaper(canvas: HTMLCanvasElement, adjacent?: Box): Box {
  try {
    const sample = document.createElement('canvas')
    const scale = Math.min(1, 840 / Math.max(canvas.width, canvas.height))
    sample.width = Math.round(canvas.width * scale)
    sample.height = Math.round(canvas.height * scale)
    const { width, height } = sample
    const ctx = sample.getContext('2d', { alpha: false, willReadFrequently: true })
    if (!ctx) return fullImage
    ctx.imageSmoothingQuality = 'high'
    ctx.drawImage(canvas, 0, 0, width, height)
    return paperBounds(ctx.getImageData(0, 0, width, height), adjacent)
  } catch {
    return fullImage
  }
}

// Give facing leaves the same scale without ever reducing either window.
export function facingCrop(crop: Box, other: Box) {
  if (crop === fullImage || other === fullImage) return crop
  const w = Math.max(crop.w, other.w)
  const h = Math.max(crop.h, other.h)
  return {
    x: clamp(crop.x - (w - crop.w) / 2, 0, 1 - w),
    y: clamp(crop.y - (h - crop.h) / 2, 0, 1 - h),
    w,
    h,
  }
}

export function protectMargins(crop: Box, boxes: Box[]): Box {
  for (const { x, y, w, h } of boxes) {
    if (!(x >= crop.x && y >= crop.y && x + w <= crop.x + crop.w && y + h <= crop.y + crop.h))
      return fullImage
  }
  return crop
}
