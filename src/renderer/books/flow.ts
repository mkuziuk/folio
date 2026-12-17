import DOMPurify from 'dompurify'
import { clean, titleFromName } from '../../shared/model'
import type { Book, FileInfo, Meta } from '../../shared/model'
import type { Ebook, ESection, FlowChapter, FlowSource, NavNode } from './types'
import { imageType, type ZipContents } from './archive'
import { imageCover } from './media'
import { decodeText } from './text'

export function field(value: unknown): string {
  if (!value) return ''
  if (typeof value === 'string') return clean(value)
  if (Array.isArray(value)) return [...new Set(value.map(field).filter(Boolean))].join(', ')
  if (typeof value === 'object') {
    const properties = value as Record<string, unknown>
    return field(
      properties.name ?? properties.title ?? properties.en ?? Object.values(properties)[0],
    )
  }
  return ''
}

export async function makeEbook(file: Blob, zip?: ZipContents): Promise<Ebook> {
  let book: Ebook
  if (zip?.files.has('META-INF/container.xml')) {
    const { EPUB } = await import('foliate-js/epub.js')
    const encryption = await zip.loader.loadText('META-INF/encryption.xml')
    if (encryption && /(?:Algorithm|algorithm)=["'][^"']*(?:aes|tripledes)/i.test(encryption))
      throw new Error('This edition appears to have DRM. Please import an unlocked copy.')
    book = await new EPUB(zip.loader).init()
  } else {
    const fb = zip?.loader.entries.find((e) => /\.fb2$/i.test(e.filename))
    const mobi = zip ? false : await (await import('foliate-js/mobi.js')).isMOBI(file as File)
    if (mobi) {
      const [{ MOBI }, { unzlibSync }] = await Promise.all([
        import('foliate-js/mobi.js'),
        import('fflate'),
      ])
      book = await new MOBI({ unzlib: unzlibSync }).open(file as File)
    } else {
      const data = fb ? await zip!.loader.loadBlob(fb.filename) : file
      if (!data) throw new Error('No FictionBook document found.')
      const { makeFB2 } = await import('foliate-js/fb2.js')
      book = await makeFB2(data)
    }
  }
  if (!book.sections.length) {
    book.destroy?.()
    throw new Error('No readable sections were found.')
  }
  return book
}
export async function ebookMetadata(book: Ebook, info: FileInfo): Promise<Meta> {
  let cover: string | undefined
  try {
    cover = await imageCover(await book.getCover?.())
  } catch {
    /* Covers are optional. */
  }
  return {
    title: field(book.metadata?.title) || titleFromName(info.name),
    author: field(book.metadata?.author),
    cover,
  }
}

const allowedTags = new Set(
  'article main div section header footer aside p br hr hgroup h1 h2 h3 h4 h5 h6 blockquote em i b strong s del u small sup sub cite abbr q span mark pre code kbd samp ruby rt rp bdi bdo wbr time ins a img figure figcaption picture dl dd dt ol ul li table thead tbody tfoot tr td th caption address center font tt big'.split(
    ' ',
  ),
)
const ignoreTags = new Set(
  'head style script noscript link meta iframe object embed form textarea input select button video audio template canvas base source'.split(
    ' ',
  ),
)
const rewrite: Record<string, string> = {
  font: 'span',
  center: 'div',
  main: 'div',
  picture: 'span',
  article: 'section',
  tt: 'code',
  big: 'strong',
}
const safeMedia = /^(?:blob:|data:image\/(?:png|jpeg|jpg|gif|webp|svg\+xml|avif|bmp);)/i
const parser = new DOMParser()
function maybeDecode(s: string) {
  try {
    return decodeURIComponent(s)
  } catch {
    return s
  }
}
function normalizeSpaces(value: string) {
  return value.replace(/[\t\n\r ]+/g, ' ')
}
function standaloneHtml(value: string) {
  return parser.parseFromString(value, 'text/html')
}

export function plainDocument(text: string) {
  const doc = document.implementation.createHTMLDocument('')
  const normalized = text.replace(/\r\n?/g, '\n').trim()
  const paragraphs = normalized.split(/\n(?:[\t ]*\n)+/u)
  const lines = paragraphs.length <= 2 ? normalized.split(/\n/g) : paragraphs
  for (const entry of lines) {
    const value = entry.trim()
    if (!value) continue
    for (const [index, line] of value.split('\f').entries()) {
      const heading =
        /^(?:chapter|book|part|section|глава|часть|книга|раздел|гл\.|第)\s+(?:[a-zа-яё\dⅰ-ⅿ]+)/iu.test(
          line,
        ) && line.length < 140
      const tag = doc.createElement(heading ? 'h2' : 'p')
      if (index) tag.setAttribute('data-force-break', 'true')
      const body = heading ? line : line.replace(/(?<![.?!…])\n(?=\p{Ll})/gu, ' ')
      for (const [i, s] of body.split('\n').entries()) {
        if (i) tag.append(doc.createElement('br'))
        tag.append(s)
      }
      doc.body.append(tag)
    }
  }
  return doc
}
export async function simpleDocument(file: File, info: FileInfo) {
  let doc: Document
  if (info.format === 'word') {
    const { default: mammoth } = await import('mammoth/mammoth.browser')
    const html = await mammoth.convertToHtml(
      { arrayBuffer: await file.arrayBuffer() },
      { externalFileAccess: false, includeEmbeddedStyleMap: false },
    )
    doc = standaloneHtml(html.value)
  } else {
    const text = await decodeText(file)
    if (info.format === 'text') doc = plainDocument(text)
    else if (info.format === 'markdown') {
      const { markdownDocument } = await import('./markdown')
      doc = await markdownDocument(text)
    } else doc = standaloneHtml(text)
  }
  if (!doc.body?.textContent?.trim() && !doc.body?.querySelector('img,svg,math'))
    throw new Error('There is no readable text or image in this file.')
  return doc
}
export function simpleMetadata(doc: Document, info: FileInfo): Meta {
  const title = clean(doc.title || doc.querySelector('h1')?.textContent || '')
  return {
    title: title && title.length < 200 ? title : titleFromName(info.name),
    author: clean(doc.querySelector('meta[name=author i]')?.getAttribute('content') ?? ''),
  }
}

type SectionInfo = {
  index: number
  raw: ESection
  el: HTMLElement
  title: string
  ids: Map<string, HTMLElement>
  body: boolean
}
type Link = { element: HTMLAnchorElement; section: SectionInfo; href: string }

async function readSection(book: Ebook, section: ESection) {
  if (book.loadText && typeof section.id === 'string') {
    const raw = await book.loadText(section.id)
    if (!raw) throw new Error('The chapter is missing from the archive.')
    // HTML parsing is inert. Content is independently copied through an
    // allowlist below, so attributes, styles, and scripts cannot enter the app.
    return standaloneHtml(raw)
  }
  const path = await section.load()
  if (!path.startsWith('blob:')) throw new Error('The chapter did not contain a local document.')
  return standaloneHtml(await (await fetch(path)).text())
}

export async function flowSource(
  info: Book,
  source: Ebook | Document,
  close: () => void,
  signal?: AbortSignal,
): Promise<FlowSource> {
  const simple = source instanceof Document
  const book: Ebook = simple ? { sections: [{ id: 0, load: () => '' }] } : source
  const content = document.createElement('article')
  content.className = 'flow-book'
  const markdown = info.format === 'markdown' || book.markdown
  if (markdown) content.dataset.markdown = 'true'
  const language = field(book.metadata?.language).split(',')[0]
  if (language) content.lang = language
  const urls = new Set<string>()
  const blobs = new Map<string, Promise<string>>()
  const records: SectionInfo[] = []
  const links: Link[] = []
  const media: Promise<void>[] = []
  let disposed = false
  const makeURL = (blob: Blob) => {
    if (disposed) return ''
    const src = URL.createObjectURL(blob)
    urls.add(src)
    return src
  }
  const dispose = () => {
    if (disposed) return
    disposed = true
    urls.forEach((s) => URL.revokeObjectURL(s))
    book.destroy?.()
    close()
  }

  async function localImage(src: string, section: ESection) {
    const cleanSrc = src.trim()
    if (safeMedia.test(cleanSrc)) return cleanSrc
    if (!book.loadBlob || !section.resolveHref || /^(?:[a-z][a-z\d+.-]*:|\/\/)/i.test(cleanSrc))
      return ''
    const path = section.resolveHref(cleanSrc).split('#')[0]
    if (!path) return ''
    if (!blobs.has(path)) {
      const pending = Promise.resolve(book.loadBlob(path)).then((blob) => {
        if (!blob) return ''
        return makeURL(
          imageType(path) && !blob.type ? new Blob([blob], { type: imageType(path) }) : blob,
        )
      })
      blobs.set(path, pending)
    }
    return blobs.get(path)!
  }
  function addImage(original: Element, parent: HTMLElement, section: SectionInfo) {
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
    if (anchor) section.ids.set(anchor, image)
    parent.append(image)
    if (graphic && !src) {
      const svg = DOMPurify.sanitize(original.outerHTML, {
        USE_PROFILES: { svg: true, svgFilters: true },
        FORBID_TAGS: ['foreignObject', 'script', 'animate', 'set'],
      })
      const doc = parser.parseFromString(svg, 'image/svg+xml')
      doc.documentElement.setAttribute('xmlns', 'http://www.w3.org/2000/svg')
      image.src = makeURL(
        new Blob([new XMLSerializer().serializeToString(doc)], { type: 'image/svg+xml' }),
      )
    } else if (src) {
      media.push(
        localImage(src, section.raw)
          .then((path) => {
            if (path && safeMedia.test(path)) image.src = path
            else if (image.alt) image.replaceWith(document.createTextNode(image.alt))
            else image.remove()
          })
          .catch(() => image.remove()),
      )
    } else image.remove()
  }

  function copyNodes(
    node: Node,
    parent: HTMLElement,
    section: SectionInfo,
    inPre = false,
    level = 0,
  ) {
    if (level > 150) return
    if (node.nodeType === Node.TEXT_NODE) {
      const data = node.textContent ?? ''
      if (!inPre && !data.trim() && parent.matches('table,thead,tbody,tfoot,tr')) return
      if (
        !inPre &&
        !data.trim() &&
        /\n/.test(data) &&
        parent.lastElementChild?.matches(
          'p,div,section,h1,h2,h3,h4,h5,h6,header,hgroup,ol,ul,li,blockquote,figure,hr,table,aside',
        )
      )
        return
      parent.append(document.createTextNode(inPre ? data : normalizeSpaces(data)))
      return
    }
    if (node.nodeType !== Node.ELEMENT_NODE) return
    const original = node as HTMLElement
    const tag = original.localName.toLowerCase()
    if (
      ignoreTags.has(tag) ||
      original.hasAttribute('hidden') ||
      original.getAttribute('style')?.match(/display\s*:\s*none/i)
    )
      return
    if (tag === 'img' || tag === 'svg') {
      addImage(original, parent, section)
      return
    }
    if (tag === 'math') {
      const math = DOMPurify.sanitize(original.outerHTML, {
        USE_PROFILES: { mathMl: true },
        RETURN_DOM_FRAGMENT: true,
      })
      if (math) {
        const annotation = original.querySelector('annotation[encoding="application/x-tex"]')
        const element = math.querySelector('math')
        if (element && annotation?.textContent)
          element.setAttribute('data-tex', annotation.textContent.slice(0, 32000))
        math.querySelectorAll('annotation,annotation-xml').forEach((node) => node.remove())
        // Chromium does not break long MathML expressions between operators.
        // An independent scroller keeps the expression inside its page.
        const holder = document.createElement('span')
        holder.dataset.equation = element?.getAttribute('display') === 'block' ? 'block' : 'inline'
        holder.append(math)
        parent.append(holder)
      }
      return
    }
    let el = parent
    if (allowedTags.has(tag)) {
      el = document.createElement(rewrite[tag] || tag)
      const id = original.id || original.getAttribute('name')
      if (id) section.ids.set(id, el)
      if (original.hasAttribute('data-foliate-id'))
        section.ids.set(original.getAttribute('data-foliate-id')!, el)
      const type = original.getAttribute('epub:type') || ''
      if (type) el.dataset.semantic = type
      if (original.lang) el.lang = original.lang
      if (['rtl', 'ltr', 'auto'].includes(original.dir)) el.dir = original.dir
      if (original.title) el.title = original.title
      if (tag === 'span' && inPre) {
        const token = [...original.classList].find((name) => /^hljs-[a-z_]{1,28}$/.test(name))
        if (token) el.dataset.syntax = token.slice(5)
      }
      if (tag === 'li' && original.classList.contains('task-list-item'))
        el.dataset.taskItem = 'true'
      if (tag === 'span' && ['open', 'done'].includes(original.dataset.task ?? ''))
        el.dataset.task = original.dataset.task
      if (
        (tag === 'th' || tag === 'td') &&
        ['left', 'right', 'center'].includes(original.getAttribute('align') ?? '')
      )
        el.dataset.align = original.getAttribute('align')!
      if (tag === 'pre') {
        const language = [...(original.querySelector('code')?.classList ?? [])].find((c) =>
          /^language-[\w+#.-]{1,32}$/.test(c),
        )
        if (language) el.dataset.language = language.slice(9)
      }
      if (original.hasAttribute('data-force-break')) el.dataset.break = 'true'
      if (original.classList.contains('half-page')) el.dataset.half = 'true'
      if (
        tag === 'center' ||
        /text-align:\s*center/i.test(original.getAttribute('style') || '') ||
        original.getAttribute('align') === 'center'
      )
        el.dataset.center = 'true'
      if (tag === 'a') {
        const href = original.getAttribute('href')
        if (href) links.push({ element: el as HTMLAnchorElement, section, href })
        if (
          type.includes('noteref') ||
          original.getAttribute('role') === 'doc-noteref' ||
          original.getAttribute('type') === 'note' ||
          original.hasAttribute('data-footnote-ref') ||
          (original.parentElement?.localName === 'sup' && href?.includes('#'))
        )
          el.dataset.noteref = 'true'
        if (
          original.getAttribute('role') === 'doc-backlink' ||
          original.hasAttribute('data-footnote-backref')
        )
          el.dataset.backlink = 'true'
      } else if (tag === 'td' || tag === 'th' || tag === 'ol') {
        for (const a of ['colspan', 'rowspan', 'start']) {
          const value = original.getAttribute(a)
          if (value && /^\d{1,5}$/.test(value)) el.setAttribute(a, value)
        }
      }
      parent.append(el)
    }
    for (const child of node.childNodes)
      copyNodes(child, el, section, inPre || tag === 'pre', level + 1)
  }

  try {
    for (const [index, raw] of book.sections.entries()) {
      signal?.throwIfAborted()
      const doc = simple ? source : await readSection(book, raw)
      const section = document.createElement('section')
      section.className = 'flow-section'
      if (doc.body?.dir || book.dir === 'rtl') section.dir = doc.body?.dir || 'rtl'
      if (doc.documentElement.lang) section.lang = doc.documentElement.lang
      const dir = doc.body?.dir || doc.documentElement.dir
      if (dir === 'rtl' || dir === 'ltr') section.dir = dir
      if (doc.documentElement.getAttribute('xml:lang'))
        section.lang = doc.documentElement.getAttribute('xml:lang')!
      const record: SectionInfo = {
        index,
        raw,
        el: section,
        title: clean(doc.title ?? ''),
        ids: new Map(),
        body: doc.body?.getAttribute('epub:type')?.includes('bodymatter') ?? false,
      }
      if (doc.body?.id) record.ids.set(doc.body.id, section)
      for (const node of doc.body?.childNodes ?? []) copyNodes(node, section, record)
      if (!section.textContent?.trim() && !section.querySelector('img,math')) continue
      if (!section.textContent?.trim() && section.querySelector('img'))
        section.classList.add('flow-plate')
      const head = section.querySelector<HTMLElement>('h1,h2,h3')
      const ordinal = head?.dataset.semantic?.includes('ordinal')
      if (head && ordinal && /^[IVXLCDM]+$/i.test(head.textContent?.trim() ?? '')) {
        const part = section.querySelector('[data-semantic~=part]')
          ? 'Part'
          : section.querySelector('[data-semantic~=division]')
            ? 'Book'
            : 'Chapter'
        if (info.starter) head.prepend(part + ' ')
      }
      const first = section.querySelector('hgroup + p, header + p, h1 + p, h2 + p')
      if (first && !first.closest('hgroup')) first.classList.add('chapter-lead')
      if (!record.title) record.title = clean(head?.textContent ?? '')
      records.push(record)
      content.append(section)
      if (index % 35 === 34) await new Promise((r) => setTimeout(r, 0))
    }
    signal?.throwIfAborted()
    await Promise.all(media)
    signal?.throwIfAborted()
    if (!content.textContent?.trim() && !content.querySelector('img[src],math'))
      throw new Error('The book contains no readable pages.')
    if (markdown)
      for (const table of content.querySelectorAll('table')) {
        if (table.parentElement?.closest('table')) continue
        const columns = Array.from(table.rows[0]?.cells ?? []).reduce(
          (sum, cell) => sum + cell.colSpan,
          0,
        )
        if (columns < 3) continue
        const wrapper = document.createElement('div')
        wrapper.dataset.columns = String(columns)
        table.replaceWith(wrapper)
        wrapper.append(table)
      }
    const byIndex = new Map(records.map((s) => [s.index, s]))
    const byPath = new Map(records.map((s) => [maybeDecode(String(s.raw.id)), s]))
    const idMap = new Map<string, HTMLElement>()
    for (const record of records)
      record.ids.forEach((value, id) => {
        if (!idMap.has(id)) idMap.set(id, value)
      })
    async function resolve(href: string, from?: SectionInfo) {
      const absolute = from?.raw.resolveHref?.(href) ?? href
      const [path, fragment] = absolute.split('#')
      const hash = maybeDecode(fragment || '')
      if (!path) return (hash ? (from?.ids.get(hash) ?? idMap.get(hash)) : from?.el) ?? null
      let record = byPath.get(maybeDecode(path))
      if (!record && book.resolveHref) {
        try {
          const resolved = await book.resolveHref(absolute)
          if (resolved) record = byIndex.get(resolved.index)
        } catch {
          return null
        }
      }
      return (hash ? (record?.ids.get(hash) ?? idMap.get(hash)) : null) ?? record?.el ?? null
    }
    let anchorId = 0
    for (const { element, href, section } of links) {
      signal?.throwIfAborted()
      if (/^https?:\/\//i.test(href)) {
        element.href = href
        continue
      }
      const destination = await resolve(href, section)
      if (destination) {
        if (!destination.id) destination.id = 'folio-section-' + ++anchorId
        element.setAttribute('href', '#' + destination.id)
      }
    }
    const chapters: FlowChapter[] = []
    async function addNav(items: NavNode[], depth = 0) {
      if (depth > 32) return
      for (const item of items) {
        const target = item.href ? await resolve(item.href) : null
        if (target && item.label) chapters.push({ label: clean(item.label), depth, target })
        if (item.subitems?.length) await addNav(item.subitems, depth + 1)
      }
    }
    if (book.toc) await addNav(book.toc)
    if (!chapters.length) {
      for (const record of records) {
        const headings = Array.from(
          record.el.querySelectorAll<HTMLElement>(markdown ? 'h1,h2,h3,h4,h5,h6' : 'h1,h2,h3'),
        )
        const min = Math.min(...headings.map((el) => Number(el.tagName.slice(1))))
        if (!headings.length && records.length > 1)
          chapters.push({
            label: record.title || 'Section ' + (record.index + 1),
            target: record.el,
            depth: 0,
          })
        for (const heading of headings) {
          const label = clean(heading.textContent || '')
          if (label)
            chapters.push({
              label: label.slice(0, 220),
              depth: Number(heading.tagName.slice(1)) - min,
              target: heading,
            })
        }
      }
    }
    // Begin at the main text. Cover pages and front matter remain reachable.
    const main = records.find((r) => r.body)
    const firstBody = book.landmarks?.find((l) => l.type?.includes('bodymatter'))
    const initial = info.starter
      ? (
          records.find((r) =>
            /(?:^|\/)(?:chapter-1|letter-1|book-1|a-scandal-in-bohemia|economy)\.xhtml$/.test(
              String(r.raw.id),
            ),
          ) ?? main
        )?.el
      : (firstBody && (await resolve(firstBody.href))) || main?.el
    return { kind: 'flow', content, chapters, initial, dispose }
  } catch (e) {
    dispose()
    throw e
  }
}
