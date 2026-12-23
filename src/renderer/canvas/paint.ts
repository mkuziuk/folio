import {
  fullImage,
  isSegment,
  type CanvasItem,
  type Ink,
  type Plot,
  type Stroke,
} from '../../shared/canvas'
import { samplePlot } from '../../shared/plot'
import {
  boxFor,
  cropHandles,
  endpoint,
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
function drawStroke(ctx: Context, item: Stroke, dark: boolean, overPhoto: boolean) {
  const { size, color, type } = item
  const points = strokePath(item)
  ctx.save()
  const marker = type === 'highlighter'
  // Blend over existing ink without obscuring fine lines or type.
  if (marker)
    ctx.globalCompositeOperation = overPhoto ? 'source-over' : dark ? 'screen' : 'multiply'
  ctx.strokeStyle = ctx.fillStyle = marker ? markers[color] : paperInk(color, dark, overPhoto)
  ctx.globalAlpha = marker ? (dark ? 0.39 : 0.46) : 1
  ctx.lineWidth = size
  ctx.lineJoin = ctx.lineCap = 'round'
  ctx.beginPath()
  if (points.length === 2) {
    ctx.arc(points[0], points[1], size / 2, 0, Math.PI * 2)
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

export function paint(ctx: Context, items: CanvasItem[], pictures: Pictures, dark: boolean) {
  const photos = items.filter((item) => item.type === 'image')
  const overPhoto = (item: CanvasItem) => photos.some((photo) => overlaps(photo, boxFor(item)))
  ctx.save()
  try {
    ctx.imageSmoothingQuality = 'high'
    for (const item of items) {
      if (item.type === 'image') {
        const img = pictures.get(item.src)
        if (img) {
          const { left, top, right, bottom } = item.crop ?? fullImage
          const w = img.naturalWidth,
            h = img.naturalHeight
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
      } else if (item.type === 'text') {
        const { x, y, size, color, text } = item
        ctx.fillStyle = paperInk(color, dark, overPhoto(item))
        ctx.font = font(size)
        ctx.textBaseline = 'middle'
        for (const [i, line] of text.split('\n').entries())
          ctx.fillText(line, x, y + (i + 0.5) * size * lineHeight)
      } else if (item.type === 'plot') graph(ctx, item, dark)
      else drawStroke(ctx, item, dark, overPhoto(item))
    }
  } finally {
    ctx.restore()
  }
}

// Reuse a single backing surface per board. Store only an immutable scene
// while drawing, so a long sketch costs one compositing
// pass per pointer move instead of retracing every earlier stroke.
type Layer = { bitmap: HTMLCanvasElement; scene?: CanvasItem[]; view?: View; dark?: boolean }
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
    if (
      layer.scene !== base ||
      layer.view !== view ||
      layer.dark !== dark ||
      bitmap.width !== width ||
      bitmap.height !== height
    ) {
      if (bitmap.width !== width) bitmap.width = width
      if (bitmap.height !== height) bitmap.height = height
      const back = bitmap.getContext('2d')!
      back.resetTransform()
      back.clearRect(0, 0, width, height)
      transform(back)
      paint(back, base, pictures, dark)
      layer.scene = base
      layer.view = view
      layer.dark = dark
    }
    ctx.drawImage(bitmap, 0, 0)
    transform(ctx)
    drawStroke(
      ctx,
      last,
      dark,
      base.some((item) => item.type === 'image' && overlaps(item, boxFor(last))),
    )
  } else {
    if (layer) layer.scene = undefined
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
