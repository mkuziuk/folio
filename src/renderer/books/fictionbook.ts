import { clean } from '../../shared/model'
import type { ZipContents } from './archive'
import type { Ebook } from './types'

// FictionBook 3 is an OPC package. Parts can be renamed, moved and URI-encoded.
// Follow local relationships through the archive map, including the MIME type
// overrides, without ever asking the browser to navigate a package target.
const decoded = (path: string) => {
  try {
    return decodeURIComponent(path)
  } catch {
    return path
  }
}
const xml = new DOMParser()
function elements(doc: Document | Element, tag: string) {
  return [...doc.getElementsByTagNameNS('*', tag)]
}
function value(doc: Document | Element | undefined, name: string) {
  return doc ? clean(elements(doc, name)[0]?.textContent ?? '') : ''
}
const href = (el: Element) =>
  el.getAttribute('href') || el.getAttributeNS('http://www.w3.org/1999/xlink', 'href') || ''
const tags: Record<string, string> = {
  'fb3-body': 'main',
  section: 'section',
  p: 'p',
  subtitle: 'h3',
  div: 'div',
  stanza: 'div',
  poem: 'blockquote',
  epigraph: 'blockquote',
  blockquote: 'blockquote',
  subscription: 'cite',
  caption: 'figcaption',
  pre: 'pre',
  notes: 'section',
  notebody: 'aside',
  annotation: 'section',
  table: 'table',
  tr: 'tr',
  td: 'td',
  th: 'th',
  ol: 'ol',
  ul: 'ul',
  li: 'li',
  em: 'em',
  strong: 'strong',
  underline: 'u',
  strikethrough: 's',
  sup: 'sup',
  sub: 'sub',
  span: 'span',
  code: 'code',
  br: 'br',
  a: 'a',
  note: 'a',
  img: 'img',
  marker: 'span',
  'empty-line': 'br',
  'paper-page-break': 'span',
}

function chapter(body: Document, images: Map<string, string>) {
  const doc = document.implementation.createHTMLDocument('')
  function copy(node: Node, parent: HTMLElement, level: number, depth: number, heading = false) {
    if (depth > 140) return
    if (node.nodeType === Node.TEXT_NODE) {
      parent.append(node.textContent ?? '')
      return
    }
    if (!(node instanceof Element)) return
    const name = node.localName
    if (
      ['script', 'style', 'object', 'iframe', 'video', 'audio', 'embed', 'template'].includes(name)
    )
      return
    const inHeading = name === 'title' || heading
    let tag = Object.hasOwn(tags, name) ? tags[name] : 'span'
    if (name === 'title')
      tag = ['notebody', 'li', 'blockquote', 'poem', 'stanza', 'table'].includes(
        node.parentElement?.localName ?? '',
      )
        ? 'h4'
        : 'h' + Math.max(1, Math.min(3, level + 1))
    if (heading && tag === 'p') {
      tag = 'span'
      if (parent.textContent?.trim()) parent.append(' ')
    }
    const el = doc.createElement(tag)
    const id = node.getAttribute('id') || node.getAttribute('name')
    if (id) el.id = id
    if (name === 'section' && level === 0 && node.previousElementSibling?.localName === 'section')
      el.dataset.forceBreak = 'true'
    if (name === 'note' || name === 'a') {
      const to = href(node)
      if (name === 'note') el.setAttribute('role', 'doc-noteref')
      if (to) el.setAttribute('href', name === 'note' && !to.startsWith('#') ? '#' + to : to)
    }
    if (name === 'img') {
      const source = images.get(node.getAttribute('src') ?? '')
      if (!source) return
      el.setAttribute('src', source)
      const alt = node.getAttribute('alt') || node.getAttribute('title')
      if (alt) el.setAttribute('alt', alt)
    }
    if (name === 'td' || name === 'th' || name === 'ol') {
      for (const field of ['colspan', 'rowspan', 'start']) {
        const attr = node.getAttribute(field)
        if (attr && /^\d{1,4}$/.test(attr)) el.setAttribute(field, attr)
      }
    }
    if (name === 'notebody') el.setAttribute('epub:type', 'footnote')
    parent.append(el)
    for (const child of node.childNodes)
      copy(child, el, level + Number(name === 'section'), depth + 1, inHeading)
    if (name === 'note' && !el.textContent?.trim()) el.textContent = '*'
  }
  copy(body.documentElement, doc.body, 0, 0)
  return doc.documentElement.outerHTML
}

export async function fictionBook3(zip: ZipContents): Promise<Ebook> {
  const { loader, files } = zip
  const paths = new Map([...files.keys()].map((path) => [decoded(path).toLowerCase(), path]))
  const lookup = (path: string) => paths.get(decoded(path).replace(/^\//, '').toLowerCase())
  function local(base: string, target: string) {
    if (!target || /^([a-z][a-z\d+.-]*:|\/\/)/i.test(target)) return
    try {
      const path = new URL(target, 'https://archive.invalid/' + base)
      if (path.origin === 'https://archive.invalid') return lookup(path.pathname)
    } catch {
      return
    }
  }
  async function part(path?: string) {
    const text = path && (await loader.loadText(path))
    if (!text) return
    if (/<!DOCTYPE/i.test(text)) throw new Error('Unsupported declaration in FictionBook 3.')
    const doc = xml.parseFromString(text, 'application/xml')
    if (doc.getElementsByTagName('parsererror').length)
      throw new Error('This FictionBook 3 document has invalid XML.')
    return doc
  }
  async function relationships(base: string) {
    const start = base.lastIndexOf('/') + 1
    const doc = await part(lookup(base.slice(0, start) + '_rels/' + base.slice(start) + '.rels'))
    const records: { id: string; type: string; path: string }[] = []
    for (const el of doc ? elements(doc, 'Relationship') : []) {
      const path = local(base, el.getAttribute('Target') ?? '')
      const type = el.getAttribute('Type')?.split('/').at(-1)?.toLowerCase()
      if (!path || !type || el.getAttribute('TargetMode') === 'External') continue
      records.push({ path, type, id: el.getAttribute('Id') ?? '' })
    }
    return records
  }
  const types = await part(lookup('[Content_Types].xml'))
  const overrides = new Map<string, string>(),
    defaults = new Map<string, string>()
  if (types) {
    for (const el of elements(types, 'Override')) {
      const path = lookup(el.getAttribute('PartName') ?? '')
      if (path) overrides.set(path, el.getAttribute('ContentType') ?? '')
    }
    for (const el of elements(types, 'Default'))
      defaults.set(
        (el.getAttribute('Extension') ?? '').toLowerCase(),
        el.getAttribute('ContentType') ?? '',
      )
  }
  const typePath = (name: string) =>
    [...overrides].find(([, mime]) => mime === 'application/fb3-' + name + '+xml')?.[0]
  const root = await relationships('')
  const descPath =
    root.find((r) => r.type === 'book')?.path ??
    typePath('description') ??
    lookup('fb3/description.xml')
  const description = await part(descPath)
  const core = await part(
    root.find((r) => r.type === 'core-properties')?.path ?? lookup('fb3/meta/core.xml'),
  )
  const descLinks = descPath ? await relationships(descPath) : []
  const bodyPath =
    descLinks.find((r) => r.type === 'body')?.path ?? typePath('body') ?? lookup('fb3/body.xml')
  if (!bodyPath) throw new Error('The FictionBook 3 package is missing its text.')
  const title = description ? value(elements(description, 'title')[0], 'main') : ''
  const authors = description
    ? elements(description, 'subject')
        .filter((el) => el.getAttribute('link') === 'author')
        .map((el) => value(el, 'main'))
        .filter(Boolean)
    : []
  const cover =
    root.find((r) => r.type === 'thumbnail')?.path ??
    descLinks.find((r) => r.type === 'cover')?.path
  const load = (path: string) => {
    const mime = overrides.get(path) ?? defaults.get(path.split('.').at(-1)?.toLowerCase() ?? '')
    return loader.loadBlob(path, mime?.startsWith('image/') ? mime : undefined)
  }
  return {
    metadata: {
      title: title || value(core, 'title'),
      author: authors.length ? authors : value(core, 'creator'),
      language: value(description, 'lang') || value(core, 'language'),
    },
    sections: [{ id: bodyPath, load: () => '', resolveHref: (ref) => ref }],
    loadBlob: load,
    getCover: () => (cover ? load(cover) : null),
    loadText: async () => {
      const doc = await part(bodyPath)
      if (!doc || doc.documentElement.localName !== 'fb3-body')
        throw new Error('This FictionBook 3 volume is missing a readable body.')
      const images = new Map(
        (await relationships(bodyPath))
          .filter((r) => r.type === 'image')
          .map((r) => [r.id, r.path]),
      )
      return chapter(doc, images)
    },
  }
}
