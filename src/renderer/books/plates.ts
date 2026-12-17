import { clean, titleFromName } from '../../shared/model'
import type { FileInfo } from '../../shared/model'
import { hasImagePath } from './archive'
import { field } from './flow'
import { pictureSource } from './images'
import type { Chapter, Ebook, NavNode } from './types'

function decoded(path: string) {
  try {
    return decodeURIComponent(path)
  } catch {
    return path
  }
}

// Many fixed-layout EPUBs are a spine of full-page scans. Keeping those as
// individual sheets preserves stable page numbers and lets us use zoom, OCR,
// area capture and lazy image decoding. Mixed publications stay reflowable.
export async function plateEdition(
  book: Ebook,
  info: FileInfo,
  close: () => void,
  signal?: AbortSignal,
) {
  if (!book.loadText || !book.loadBlob) return
  const linear = book.sections.filter((s) => s.linear !== 'no')
  if (!linear.length) return
  const allPictures = linear.every((s) => typeof s.id === 'string' && hasImagePath(s.id))
  if (!allPictures && book.rendition?.layout !== 'pre-paginated') return
  const entries: { name: string; load: () => Promise<Blob> }[] = []
  const pageForPath = new Map<string, number>()
  const load = book.loadBlob
  const parser = new DOMParser()
  for (const [index, section] of linear.entries()) {
    signal?.throwIfAborted()
    if (typeof section.id !== 'string') return
    let path = section.id
    if (!hasImagePath(path)) {
      const html = await book.loadText(section.id)
      if (!html || !section.resolveHref) return
      const doc = parser.parseFromString(html, 'text/html')
      doc
        .querySelectorAll(
          'script,style,noscript,svg title,svg desc,[hidden],[role="doc-pagebreak"]',
        )
        .forEach((el) => el.remove())
      if (doc.body.textContent.trim()) return
      const images = doc.body.querySelectorAll('img,svg image')
      if (images.length !== 1 || doc.body.querySelector('svg path,svg text')) return
      const src =
        images[0].getAttribute('src') ||
        images[0].getAttribute('href') ||
        images[0].getAttribute('xlink:href')
      if (!src || /^(?:[a-z][a-z\d+.-]*:|\/\/)/i.test(src)) return
      path = section.resolveHref(src).split('#')[0]
      if (!hasImagePath(path)) return
    }
    pageForPath.set(decoded(section.id), index + 1)
    // pictureSource sorts archive paths. EPUB pages have their own spine order.
    entries.push({
      name: String(index).padStart(8, '0'),
      load: async () => {
        const image = await load(path)
        if (!image) throw new Error('An illustration is missing from this edition.')
        return image
      },
    })
    if (index % 60 === 59) await new Promise((r) => setTimeout(r, 0))
  }
  const chapters: Chapter[] = []
  function visit(nodes: NavNode[], depth = 0) {
    if (depth > 32) return
    for (const node of nodes) {
      const page = node.href && pageForPath.get(decoded(node.href.split('#')[0]))
      if (page && node.label) chapters.push({ label: clean(node.label), page, depth })
      if (node.subitems) visit(node.subitems, depth + 1)
    }
  }
  visit(book.toc ?? [])
  const source = pictureSource(entries, info, () => {
    book.destroy?.()
    close()
  })
  source.chapters = chapters
  source.meta = {
    title: field(book.metadata?.title) || titleFromName(info.name),
    author: field(book.metadata?.author),
  }
  return source
}
