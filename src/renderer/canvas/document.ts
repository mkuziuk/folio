import {
  checkCanvas,
  cropPicture,
  isSegment,
  maxImageLength,
  maxImages,
  rasterImage,
  type CanvasEdit,
  type CanvasItem,
  type CanvasNote,
  type Picture,
  type Point,
} from '../../shared/canvas'
import type { Mark } from '../../shared/model'
import { loadImage } from '../books/media'
import { boxFor, extent, moveBy, rounded } from './geometry'
import { darkPaper, paint, type Pictures } from './paint'

export async function readCanvas(mark: Mark) {
  if (!mark.canvas) return []
  const items =
    mark.canvas.items ?? (await window.rillo.getCanvas(mark.bookId, mark.id, mark.canvas.key))
  checkCanvas(items)
  return items
}

export async function picturesFor(items: CanvasItem[], cache: Pictures = new Map()) {
  const sources = new Set(items.flatMap((item) => (item.type === 'image' ? [item.src] : [])))
  const result: Pictures = new Map()
  await Promise.all(
    Array.from(sources, async (src) => {
      if (!rasterImage(src)) throw new Error('Could not read the image in this note.')
      result.set(src, cache.get(src) ?? (await loadImage(src)))
    }),
  )
  return result
}

// A compressed photo can occupy several MB when decoded. Keep only the
// bitmaps needed by this draft and a bounded, contiguous undo history.
export function trimPictures(items: CanvasItem[], undo: CanvasItem[][], pictures: Pictures) {
  if (!pictures.size) return
  const keep = new Set<string>()
  for (let i = undo.length; i >= 0; i--) {
    const scene = i === undo.length ? items : undo[i]
    const added = new Set(
      scene.flatMap((item) => (item.type === 'image' && !keep.has(item.src) ? [item.src] : [])),
    )
    if (keep.size + added.size > maxImages + 4) {
      undo.splice(0, i + 1)
      break
    }
    for (const src of added) keep.add(src)
    if (keep.size >= pictures.size && [...pictures.keys()].every((src) => keep.has(src))) return
  }
  for (const src of pictures.keys()) if (!keep.has(src)) pictures.delete(src)
}

function artworkUrl(canvas: HTMLCanvasElement, quality: number) {
  let url = canvas.toDataURL('image/webp', quality)
  if (url.length <= maxImageLength) return url
  if (url.startsWith('data:image/webp')) return canvas.toDataURL('image/webp', 0.72)

  // Browsers without a WebP encoder return PNG and ignore quality. Scale
  // from the original so large photos fit and transparent diagrams stay clear.
  const smaller = document.createElement('canvas')
  let scale = 1
  while (url.length > maxImageLength) {
    scale *= 0.9 * Math.sqrt(maxImageLength / url.length)
    smaller.width = Math.max(1, Math.round(canvas.width * scale))
    smaller.height = Math.max(1, Math.round(canvas.height * scale))
    const ctx = smaller.getContext('2d')!
    ctx.imageSmoothingQuality = 'high'
    ctx.drawImage(canvas, 0, 0, smaller.width, smaller.height)
    url = smaller.toDataURL()
  }
  smaller.width = 0
  return url
}

export async function pictureFrom(
  source: File | string,
  point: Point,
  width?: number,
): Promise<Picture> {
  const error = 'Choose a PNG, JPEG, GIF, AVIF or WebP image up to 24 MB.'
  if (typeof source === 'string') {
    if (!/^(data:image\/(?:jpeg|png|webp);base64,|rillo:\/\/app\/media\/)/.test(source))
      throw new Error('Attach a screenshot or image to use it on the canvas.')
  } else if (
    !/^image\/(?:png|jpeg|gif|webp|avif)$/i.test(source.type) ||
    source.size > 24 * 1024 * 1024
  )
    throw new Error(error)
  const img = await loadImage(source).catch(() => {
    throw new Error(error)
  })
  const w = img.naturalWidth,
    h = img.naturalHeight
  const aspect = w / h
  if (aspect < 1 / 100 || aspect > 100) throw new Error('Crop this image before inserting it.')
  const temp = document.createElement('canvas')
  const ratio = Math.min(1, 1800 / Math.max(w, h))
  temp.width = Math.max(1, Math.round(w * ratio))
  temp.height = Math.max(1, Math.round(h * ratio))
  const ctx = temp.getContext('2d')!
  ctx.imageSmoothingQuality = 'high'
  ctx.drawImage(img, 0, 0, temp.width, temp.height)
  const src = artworkUrl(temp, 0.93)
  temp.width = 0
  if (!rasterImage(src)) throw new Error('Choose a smaller image.')
  const displayWidth = width ?? Math.max(24, 24 * aspect, Math.min(w, 440, 320 * aspect))
  const displayHeight = displayWidth / aspect
  return {
    type: 'image',
    src,
    width: rounded(displayWidth),
    height: rounded(displayHeight),
    x: rounded(point.x - (width ? 0 : displayWidth / 2)),
    y: rounded(point.y - (width ? 0 : displayHeight / 2)),
  }
}

// Fit just the artwork. Toolbar, handles, screen zoom and the dot grid are editor-only.
export function previewOf(items: CanvasItem[], pictures: Pictures, dark = darkPaper()): string {
  const b = extent(items)
  const pad = Math.max(18, Math.max(b.width, b.height) * 0.043)
  const width = Math.max(320, b.width + pad * 2),
    height = Math.max(110, b.height + pad * 2)
  const ratio = Math.min(2.5, 1440 / Math.max(width, height))
  const canvas = document.createElement('canvas')
  canvas.width = Math.ceil(width * ratio)
  canvas.height = Math.ceil(height * ratio)
  const ctx = canvas.getContext('2d', { alpha: false })!
  ctx.fillStyle = dark ? '#222220' : '#fdfcf9'
  ctx.fillRect(0, 0, canvas.width, canvas.height)
  ctx.scale(ratio, ratio)
  ctx.translate((width - b.width) / 2 - b.x, (height - b.height) / 2 - b.y)
  paint(ctx, items, pictures, dark)
  const preview = artworkUrl(canvas, 0.94)
  canvas.width = 0
  if (!rasterImage(preview)) throw new Error('The rendered canvas is too large.')
  return preview
}

export async function canvasNote(
  items: CanvasItem[],
  cache?: Pictures,
): Promise<CanvasNote | undefined> {
  if (!items.length) return undefined
  checkCanvas(items)
  const pictures = await picturesFor(items, cache)
  if (cache) {
    cache.clear()
    for (const [source, image] of pictures) cache.set(source, image)
  }
  const preview = previewOf(items, pictures)
  const labels: string[] = []
  const parts: string[] = []
  for (const [i, item] of items.entries()) {
    const { x, y, width, height } = boxFor(item)
    const box = [x, y, width, height].map(Math.round).join(',')
    const title =
      item.type === 'text'
        ? item.text
        : item.type === 'plot'
          ? 'y = ' + item.expression.replace(/^\s*y\s*=\s*/i, '')
          : ''
    if (title) labels.push(title)
    parts.push(
      '#' +
        (i + 1) +
        ' ' +
        item.type +
        ' [' +
        box +
        ']' +
        ('color' in item ? ' ' + item.color : '') +
        ('size' in item ? ' size ' + item.size : '') +
        (isSegment(item) ? ' points [' + item.points.join(',') + ']' : '') +
        (item.type === 'image' && item.crop ? ' crop ' + JSON.stringify(item.crop) : '') +
        (title ? ' ' + title : '') +
        (item.type === 'plot' ? ' for x in [' + item.from + ',' + item.to + ']' : ''),
    )
  }
  return {
    key: crypto.randomUUID(),
    items,
    preview,
    label: labels.join(' · ').slice(0, 2000) || (pictures.size ? 'Image' : 'Drawing'),
    description: ('Canvas items [x,y,width,height]\n' + parts.join('\n')).slice(0, 12000),
  }
}

/** All targets refer to the layout as it was sent, so a deletion never shifts
 * the number of a subsequent edit. A failed operation leaves the old note intact. */
export async function applyCanvas(
  edits: CanvasEdit[],
  initial: CanvasItem[],
  images: (string | undefined)[],
) {
  const next = new Map<number, CanvasItem | undefined>(initial.map((item, i) => [i, item]))
  for (const edit of edits) {
    const { item, ...change } = edit
    const index = item !== undefined ? item - 1 : next.size
    const original = initial[index]
    if (item !== undefined && !original)
      throw new Error('Choose an item number from the existing canvas.')
    if (change.type === 'remove') next.set(index, undefined)
    else if (change.type === 'move') {
      const box = boxFor(original)
      next.set(index, moveBy(original, change.x - box.x, change.y - box.y))
    } else if (change.type === 'crop') {
      if (original?.type !== 'image') throw new Error('Choose an existing image to crop.')
      next.set(index, cropPicture(original, change.crop))
    } else if (change.type === 'image') {
      const source = images[change.reference - 1]
      if (!source) throw new Error('Attach the image to the question first.')
      const picture = await pictureFrom(source, change, change.width)
      next.set(index, change.crop ? cropPicture(picture, change.crop) : picture)
    } else next.set(index, change)
  }
  return canvasNote([...next.values()].filter((item): item is CanvasItem => !!item))
}
