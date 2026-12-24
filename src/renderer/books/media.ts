import type { Box, FileInfo, OCRLine } from '../../shared/model'
import { sourceURL } from '../../shared/model'
import { fullImage, quarterTurn, rotatedSize } from '../../shared/geometry'
import type { FixedSource } from './types'

export async function fetchBook(info: FileInfo, signal?: AbortSignal): Promise<File> {
  const response = await fetch(sourceURL(info.id), { signal })
  if (!response.ok) throw new Error('The saved copy is unavailable. Try importing this book again.')
  const blob = await response.blob()
  return new File([blob], info.name.toLowerCase(), { type: blob.type })
}

export async function loadImage(value: Blob | string) {
  const image = new Image()
  const src = typeof value === 'string' ? value : URL.createObjectURL(value)
  try {
    if (
      typeof value === 'string'
        ? /^data:image\/svg\+xml/i.test(value)
        : value.type.startsWith('image/svg+xml')
    )
      image.dataset.vector = 'true'
    image.src = src
    await image.decode()
    if (!image.naturalWidth || !image.naturalHeight) throw new Error('Image has no dimensions.')
    return image
  } finally {
    if (typeof value !== 'string') URL.revokeObjectURL(src)
  }
}
export function resizeImage(
  image: HTMLImageElement | HTMLCanvasElement,
  edge = 1600,
  quality = 0.9,
  background = '#ffffff',
  crop = fullImage,
) {
  const width = image instanceof HTMLImageElement ? image.naturalWidth : image.width
  const height = image instanceof HTMLImageElement ? image.naturalHeight : image.height
  const w = width * crop.w,
    h = height * crop.h
  // SVGs without intrinsic CSS dimensions report a tiny default bitmap.
  // Rasterize directly at the requested size for zooming and visual questions.
  const vector = image instanceof HTMLImageElement && image.dataset.vector === 'true'
  const scale = Math.min(vector ? Infinity : 1, edge / Math.max(w, h))
  const canvas = document.createElement('canvas')
  canvas.width = Math.max(1, Math.round(w * scale))
  canvas.height = Math.max(1, Math.round(h * scale))
  const ctx = canvas.getContext('2d', { alpha: false })!
  ctx.fillStyle = background
  ctx.fillRect(0, 0, canvas.width, canvas.height)
  ctx.imageSmoothingQuality = 'high'
  // Give SVGs with only a viewBox an explicit destination. Their reported
  // natural size is a fallback and cannot be used as a source pixel grid.
  const scaledWidth = canvas.width / crop.w
  const scaledHeight = canvas.height / crop.h
  ctx.drawImage(image, -crop.x * scaledWidth, -crop.y * scaledHeight, scaledWidth, scaledHeight)
  const data = canvas.toDataURL('image/jpeg', quality)
  canvas.width = 0
  return data
}
export async function imageCover(blob?: Blob | null) {
  if (!blob) return
  try {
    return resizeImage(await loadImage(blob), 850, 0.88, '#f8f6f0')
  } catch {
    return
  }
}
function orientCanvas(source: HTMLCanvasElement, rotation: number, crop?: Box) {
  if (!rotation && !crop) return source
  const { x, y, w, h } = crop ?? { x: 0, y: 0, w: 1, h: 1 }
  const width = Math.max(1, Math.round(source.width * w)),
    height = Math.max(1, Math.round(source.height * h))
  const result = document.createElement('canvas')
  Object.assign(result, rotatedSize({ width, height }, rotation))
  const ctx = result.getContext('2d', { alpha: false })!
  ctx.fillStyle = 'white'
  ctx.fillRect(0, 0, result.width, result.height)
  ctx.translate(result.width / 2, result.height / 2)
  ctx.rotate((rotation * Math.PI) / 180)
  ctx.drawImage(
    source,
    x * source.width,
    y * source.height,
    w * source.width,
    h * source.height,
    -width / 2,
    -height / 2,
    width,
    height,
  )
  source.width = 0
  return result
}
export async function fixedCanvas(
  source: FixedSource,
  page: number,
  edge: number,
  rotation: number,
  { crop, signal }: { crop?: Box; signal?: AbortSignal } = {},
) {
  const canvas = document.createElement('canvas')
  const size = await source.size(page)
  signal?.throwIfAborted()
  const density = crop
    ? Math.min(
        edge / Math.max(size.width * crop.w, size.height * crop.h),
        6000 / Math.max(size.width, size.height),
      )
    : edge / Math.max(size.width, size.height)
  await source.draw(page, { canvas, width: size.width * density, dpr: 1, signal })
  signal?.throwIfAborted()
  return orientCanvas(canvas, rotation, crop)
}
export async function fixedImage(
  source: FixedSource,
  page: number,
  edge = 1600,
  rotation = 0,
  crop?: Box,
) {
  const result = await fixedCanvas(source, page, edge, rotation, { crop })
  const data = result.toDataURL('image/jpeg', crop ? 0.95 : 0.9)
  result.width = 0
  return data
}

export function rotationStyle(degrees: number) {
  switch (quarterTurn(degrees)) {
    case 90:
      return 'rotate(90deg) translateY(-100%)'
    case 180:
      return 'rotate(180deg) translate(-100%, -100%)'
    case 270:
      return 'rotate(270deg) translateX(-100%)'
    default:
      return 'none'
  }
}

export function paintTextLines(
  layer: HTMLElement,
  lines: OCRLine[],
  width: number,
  height: number,
) {
  const measure = document.createElement('canvas').getContext('2d')!
  const nodes = lines.map(({ text, box }) => {
    const span = document.createElement('span')
    const size = Math.max(1, box.h * height)
    measure.font = size + 'px Helvetica'
    const scale = (box.w * width) / Math.max(measure.measureText(text).width, 1)
    span.className = 'scan-word'
    span.textContent = text + ' '
    Object.assign(span.style, {
      left: box.x * 100 + '%',
      top: box.y * 100 + '%',
      fontSize: size + 'px',
      transform: 'scaleX(' + scale + ')',
      fontFamily: 'Helvetica',
    })
    return span
  })
  layer.replaceChildren(...nodes)
}
export function safeScale(width: number, height: number, scale: number) {
  return Math.min(scale, 8192 / Math.max(width, height), Math.sqrt(16_777_216 / width / height))
}
