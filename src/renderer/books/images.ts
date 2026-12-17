import type { FileInfo, OCRLine } from '../../shared/model'
import { clean, titleFromName } from '../../shared/model'
import { loadImage, paintTextLines, safeScale } from './media'
import { hasImagePath, validateEntries, type ZipContents } from './archive'
import type { FixedSource, RenderTarget } from './types'

type Entry = { name: string; load: () => Promise<Blob> }
export function pictureSource(entries: Entry[], info: FileInfo, close = () => {}): FixedSource {
  const cmp = new Intl.Collator(undefined, { numeric: true, sensitivity: 'base' })
  entries.sort((a, b) => cmp.compare(a.name, b.name))
  if (!entries.length) {
    close()
    throw new Error('No readable pictures found in this archive.')
  }
  const cache = new Map<number, Promise<HTMLImageElement>>()
  const load = (page: number) => {
    let image = cache.get(page)
    if (!image) {
      image = entries[page - 1].load().then(loadImage)
      cache.set(page, image)
      if (cache.size > 4) cache.delete(cache.keys().next().value!)
    }
    return image
  }
  const size = async (n: number) => {
    const image = await load(n)
    return { width: image.naturalWidth, height: image.naturalHeight }
  }
  const draw = async (n: number, { canvas, width, dpr, signal }: RenderTarget) => {
    const image = await load(n)
    signal?.throwIfAborted()
    const w = image.naturalWidth,
      h = image.naturalHeight
    const scale = safeScale(w, h, (width / w) * dpr)
    canvas.width = Math.max(1, Math.round(w * scale))
    canvas.height = Math.max(1, Math.round(h * scale))
    const ctx = canvas.getContext('2d', { alpha: false })!
    ctx.fillStyle = 'white'
    ctx.fillRect(0, 0, canvas.width, canvas.height)
    ctx.imageSmoothingQuality = 'high'
    ctx.drawImage(image, 0, 0, canvas.width, canvas.height)
    return []
  }
  return {
    kind: 'fixed',
    flavor: 'image',
    pages: entries.length,
    chapters: [],
    size,
    draw,
    text: async () => '',
    meta: { title: titleFromName(info.name), author: '' },
    dispose: () => {
      cache.clear()
      close()
    },
  }
}
const isInfo = (name: string) => /(^|[\\/])ComicInfo\.xml$/i.test(name)
async function comicMetadata(source: FixedSource, readInfo?: () => Promise<string | null> | null) {
  if (!readInfo) return source
  try {
    const xml = await readInfo()
    if (!xml || /<!DOCTYPE/i.test(xml)) return source
    const doc = new DOMParser().parseFromString(xml, 'application/xml')
    if (doc.documentElement.localName !== 'ComicInfo') return source
    const text = (tag: string) => clean(doc.querySelector(tag)?.textContent ?? '')
    const series = text('Series'),
      number = text('Number')
    const name = series ? series + (number ? ' #' + number : '') : ''
    source.meta.title = text('Title') || name || source.meta.title
    source.meta.author = text('Writer') || text('Penciller') || text('CoverArtist')
    for (const entry of doc.querySelectorAll('Pages > Page[Image]')) {
      const page = Number(entry.getAttribute('Image')) + 1
      if (!Number.isInteger(page) || page < 1 || page > source.pages) continue
      if (entry.getAttribute('Type') === 'FrontCover') source.coverPage = page
      const label = clean(entry.getAttribute('Bookmark') ?? '')
      if (label) source.chapters.push({ page, label, depth: 0 })
    }
    source.chapters.sort((a, b) => a.page - b.page)
  } catch {
    /* Comics can be read even when the optional metadata is damaged. */
  }
  return source
}

export function cbzSource(zip: ZipContents, info: FileInfo): Promise<FixedSource> {
  const files = [...zip.files.keys()]
  const metadata = files.find((name) => isInfo(name) && zip.loader.getSize(name) < 2_000_000)
  const source = pictureSource(
    files.filter(hasImagePath).map((name) => ({ name, load: () => zip.loader.loadBlob(name)! })),
    info,
    zip.close,
  )
  return comicMetadata(source, metadata ? () => zip.loader.loadText(metadata) : undefined)
}
export async function archiveSource(file: File, info: FileInfo) {
  const { Archive } = await import('libarchive.js')
  Archive.init({ workerUrl: new URL('/archive/worker-bundle.js', location.href).href })
  const archive = await Archive.open(file)
  const close = () => {
    void archive.close()
  }
  try {
    const entries = (await archive.getFilesArray()) as {
      file: { name: string; size: number; extract: () => Promise<File> }
      path: string
    }[]
    validateEntries(
      entries.map((e) => e.file),
      file.size,
    )
    const images = entries
      .filter((e) => hasImagePath(e.path + e.file.name))
      .map((e) => ({ name: e.path + e.file.name, load: () => e.file.extract() }))
    const metadata = entries.find((e) => isInfo(e.file.name) && e.file.size < 2_000_000)
    return await comicMetadata(
      pictureSource(images, info, close),
      metadata ? async () => (await metadata.file.extract()).text() : undefined,
    )
  } catch (e) {
    close()
    throw e
  }
}

export async function djvuSource(file: File, info: FileInfo): Promise<FixedSource> {
  const djvu = await import('djvu-rs')
  await djvu.default(
    new URL(
      '/djvu/' + (djvu.wasmSimd128Supported() ? 'simd128' : 'scalar') + '.wasm',
      location.href,
    ),
  )
  const doc = djvu.WasmDocument.from_bytes(new Uint8Array(await file.arrayBuffer()))
  const size = async (n: number) => {
    const page = doc.page(n - 1)
    try {
      return { width: page.width_at(96), height: page.height_at(96) }
    } finally {
      page.free()
    }
  }
  const text = async (n: number) => {
    const page = doc.page(n - 1)
    try {
      return page.text() ?? ''
    } finally {
      page.free()
    }
  }
  const draw = async (n: number, { canvas, width, dpr, layer, signal }: RenderTarget) => {
    signal?.throwIfAborted()
    const page = doc.page(n - 1)
    try {
      const scale = safeScale(
        page.width_at(96),
        page.height_at(96),
        (width * dpr) / page.width_at(96),
      )
      const dpi = Math.max(1, Math.round(96 * scale))
      const w = page.width_at(dpi),
        h = page.height_at(dpi)
      canvas.width = w
      canvas.height = h
      const pixels = page.render(dpi)
      canvas
        .getContext('2d')!
        .putImageData(new ImageData(new Uint8ClampedArray(pixels), w, h), 0, 0)
      const zones = layer && page.text_zones_json(dpi)
      if (zones) {
        const lines: OCRLine[] = JSON.parse(zones).map(
          (z: { t: string; x: number; y: number; w: number; h: number }) => ({
            text: z.t,
            box: { x: z.x / w, y: z.y / h, w: z.w / w, h: z.h / h },
          }),
        )
        paintTextLines(layer!, lines, width, (h * width) / w)
      }
    } finally {
      page.free()
    }
    return []
  }
  return {
    kind: 'fixed',
    flavor: 'djvu',
    pages: doc.page_count(),
    meta: { title: titleFromName(info.name), author: '' },
    chapters: [],
    size,
    draw,
    text,
    dispose: () => doc.free(),
  }
}
