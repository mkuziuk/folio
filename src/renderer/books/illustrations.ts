import DOMPurify from 'dompurify'
import { imageType } from './archive'
import { illustrationSize } from './illustrationSize'
import type { Ebook, ESection, PageSize } from './types'

const safeMedia = /^(?:blob:|data:image\/(?:png|jpeg|jpg|gif|webp|svg\+xml|avif|bmp);)/i
const parser = new DOMParser()

// A decoded SVG is a whole document in Chromium. When intrinsic dimensions
// are available, reserve its spot before pagination and let Chromium load
// only the illustrations near the reading position.
function declaredSize(element: Element): PageSize | undefined {
  function pixels(name: string) {
    const value = element.getAttribute(name)?.trim()
    return value && /^\d{1,5}(?:px)?$/.test(value) ? parseInt(value, 10) : 0
  }
  return illustrationSize(pixels('width'), pixels('height'))
}

async function vectorSize(blob: Blob) {
  if (blob.type !== 'image/svg+xml' || blob.size > 256 * 1024) return
  const svg = await blob.text()
  if (/<!DOCTYPE/i.test(svg)) return
  const root = parser.parseFromString(svg, 'image/svg+xml').documentElement
  if (root.localName === 'svg') return declaredSize(root)
}

type Illustration = { url: string; size?: PageSize }

type Load = () => Promise<void>

export function illustrations(book: Ebook) {
  const deferred = new Map<HTMLImageElement, Load>()
  const pending: Load[] = []
  const urls = new Set<string>()
  const blobs = new Map<string, Promise<Illustration | undefined>>()
  const sizes = new Map<string, Promise<PageSize | undefined>>()
  let disposed = false
  const makeURL = (blob: Blob) => {
    if (disposed) return ''
    const src = URL.createObjectURL(blob)
    urls.add(src)
    return src
  }

  function dispose() {
    disposed = true
    pending.length = 0
    sizes.clear()
    deferred.clear()
    blobs.clear()
    urls.forEach((s) => URL.revokeObjectURL(s))
    urls.clear()
  }

  function localPath(src: string, section: ESection) {
    if (!book.loadBlob || !section.resolveHref || /^(?:[a-z][a-z\d+.-]*:|\/\/)/i.test(src)) return
    try {
      return section.resolveHref(src).split('#')[0]
    } catch {
      return
    }
  }

  async function localImage(src: string, path?: string): Promise<Illustration | undefined> {
    if (safeMedia.test(src)) return { url: src }
    if (!path || !book.loadBlob) return
    if (!blobs.has(path)) {
      const resource = Promise.resolve(book.loadBlob(path)).then(async (blob) => {
        if (!blob || disposed) return
        const media =
          imageType(path) && !blob.type ? new Blob([blob], { type: imageType(path) }) : blob
        return { url: makeURL(media), size: await vectorSize(media) }
      })
      blobs.set(path, resource)
    }
    return blobs.get(path)
  }

  function add(
    original: Element,
    parent: HTMLElement,
    section: ESection,
    ids: Map<string, HTMLElement>,
  ) {
    const image = document.createElement('img')
    const graphic = original.localName === 'svg'
    const nested = graphic ? original.querySelector('image') : null
    const src = nested
      ? nested.getAttribute('href') || nested.getAttribute('xlink:href')
      : original.getAttribute('src')
    image.alt = original.getAttribute('alt') || original.querySelector('title')?.textContent || ''
    if (
      (graphic && !src) ||
      (src && (/\.svg(?:[?#]|$)/i.test(src) || /^data:image\/svg\+xml/i.test(src)))
    )
      image.dataset.vector = 'true'
    image.decoding = 'async'
    image.draggable = false
    const inline = (original.getAttribute('height') || '').match(/^(\d+)(?:px)?$/)
    if (inline && Number(inline[1]) <= 44) image.dataset.inline = 'true'
    if (original.getAttribute('epub:type')?.includes('black-on-transparent'))
      image.dataset.ink = 'true'
    const anchor = original.getAttribute('id')
    if (anchor) ids.set(anchor, image)
    parent.append(image)
    const size = declaredSize(original)

    function reserve({ width, height }: PageSize) {
      image.width = width
      image.height = height
      image.style.aspectRatio = width + ' / ' + height
      image.loading = 'lazy'
    }
    if (graphic && !src) {
      const svg = DOMPurify.sanitize(original.outerHTML, {
        USE_PROFILES: { svg: true, svgFilters: true },
        FORBID_TAGS: ['foreignObject', 'script', 'animate', 'set'],
      })
      const doc = parser.parseFromString(svg, 'image/svg+xml')
      doc.documentElement.setAttribute('xmlns', 'http://www.w3.org/2000/svg')
      if (size && !image.dataset.inline) reserve(size)
      image.src = makeURL(
        new Blob([new XMLSerializer().serializeToString(doc)], { type: 'image/svg+xml' }),
      )
    } else if (src) {
      const clean = src.trim()
      const path = localPath(clean, section)
      const load = async () => {
        if (disposed) return
        const file = await localImage(clean, path).catch(() => undefined)
        if (disposed) return
        if (file && safeMedia.test(file.url)) {
          if (!deferred.has(image) && file.size && !image.dataset.inline) reserve(file.size)
          if (deferred.has(image)) {
            image.loading = 'eager'
            // Header dimensions are temporary. Let Chromium apply its
            // original fit and rounding once the image itself is ready.
            if (!size)
              image.addEventListener(
                'load',
                () => {
                  image.removeAttribute('width')
                  image.removeAttribute('height')
                  image.style.removeProperty('aspect-ratio')
                },
                { once: true },
              )
          }
          image.src = file.url
        } else if (deferred.has(image)) {
          // Keep the reserved space and display alt text if a linked file is missing.
          image.dataset.missing = ''
        } else if (image.alt) image.replaceWith(document.createTextNode(image.alt))
        else image.remove()
        if (image.ariaLabel) {
          image.alt = image.ariaLabel
          image.ariaLabel = null
        }
      }
      const defer = (dimensions: PageSize) => {
        reserve(dimensions)
        // With alt text but no src, Chromium lays out a broken-image icon
        // and a fallback paragraph. That can dwarf a small inline formula.
        // Keep its accessible name and restore native alt when it loads.
        if (image.alt) {
          image.ariaLabel = image.alt
          image.alt = ''
        }
        let request: Promise<void> | undefined
        deferred.set(image, () => (request ??= load()))
      }
      if (!path || image.dataset.inline) pending.push(load)
      else if (size) defer(size)
      else if (book.pictureSize && /\.(?:jpe?g|jfif|png|gif)$/i.test(path)) {
        const inspect = book.pictureSize
        pending.push(async () => {
          if (!sizes.has(path))
            sizes.set(
              path,
              inspect(path).catch(() => undefined),
            )
          const hint = await sizes.get(path)
          if (hint && !disposed) defer(hint)
          else await load()
        })
      } else pending.push(load)
    } else image.remove()
  }

  async function prepare(signal?: AbortSignal) {
    // Limit simultaneous inflations and keep consecutive range reads together.
    for (let i = 0; i < pending.length; i += 6) {
      signal?.throwIfAborted()
      await Promise.all(pending.slice(i, i + 6).map((load) => load()))
    }
    pending.length = 0
    sizes.clear()
  }

  return { add, prepare, deferred, dispose }
}
