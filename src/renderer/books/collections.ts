import { clean, identify, titleFromName } from '../../shared/model'
import type { FileInfo } from '../../shared/model'
import type { Ebook } from './types'
import { hasImagePath, type ZipContents } from './archive'
import { simpleDocument, simpleMetadata } from './flow'

const byName = new Intl.Collator(undefined, { numeric: true, sensitivity: 'base' })
const internalPath = (from: string, href: string) => {
  // Never fetch a URL here. Resolve relative paths only within the ZIP's file map.
  try {
    const url = new URL(
      href,
      'https://archive.invalid/' + from.split('/').map(encodeURIComponent).join('/'),
    )
    if (url.origin !== 'https://archive.invalid') return ''
    return decodeURI(url.pathname.slice(1)) + url.hash
  } catch {
    return ''
  }
}

export async function zippedDocument(zip: ZipContents, info: FileInfo): Promise<Ebook | null> {
  const files = [...zip.files.keys()].filter((name) => !/(^|\/)__MACOSX\/|(^|\/)\./.test(name))
  const html = files.filter((name) => identify(name) === 'html')
  const texts = files.filter((name) => ['markdown', 'text'].includes(identify(name) ?? ''))
  const images = files.filter(hasImagePath)
  if (!html.length && !texts.length) return null
  const sidecar = /(^|\/)(?:credits|readme|license|description|notes|info)\.[^.]+$/i
  const manuscript = texts.some((t) => identify(t) === 'markdown' && !sidecar.test(t))
  if (
    !html.length &&
    !manuscript &&
    info.extension === 'zip' &&
    images.length &&
    (texts.every((t) => sidecar.test(t)) || images.length > 2)
  )
    return null
  const names = (html.length ? html : texts).sort((a, b) => {
    const start = /(?:^|\/)index\.[^.]+$/i
    return Number(start.test(b)) - Number(start.test(a)) || byName.compare(a, b)
  })
  let cover = images.find((f) => /(^|\/)(?:cover|front|folder)\.[^.]+$/i.test(f))
  let title = '',
    author = '',
    language = ''
  const opf = files.find((name) => /\.opf$/i.test(name))
  if (opf) {
    const xml = await zip.loader.loadText(opf)
    const doc = new DOMParser().parseFromString(xml ?? '', 'application/xml')
    const get = (name: string) => clean(doc.getElementsByTagNameNS('*', name)[0]?.textContent ?? '')
    title = get('title')
    author = get('creator')
    language = get('language')
    const manifest = new Map<string, string>()
    for (const node of doc.getElementsByTagNameNS('*', 'item')) {
      const path = internalPath(opf, node.getAttribute('href') ?? '')
      manifest.set(node.getAttribute('id') ?? '', path)
      if (node.getAttribute('properties')?.includes('cover-image') && zip.files.has(path))
        cover = path
    }
    const spine = Array.from(doc.getElementsByTagNameNS('*', 'itemref'), (item) =>
      manifest.get(item.getAttribute('idref') ?? ''),
    )
    const ordered = spine.filter((name): name is string => !!name && names.includes(name))
    if (ordered.length) names.splice(0, names.length, ...new Set(ordered))
  }
  async function read(name: string) {
    const blob = await zip.loader.loadBlob(name)
    if (!blob) throw new Error('The zipped chapter could not be found.')
    return simpleDocument(new File([blob], name), { ...info, format: identify(name)! })
  }
  const first = await read(names[0])
  const meta = simpleMetadata(first, info)
  if (!cover) {
    const src = first.querySelector('img')?.getAttribute('src')
    if (src) {
      const path = internalPath(names[0], src)
      if (zip.files.has(path)) cover = path
    }
  }
  return {
    markdown: names.every((name) => identify(name) === 'markdown'),
    metadata: {
      title: title || meta.title || titleFromName(info.name),
      author: author || meta.author,
      language,
    },
    sections: names.map((name) => ({
      id: name,
      load: () => '',
      resolveHref: (href) => internalPath(name, href),
    })),
    loadText: async (name) =>
      (name === names[0] ? first : await read(name)).documentElement.outerHTML,
    loadBlob: zip.loader.loadBlob,
    getCover: () => (cover ? zip.loader.loadBlob(cover) : null),
  }
}
