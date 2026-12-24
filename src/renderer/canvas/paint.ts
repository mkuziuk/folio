import {
  fullImage,
  isSegment,
  type CanvasItem,
  type Ink,
  type Picture,
  type Plot,
  type Rect,
  type Stroke,
} from '../../shared/canvas'
import { samplePlot } from '../../shared/plot'
import {
  boxFor,
  cropHandles,
  endpoint,
  extent,
  font,
  inset,
  lineHeight,
  overlaps,
  strokePath,
  type View,
} from './geometry'

type Context = CanvasRenderingContext2D
export type Pictures = Map<string, HTMLImageElement>
function roundedRect(
  ctx: Context,
  x: number,
  y: number,
  width: number,
  height: number,
  radius: number,
) {
  if (ctx.roundRect) ctx.roundRect(x, y, width, height, radius)
  else ctx.rect(x, y, width, height)
}
const colors = {
  ink: ['#302d29', '#f5f2eb'],
  black: ['#262421', '#262421'],
  white: ['#ffffff', '#ffffff'],
  orange: ['#bd5128', '#ff9768'],
  yellow: ['#ac7508', '#ffcf54'],
  green: ['#218164', '#72d8aa'],
  blue: ['#2964b8', '#83bfff'],
  violet: ['#8452b5', '#bf9cff'],
  rose: ['#bf405e', '#fa8da9'],
}
const markers = {
  ink: '#888781',
  black: '#262421',
  white: '#ffffff',
  orange: '#ff9b59',
  yellow: '#ffd232',
  green: '#56d5a5',
  blue: '#62b7ff',
  violet: '#b48aff',
  rose: '#ff86a6',
}
export function darkPaper() {
  const { dark, paper } = document.documentElement.dataset
  return dark === 'true' || paper === 'night' || paper === 'dusk'
}
export function inkColor(color: Ink, dark: boolean, marker = false) {
  return marker ? markers[color] : colors[color][Number(dark)]
}
// White and black are literal on top of photos. A label beside a photo should
// still be legible if the reader switches from paper to night mode.
export function paperInk(color: Ink, dark: boolean, overPhoto = false) {
  const hidden = dark ? color === 'black' : color === 'white'
  return inkColor(hidden && !overPhoto ? 'ink' : color, dark)
}
function traceStroke(ctx: Context, item: Stroke) {
  const points = strokePath(item)
  ctx.lineWidth = item.size
  ctx.lineJoin = ctx.lineCap = 'round'
  ctx.beginPath()
  if (points.length === 2) {
    ctx.arc(points[0], points[1], item.size / 2, 0, Math.PI * 2)
    ctx.fill()
  } else {
    ctx.moveTo(points[0], points[1])
    for (let i = 2; i < points.length - 2; i += 2) {
      const x = points[i],
        y = points[i + 1]
      // Short polylines (e.g. the tip of an arrow) need sharp corners.
      if (points.length <= 12) ctx.lineTo(x, y)
      else ctx.quadraticCurveTo(x, y, (x + points[i + 2]) / 2, (y + points[i + 3]) / 2)
    }
    ctx.lineTo(points.at(-2)!, points.at(-1)!)
    ctx.stroke()
  }
}

function drawInk(ctx: Context, item: Stroke, dark: boolean, overPhoto: boolean) {
  ctx.save()
  ctx.globalAlpha = 1
  ctx.strokeStyle = ctx.fillStyle = paperInk(item.color, dark, overPhoto)
  traceStroke(ctx, item)
  ctx.restore()
}

type Marker = { color: Ink; photo: boolean }
type Mask = Rect & { canvas: HTMLCanvasElement }
// The base can be extended before blending. Previous coverage is already
// visible beneath other items, so it must be subtracted instead.
type Coverage = { base?: Mask; previous?: Mask }
type MarkerItem = Stroke | Picture | Plot

function strokeBounds(strokes: Stroke[]) {
  return strokes.length === 1 ? boxFor(strokes[0]) : extent(strokes)
}

function drawPicture(ctx: Context, item: Picture, img: HTMLImageElement) {
  const { left, top, right, bottom } = item.crop ?? fullImage
  const w = img.naturalWidth,
    h = img.naturalHeight
  ctx.imageSmoothingQuality = 'high'
  ctx.drawImage(
    img,
    left * w,
    top * h,
    (right - left) * w,
    (bottom - top) * h,
    item.x,
    item.y,
    item.width,
    item.height,
  )
}

function drawMask(ctx: Context, mask: Mask, left = 0, top = 0) {
  const { canvas, x, y, width, height } = mask
  ctx.drawImage(canvas, 0, 0, width, height, x - left, y - top, width, height)
}

function maskBounds(ctx: Context, strokes: Stroke[], base?: Mask) {
  if (!strokes.length) return
  const b = strokeBounds(strokes)
  const { a, d, e, f } = ctx.getTransform()
  const x = Math.max(0, Math.min(Math.floor(b.x * a + e), base?.x ?? Infinity))
  const y = Math.max(0, Math.min(Math.floor(b.y * d + f), base?.y ?? Infinity))
  const right = Math.max(Math.ceil((b.x + b.width) * a + e), base ? base.x + base.width : 0)
  const bottom = Math.max(Math.ceil((b.y + b.height) * d + f), base ? base.y + base.height : 0)
  const width = Math.min(ctx.canvas.width, right) - x
  const height = Math.min(ctx.canvas.height, bottom) - y
  if (width > 0 && height > 0) return { x, y, width, height }
}

// Accumulate passes at full strength before applying opacity to their union.
// Reuse two independent surfaces for fresh and previously applied coverage,
// touching only the visible bounds of the strokes.
const masks = new WeakMap<Context, Context>()
const exclusions = new WeakMap<Context, Context>()
function coverage(
  ctx: Context,
  items: MarkerItem[],
  { previous, base, occluders, keep }: Coverage & { occluders?: Pictures; keep?: Mask } = {},
): Mask | undefined {
  const bounds =
    keep ??
    maskBounds(
      ctx,
      items.filter((item) => 'points' in item),
      base,
    )
  if (!bounds) return
  const { x, y, width, height } = bounds
  const { a, d, e, f } = ctx.getTransform()
  const cache = occluders ? exclusions : masks
  let mask = keep ? keep.canvas.getContext('2d')! : cache.get(ctx)
  if (!mask) {
    mask = document.createElement('canvas').getContext('2d')!
    cache.set(ctx, mask)
  }
  const { canvas } = mask
  // Grow in blocks while drawing. Retire a full-board buffer once the
  // next stroke is much smaller to avoid copying it on every color change.
  const w = Math.ceil(width / 128) * 128
  const h = Math.ceil(height / 128) * 128
  const shrink = canvas.width * canvas.height > 8 * w * h
  if (shrink || canvas.width < width) canvas.width = w
  if (shrink || canvas.height < height) canvas.height = h
  mask.save()
  if (!keep) mask.clearRect(0, 0, width, height)
  if (base) drawMask(mask, base, x, y)
  mask.setTransform(a, 0, 0, d, e - x, f - y)
  for (const item of items) {
    if ('points' in item) {
      mask.strokeStyle = mask.fillStyle = markers[item.color]
      traceStroke(mask, item)
    } else {
      // A pasted image or a graph can hide earlier ink. Knock out only the
      // covered pixels so a later highlighter still works over that content.
      const { x, y, width, height } = item
      mask.globalCompositeOperation = 'destination-out'
      if (item.type === 'image') {
        const image = occluders?.get(item.src)
        if (image) drawPicture(mask, item, image)
      } else {
        mask.beginPath()
        roundedRect(mask, x, y, width, height, Math.min(width, height) * 0.05)
        mask.fill()
      }
      mask.globalCompositeOperation = 'source-over'
    }
  }
  if (previous) {
    mask.resetTransform()
    mask.globalCompositeOperation = 'destination-out'
    drawMask(mask, previous, x, y)
  }
  mask.restore()
  return { canvas, x, y, width, height }
}

function blend(ctx: Context, mask: Mask | undefined, dark: boolean, photo: boolean) {
  if (!mask) return
  ctx.save()
  ctx.resetTransform()
  ctx.imageSmoothingQuality = 'high'
  ctx.globalCompositeOperation = photo ? 'source-over' : dark ? 'screen' : 'multiply'
  ctx.globalAlpha = dark ? 0.39 : 0.46
  drawMask(ctx, mask)
  ctx.restore()
}

function ticks(low: number, high: number, count: number) {
  const span = (high - low) / count
  if (!(span > 0) || !Number.isFinite(span)) return []
  const step = 10 ** Math.floor(Math.log10(span))
  const gap = ([1, 2, 2.5, 5, 10].find((n) => n * step >= span) ?? 10) * step
  const first = Math.ceil(low / gap)
  return Array.from({ length: count + 1 }, (_, i) => (first + i) * gap).filter(
    (v) => v >= low && v <= high,
  )
}

const samples = new WeakMap<Plot, ReturnType<typeof samplePlot>>()
function graph(ctx: Context, plot: Plot, dark: boolean) {
  const { x, y, width, height, from, to, expression, color } = plot
  const data = samples.get(plot) ?? samplePlot(expression, from, to)
  samples.set(plot, data)
  const { low, high, values } = data
  ctx.save()
  ctx.translate(x, y)
  ctx.beginPath()
  roundedRect(ctx, 0, 0, width, height, Math.min(width, height) * 0.05)
  ctx.fillStyle = dark ? '#262624' : '#fff'
  ctx.fill()
  ctx.strokeStyle = dark ? '#454440' : '#dedbd4'
  ctx.lineWidth = 1.2
  ctx.stroke()
  ctx.clip()
  const unit = Math.min(width / 360, height / 240)
  const left = 43 * unit,
    top = 46 * unit,
    w = width - 61 * unit,
    h = height - 76 * unit
  const paint = paperInk(color, dark)
  ctx.fillStyle = paint
  ctx.beginPath()
  roundedRect(ctx, 16 * unit, 21 * unit, 18 * unit, 3 * unit, 1.5 * unit)
  ctx.fill()
  ctx.fillStyle = inkColor('ink', dark)
  ctx.font = 'italic ' + 18 * unit + 'px Georgia, serif'
  ctx.textBaseline = 'middle'
  ctx.fillText(
    'y = ' + expression.replace(/^\s*y\s*=\s*/i, ''),
    43 * unit,
    22 * unit,
    width - 60 * unit,
  )
  ctx.font = font(11 * unit)
  ctx.fillStyle = dark ? '#bcbab4' : '#79766e'
  function gridLines(min: number, max: number, vertical: boolean) {
    ctx.textAlign = vertical ? 'center' : 'right'
    for (const tick of ticks(min, max, vertical ? 6 : 5)) {
      const f = (tick - min) / (max - min)
      const x = left + (vertical ? f * w : 0),
        y = top + (vertical ? 0 : (1 - f) * h)
      const label = String(Number(tick.toPrecision(5))).replace(/^-/, '−')
      ctx.beginPath()
      ctx.moveTo(x, y)
      ctx.lineTo(x + (vertical ? 0 : w), y + (vertical ? h : 0))
      ctx.lineWidth = unit * (tick === 0 ? 1.3 : 0.8)
      ctx.strokeStyle = tick === 0 ? (dark ? '#85837b' : '#b0aba3') : dark ? '#41413d' : '#e9e7e1'
      ctx.stroke()
      ctx.fillText(
        label,
        vertical ? x : x - 8 * unit,
        vertical ? y + h + 14 * unit : y,
        (vertical ? 36 : 31) * unit,
      )
    }
  }
  gridLines(from, to, true)
  gridLines(low, high, false)
  ctx.beginPath()
  ctx.rect(left, top, w, h)
  ctx.clip()
  ctx.strokeStyle = paint
  ctx.lineWidth = 2.5 * unit
  ctx.lineJoin = ctx.lineCap = 'round'
  ctx.beginPath()
  let prev = NaN
  for (const [i, value] of values.entries()) {
    const x = left + (i * w) / (values.length - 1)
    const f = (high - value) / (high - low)
    // Break the line across undefined regions and asymptotes, rather than
    // drawing a false vertical from one edge of the graph to the other.
    if (Number.isFinite(f) && Math.abs(f) < 10) {
      if (!Number.isFinite(prev) || Math.abs(f - prev) > 1.1) ctx.moveTo(x, top + f * h)
      else ctx.lineTo(x, top + f * h)
      prev = f
    } else prev = NaN
  }
  ctx.stroke()
  ctx.restore()
}

export function paint(
  ctx: Context,
  items: CanvasItem[],
  pictures: Pictures,
  dark: boolean,
  next?: Marker,
): (Marker & Coverage) | undefined {
  const photos = items.filter((item) => item.type === 'image')
  const overPhoto = (item: CanvasItem) => photos.some((photo) => overlaps(photo, boxFor(item)))
  const highlights = new Map<Ink, MarkerItem[]>()
  // Replaying the same intersecting strokes at every color change costs
  // quadratic time. Keep their coverage up to 4 MiB across all colors.
  const incremental = new Map<Ink, Mask | undefined>()
  let pixelsLeft = 1024 * 1024
  function previousCoverage(color: Ink, area?: Rect) {
    const history = highlights.get(color)
    if (!history) return
    let keep = incremental.get(color)
    const relevant =
      area && !keep ? history.filter((item) => overlaps(area, boxFor(item))) : history
    if (area && relevant.length >= 8 && !incremental.has(color)) {
      const strokes = items.filter(
        (s): s is Stroke => s.type === 'highlighter' && s.color === color,
      )
      const bounds = maskBounds(ctx, strokes)
      if (bounds && bounds.width * bounds.height <= pixelsLeft) {
        const canvas = document.createElement('canvas')
        canvas.width = bounds.width
        canvas.height = bounds.height
        pixelsLeft -= bounds.width * bounds.height
        keep = { ...bounds, canvas }
      }
      incremental.set(color, keep)
    }
    if (!keep) return coverage(ctx, relevant, { occluders: pictures })
    // Once cached, only the newly added strokes and occluders need tracing.
    coverage(ctx, history, { occluders: pictures, keep })
    history.length = 0
    return keep
  }
  const groups: (Marker & { strokes: Stroke[] })[] = []
  function flush() {
    for (const { color, photo, strokes } of groups) {
      const previous = previousCoverage(color, strokeBounds(strokes))
      blend(ctx, coverage(ctx, strokes, { previous }), dark, photo)
      const history = highlights.get(color) ?? []
      history.push(...strokes)
      highlights.set(color, history)
    }
    groups.length = 0
  }
  // Multiply and screen commute on paper. Keep source-over in stroke
  // order on photos and avoid spanning distant marks between colors.
  function addHighlight(item: Stroke) {
    const photo = overPhoto(item)
    for (let i = groups.length - 1; i >= 0; i--) {
      const group = groups[i]
      if (group.color === item.color && group.photo === photo) {
        group.strokes.push(item)
        return
      }
      if (photo || group.photo) break
    }
    groups.push({ color: item.color, photo, strokes: [item] })
  }
  ctx.save()
  try {
    ctx.imageSmoothingQuality = 'high'
    for (const item of items) {
      if (item.type === 'highlighter') {
        addHighlight(item)
        continue
      }
      if (groups.length) flush()
      if (item.type === 'image' || item.type === 'plot') {
        for (const history of highlights.values()) history.push(item)
      }
      if (item.type === 'image') {
        const img = pictures.get(item.src)
        if (img) drawPicture(ctx, item, img)
      } else if (item.type === 'text') {
        const { x, y, size, color, text } = item
        ctx.fillStyle = paperInk(color, dark, overPhoto(item))
        ctx.font = font(size)
        ctx.textBaseline = 'middle'
        for (const [i, line] of text.split('\n').entries())
          ctx.fillText(line, x, y + (i + 0.5) * size * lineHeight)
      } else if (item.type === 'plot') graph(ctx, item, dark)
      else drawInk(ctx, item, dark, overPhoto(item))
    }
    // Keep a compatible trailing group opaque during a gesture. Rasterize
    // older coverage once, so pointer moves only trace the new stroke.
    const last = groups.at(-1)
    const group =
      next && last?.color === next.color && last.photo === next.photo ? groups.pop() : undefined
    flush()
    if (next) {
      return {
        ...next,
        base: group && coverage(ctx, group.strokes),
        previous: previousCoverage(next.color),
      }
    }
  } finally {
    // A live gesture may still need its color's coverage.
    for (const [color, mask] of incremental) {
      if (mask && next?.color !== color) mask.canvas.width = 0
    }
    ctx.restore()
  }
}

// Cache the immutable scene and its trailing marker coverage during a stroke.
type Layer = {
  bitmap: HTMLCanvasElement
  scene?: CanvasItem[]
  view?: View
  dark?: boolean
  pictures?: Pictures
  pending?: Marker & Coverage
}
const layers = new WeakMap<HTMLCanvasElement, Layer>()

export function paintBoard(
  canvas: HTMLCanvasElement,
  view: View,
  items: CanvasItem[],
  pictures: Pictures,
  dark: boolean,
  active?: CanvasItem,
  base?: CanvasItem[],
) {
  const dpr = Math.min(devicePixelRatio, 3)
  const width = Math.round(canvas.clientWidth * dpr),
    height = Math.round(canvas.clientHeight * dpr)
  if (canvas.width !== width || canvas.height !== height) {
    canvas.width = width
    canvas.height = height
  }
  const ctx = canvas.getContext('2d')!
  ctx.resetTransform()
  ctx.clearRect(0, 0, width, height)
  const transform = (target: Context) =>
    target.setTransform(dpr * view.zoom, 0, 0, dpr * view.zoom, dpr * view.x, dpr * view.y)
  const last = items.at(-1)
  let layer = layers.get(canvas)
  if (base?.length && last && 'points' in last) {
    if (!layer) {
      layer = { bitmap: document.createElement('canvas') }
      layers.set(canvas, layer)
    }
    const { bitmap } = layer
    // Keep distant highlights in the cached scene. Only rebuild with a shared
    // mask when the live stroke can touch an earlier pass, including the
    // antialiased edge of a device pixel at fractional zoom.
    const highlighting = last.type === 'highlighter'
    const pixel = 1 / (dpr * view.zoom)
    let next: Ink | undefined
    let photo = false
    for (const item of base) {
      if (item.type === 'image') photo ||= overlaps(item, boxFor(last))
      else if (
        highlighting &&
        !next &&
        item.type === 'highlighter' &&
        item.color === last.color &&
        overlaps(boxFor(item), boxFor(last), pixel)
      )
        next = last.color
      if (photo && (!highlighting || next)) break
    }
    if (
      layer.scene !== base ||
      layer.view !== view ||
      layer.dark !== dark ||
      layer.pictures !== pictures ||
      layer.pending?.color !== next ||
      (next && layer.pending?.photo !== photo) ||
      bitmap.width !== width ||
      bitmap.height !== height
    ) {
      if (bitmap.width !== width) bitmap.width = width
      if (bitmap.height !== height) bitmap.height = height
      const back = bitmap.getContext('2d')!
      back.resetTransform()
      back.clearRect(0, 0, width, height)
      transform(back)
      layer.pending = paint(back, base, pictures, dark, next ? { color: next, photo } : undefined)
      layer.scene = base
      layer.view = view
      layer.dark = dark
      layer.pictures = pictures
    }
    ctx.drawImage(bitmap, 0, 0)
    transform(ctx)
    if (highlighting) {
      blend(ctx, coverage(ctx, [last], layer.pending), dark, photo)
    } else drawInk(ctx, last, dark, photo)
  } else {
    if (layer) {
      layer.scene = undefined
      layer.pictures = undefined
      layer.pending = undefined
    }
    transform(ctx)
    paint(ctx, items, pictures, dark)
  }
  if (!active) return
  const k = 1 / view.zoom
  ctx.strokeStyle = inkColor('orange', dark)
  ctx.lineWidth = 1.3 * k
  ctx.fillStyle = dark ? '#302e2c' : '#fff'
  function handle(x: number, y: number) {
    ctx.beginPath()
    ctx.arc(x, y, 5 * k, 0, Math.PI * 2)
    ctx.fill()
    ctx.stroke()
  }
  if (isSegment(active)) {
    for (const end of [0, 1] as const) {
      const { x, y } = endpoint(active, end)
      handle(x, y)
    }
    return
  }
  const b = boxFor(active)
  const corner = inset * k
  ctx.beginPath()
  roundedRect(ctx, b.x - corner, b.y - corner, b.width + 2 * corner, b.height + 2 * corner, 5 * k)
  ctx.stroke()
  handle(b.x + b.width + corner, b.y + b.height + corner)
  if (active.type === 'image') {
    // Short bars trim a single edge. The round corner still resizes the image.
    ctx.fillStyle = inkColor('orange', dark)
    ctx.strokeStyle = dark ? '#302e2c' : '#fff'
    for (const { edge, x, y } of cropHandles(active, view.zoom)) {
      const vertical = edge === 'left' || edge === 'right'
      const w = vertical ? 5 * k : Math.min(20 * k, b.width * 0.6)
      const h = vertical ? Math.min(20 * k, b.height * 0.6) : 5 * k
      ctx.beginPath()
      roundedRect(ctx, x - w / 2, y - h / 2, w, h, 2.5 * k)
      ctx.fill()
      ctx.stroke()
    }
  }
}
