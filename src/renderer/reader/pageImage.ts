import { loadImage, resizeImage } from '../books/media'
import type { TextIndex } from './text'
import css from './flow.css?inline'

export type PageStyle = { width: number; height: number; style: string }

// Render only the selected book range, with its ancestor structure intact.
// No screenshot of the chat, overlay, or neighboring pages is involved.
export async function pageImage(index: TextIndex, start: number, end: number, style: PageStyle) {
  if (end <= start) return
  const range = index.range({ start, end })
  let fragment: Node = range.cloneContents()
  let ancestor: Node | null = range.commonAncestorContainer
  if (ancestor.nodeType === Node.TEXT_NODE) ancestor = ancestor.parentNode
  while (ancestor && ancestor !== index.root) {
    const wrapper = ancestor.cloneNode(false)
    wrapper.appendChild(fragment)
    fragment = wrapper
    ancestor = ancestor.parentNode
  }
  const page = index.root.cloneNode(false) as HTMLElement
  page.append(fragment)
  page.style.cssText = style.style
  page.style.setProperty('--page-w', style.width + 'px')
  page.style.setProperty('--page-h', style.height + 'px')
  page.style.setProperty('--paper', '#ffffff')
  page.style.setProperty('--ink', '#201f1d')
  page.style.setProperty('--ink-sub', '#53514e')
  page.style.setProperty('--ink-accent', '#874021')
  page.style.setProperty('--ink-line', '#f0efed')
  Object.assign(page.style, {
    columnCount: 'auto',
    columnWidth: 'auto',
    height: 'auto',
    display: 'flow-root',
    color: '#201f1d',
  })
  for (const image of page.querySelectorAll('img')) {
    const original = index.images.find(
      (f) => f.offset >= start && f.offset < end && f.image.src === image.src,
    )?.image
    if (!original) {
      image.remove()
      continue
    }
    try {
      image.loading = 'eager'
      if (!original.complete) {
        original.loading = 'eager'
        await original.decode()
      }
      image.src = resizeImage(original, 1750)
      image.style.width = original.offsetWidth + 'px'
    } catch {
      image.replaceWith(image.alt)
    }
  }
  for (const link of page.querySelectorAll('a[href]')) link.setAttribute('href', '#')
  // Include the full width of a table or formula even if the reader has
  // panned to just a few columns. Keep extreme dimensions bounded.
  for (const viewport of page.querySelectorAll<HTMLElement>('[data-pan]')) {
    Object.assign(viewport.style, { overflow: 'visible', maxHeight: 'none', display: 'block' })
  }
  const margin = 23
  // Measuring this small isolated excerpt also covers partial paragraphs and
  // table rows that take slightly more height outside a CSS column.
  Object.assign(page.style, {
    position: 'absolute',
    top: '0',
    left: '-100000px',
    visibility: 'hidden',
  })
  document.body.append(page)
  const width =
    Math.min(Math.max(style.width, page.scrollWidth), Math.max(2400, style.width * 3)) + margin * 2
  const height = Math.min(Math.max(style.height, page.scrollHeight), style.height * 3) + margin * 2
  page.remove()
  Object.assign(page.style, {
    position: 'static',
    top: 'auto',
    left: 'auto',
    visibility: 'visible',
  })
  const ns = 'http://www.w3.org/2000/svg'
  const svg = document.createElementNS(ns, 'svg')
  const obj = document.createElementNS(ns, 'foreignObject')
  const root = document.createElement('div')
  const rules = document.createElement('style')
  const scale = 1750 / Math.max(width, height)
  svg.setAttribute('width', String(Math.round(width * scale)))
  svg.setAttribute('height', String(Math.round(height * scale)))
  svg.setAttribute('viewBox', '0 0 ' + width + ' ' + height)
  for (const [key, value] of Object.entries({ x: 0, y: 0, width, height }))
    obj.setAttribute(key, String(value))
  root.style.padding = margin + 'px'
  rules.textContent = '*{margin:0;box-sizing:border-box}' + css
  root.append(rules, page)
  obj.append(root)
  svg.append(obj)
  const data = new XMLSerializer().serializeToString(svg)
  const uri = await new Promise<string>((resolve, reject) => {
    const reader = new FileReader()
    reader.onload = () => resolve(reader.result as string)
    reader.onerror = () => reject(reader.error)
    reader.readAsDataURL(new Blob([data], { type: 'image/svg+xml' }))
  })
  return resizeImage(await loadImage(uri), 1750, 0.93)
}
