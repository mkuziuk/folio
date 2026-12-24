import {
  getDocument,
  GlobalWorkerOptions,
  PasswordResponses,
  PDFDataRangeTransport,
  TextLayer,
} from 'pdfjs-dist'
import type { PDFDocumentProxy } from 'pdfjs-dist'
import type { FileInfo } from '../../shared/model'
import { clean, sourceURL, titleFromName } from '../../shared/model'
import { distinctLabels } from '../../shared/pageLabels'
import { fullImage } from '../../shared/geometry'
import type { Chapter, FixedSource, PageLink, PasswordRequest, RenderTarget } from './types'
import { safeScale } from './media'

const base = new URL('/pdf/', location.href).href
GlobalWorkerOptions.workerSrc = base + 'pdf.worker.min.mjs'

type Destination = string | unknown[] | null

async function resolvePage(pdf: PDFDocumentProxy, dest: Destination) {
  if (!dest) return
  try {
    const target = typeof dest === 'string' ? await pdf.getDestination(dest) : dest
    const ref = target?.[0]
    if (typeof ref === 'number') return ref + 1
    if (ref) return (await pdf.getPageIndex(ref as Parameters<typeof pdf.getPageIndex>[0])) + 1
  } catch {
    /* Ignore broken internal links. */
  }
}

async function outline(pdf: PDFDocumentProxy) {
  const nodes = await pdf.getOutline().catch(() => null)
  const chapters: Chapter[] = []
  if (!nodes?.length) return chapters
  type Node = (typeof nodes)[number]
  const flat: { node: Node; depth: number }[] = []
  function visit(items: Node[], depth = 0) {
    for (const node of items) {
      flat.push({ node, depth })
      if (node.items?.length && depth < 32) visit(node.items, depth + 1)
    }
  }
  visit(nodes)
  for (let i = 0; i < flat.length; i += 40) {
    const part = flat.slice(i, i + 40)
    const pages = await Promise.all(part.map(({ node }) => resolvePage(pdf, node.dest)))
    part.forEach(({ node, depth }, n) => {
      const page = pages[n]
      if (page && page <= pdf.numPages && node.title)
        chapters.push({ page, label: clean(node.title), depth })
    })
  }
  return chapters
}

// Do not load a multi-hundred-megabyte PDF just to see its cover or first page.
class LocalRanges extends PDFDataRangeTransport {
  private aborter = new AbortController()
  constructor(
    private url: string,
    length: number,
  ) {
    super(length, new Uint8Array(0))
  }
  requestDataRange(begin: number, end: number) {
    fetch(this.url, {
      signal: this.aborter.signal,
      headers: { Range: 'bytes=' + begin + '-' + (end - 1) },
    })
      .then(async (r) => {
        if (!r.ok) throw new Error('Could not read the PDF.')
        const data = new Uint8Array(await r.arrayBuffer())
        this.onDataRange(begin, r.status === 206 ? data : data.slice(begin, end))
      })
      .catch(() => {
        if (!this.aborter.signal.aborted) this.onDataRange(begin, new Uint8Array(0))
      })
  }
  abort() {
    this.aborter.abort()
  }
}
async function bookData(info: FileInfo, signal?: AbortSignal) {
  const url = sourceURL(info.id)
  const length = info.contentSize ?? info.size
  return length > 16 * 1024 * 1024
    ? {
        range: new LocalRanges(url, length),
        rangeChunkSize: 262144,
        disableStream: true,
        disableAutoFetch: true,
      }
    : { data: new Uint8Array(await (await fetch(url, { signal })).arrayBuffer()) }
}
export async function pdfSource(
  info: FileInfo | { name: string; bytes: Uint8Array },
  askPassword?: PasswordRequest,
  metadataOnly = false,
  signal?: AbortSignal,
): Promise<FixedSource> {
  const loading = getDocument({
    ...('bytes' in info ? { data: info.bytes } : await bookData(info, signal)),
    cMapUrl: base + 'cmaps/',
    cMapPacked: true,
    standardFontDataUrl: base + 'standard_fonts/',
    wasmUrl: base + 'wasm/',
    iccUrl: base + 'iccs/',
    useSystemFonts: true,
    isOffscreenCanvasSupported: true,
    verbosity: 0,
  })
  const destroy = () => {
    void loading.destroy().catch(() => {})
  }
  signal?.addEventListener('abort', destroy, { once: true })
  if (signal?.aborted) destroy()
  let cancelled = false
  if (askPassword)
    loading.onPassword = (send: (pw: string | Error) => void, reason: number) => {
      askPassword(reason === PasswordResponses.INCORRECT_PASSWORD).then((pw) => {
        if (pw === null) {
          cancelled = true
          send(new Error('Opening cancelled.'))
        } else send(pw)
      })
    }
  let pdf: PDFDocumentProxy
  try {
    pdf = await loading.promise
  } catch (e) {
    await loading.destroy().catch(() => {})
    if (cancelled) throw new Error('Opening cancelled.')
    throw e
  }
  const metadata = await pdf.getMetadata().catch(() => null)
  const props = metadata?.info as { Title?: string; Author?: string } | undefined
  const title = clean(props?.Title ?? '')
  const meta = {
    title:
      !title || /^(untitled|document\d*|microsoft word\s*-\s*document\d*)$/i.test(title)
        ? titleFromName(info.name)
        : title,
    author: clean(props?.Author ?? ''),
  }
  const [chapters, labels] = metadataOnly
    ? [[], null]
    : await Promise.all([outline(pdf), pdf.getPageLabels().catch(() => null)])
  const texts = new Map<number, string>()
  const size = async (n: number) => {
    const view = (await pdf.getPage(n)).getViewport({ scale: 1 })
    return { width: view.width, height: view.height }
  }
  const text = async (n: number) => {
    if (texts.has(n)) return texts.get(n)!
    const page = await pdf.getPage(n)
    const content = await page.getTextContent()
    let result = ''
    for (const item of content.items)
      if ('str' in item) {
        result += item.str
        if (item.hasEOL) result += '\n'
      }
    texts.set(n, result)
    return result
  }
  const draw = async (
    n: number,
    { canvas, width, dpr, layer, signal, onAnnotation }: RenderTarget,
  ) => {
    const page = await pdf.getPage(n)
    signal?.throwIfAborted()
    const { width: w, height: h } = page.getViewport({ scale: 1 })
    const scale = width / w
    const renderScale = safeScale(w, h, scale * dpr)
    const viewport = page.getViewport({ scale })
    canvas.width = Math.max(1, Math.round(w * renderScale))
    canvas.height = Math.max(1, Math.round(h * renderScale))
    const task = page.render({ canvas, viewport: page.getViewport({ scale: renderScale }) })
    const cancel = () => task.cancel()
    signal?.addEventListener('abort', cancel, { once: true })
    try {
      await task.promise
    } finally {
      signal?.removeEventListener('abort', cancel)
    }
    const links: PageLink[] = []
    if (!layer) return links
    signal?.throwIfAborted()
    layer.style.setProperty('--total-scale-factor', String(scale * page.userUnit))
    const textContentSource = await page.getTextContent()
    signal?.throwIfAborted()
    const textLayer = new TextLayer({ textContentSource, container: layer, viewport })
    await textLayer.render().catch(() => {})
    const annotations = await page.getAnnotations().catch(() => {
      onAnnotation?.(fullImage)
      return []
    })
    for (const a of annotations) {
      // Read-only form widgets can be empty placeholders in the page corner.
      // Their painted content, if any, is already in the bitmap.
      if (!a.rect || (a.subtype === 'Widget' && a.readOnly && !a.actions)) continue
      const [x, y] = viewport.convertToViewportPoint(a.rect[0], a.rect[1])
      const [x2, y2] = viewport.convertToViewportPoint(a.rect[2], a.rect[3])
      const box = {
        x: Math.min(x, x2) / viewport.width,
        y: Math.min(y, y2) / viewport.height,
        w: Math.abs(x2 - x) / viewport.width,
        h: Math.abs(y2 - y) / viewport.height,
      }
      // Some annotations have a hit area but no painted appearance.
      onAnnotation?.(box)
      if (a.subtype !== 'Link') continue
      if (a.url && /^https?:\/\//i.test(a.url)) links.push({ url: a.url, box })
      else if (a.dest) {
        const page = await resolvePage(pdf, a.dest)
        if (page) links.push({ page, box })
      }
    }
    return links
  }
  return {
    kind: 'fixed',
    flavor: 'pdf',
    pages: pdf.numPages,
    pageLabels: distinctLabels(labels, pdf.numPages),
    meta,
    chapters,
    size,
    draw,
    text,
    dispose: () => {
      signal?.removeEventListener('abort', destroy)
      if (!signal?.aborted) destroy()
    },
  }
}
