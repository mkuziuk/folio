import type { Ebook, ESection } from './types'

const maxSheetSize = 256 * 1024

type Typography = {
  indent?: number
  padding?: number
  margin?: number
  gap?: number
  align?: string
  caps?: string
  face?: string
  display?: string
}
type Rule = { selector: string; specificity: number; style: Typography }

// Only literal lengths. Express fixed units relative to the reader's font.
function em(value: string) {
  const match = /^(-?[\d.]+)(r?em|px|pt)$/.exec(value)
  if (!match) return
  const n = Number(match[1]) / (match[2] === 'px' ? 16 : match[2] === 'pt' ? 12 : 1)
  if (Math.abs(n) <= 8) return n
}

function typography(css: CSSStyleDeclaration) {
  const style: Typography = {}
  const indent = em(css.textIndent)
  const padding = em(css.paddingInlineStart || css.paddingLeft)
  const margin = em(css.marginInlineStart || css.marginLeft)
  const gap = em(css.marginBlockStart || css.marginTop)
  if (indent !== undefined) style.indent = indent
  if (padding !== undefined) style.padding = padding
  if (margin !== undefined && margin >= 0) style.margin = margin
  if (gap !== undefined && gap >= 0) style.gap = Math.min(2, gap)
  if (['start', 'initial', 'center', 'right', 'end'].includes(css.textAlign))
    style.align = css.textAlign === 'initial' ? 'start' : css.textAlign
  if (['small-caps', 'all-small-caps', 'normal'].includes(css.fontVariantCaps))
    style.caps = css.fontVariantCaps
  if (['italic', 'normal'].includes(css.fontStyle)) style.face = css.fontStyle
  if (['block', 'inline-block', 'inline'].includes(css.display)) style.display = css.display
  return style
}

// A constructed sheet parses declarations without loading imports or attaching
// any CSS to the app. Match a small selector subset on the inert chapter only.
function rules(text: string) {
  const sheet = new CSSStyleSheet()
  sheet.replaceSync(text)
  const result: Rule[] = []
  const semantic = /\[epub\\:type~?="[\w:.-]+"\]/g
  for (const rule of sheet.cssRules) {
    if (!(rule instanceof CSSStyleRule)) continue
    const style = typography(rule.style)
    if (!Object.keys(style).length) continue
    // Avoid splitting inside functions, escaped identifiers or quoted strings.
    const selectors = rule.selectorText.replaceAll('[epub|type', '[epub\\:type')
    if (/[()"\\]/.test(selectors.replace(semantic, ''))) continue
    for (const part of selectors.split(',')) {
      if (result.length >= 512) return result
      const selector = part.trim()
      const simple = selector
        .replace(semantic, '.type')
        .replace(/:(first|last|only)-child\b/g, '.child')
      if (!/^[\w.#* +>-]{1,160}$/.test(simple) || simple.split(/\s+/).length > 9) continue
      const specificity =
        (simple.match(/#/g)?.length ?? 0) * 10000 +
        (simple.match(/\./g)?.length ?? 0) * 100 +
        (simple.match(/(?:^| )[a-z]/gi)?.length ?? 0)
      result.push({ selector, specificity, style })
    }
  }
  return result
}

function apply(original: HTMLElement, el: HTMLElement, style: Typography) {
  const { align, face, caps, display, indent = 0, padding = 0, margin = 0, gap } = style
  if (caps) el.style.fontVariantCaps = caps
  if (face) el.style.fontStyle = face
  // Generic prose keeps the reader's justification and paragraph spacing.
  const verse =
    (gap || align === 'start') &&
    el.localName === 'p' &&
    (el.parentElement?.localName === 'blockquote' || original.querySelector('br,span'))
  if (align && (align !== 'start' || verse || el.parentElement?.style.textAlign === 'center'))
    el.style.textAlign = align
  if (display === 'block' && el.matches('span,cite')) el.dataset.line = 'true'
  if (el.localName !== 'p' && !el.dataset.line) return
  // Center shrink-wrapped stanzas without creating an unbreakable inline box.
  if (display === 'inline-block' && el.parentElement?.style.textAlign === 'center')
    el.dataset.stanza = 'true'
  if (gap && verse && el.previousElementSibling?.localName === 'p')
    el.style.marginBlockStart = gap + 'em'
  // Scale all steps together on narrow pages. Reserve the hanging part even
  // if the publisher supplied a negative indent without matching padding.
  const inset = Math.min(8, Math.max(-indent, padding + margin))
  if (inset) el.style.paddingInlineStart = 'calc(' + inset + ' * var(--indent-step))'
  if (style.indent !== undefined)
    el.style.textIndent =
      !inset && indent <= 2 ? indent + 'em' : 'calc(' + indent + ' * var(--indent-step))'
}

export function epubTypography(book: Ebook) {
  const { getSize, loadText } = book
  if (!getSize || !loadText) return
  const cache = new Map<string, Rule[]>()
  const matches = new WeakMap<Element, Typography>()
  const prepare = async (doc: Document, section: ESection) => {
    const styles: Rule[] = []
    let sheets = 0
    for (const node of doc.querySelectorAll('style, link[rel~="stylesheet" i]')) {
      if (++sheets > 32 || styles.length >= 1024) break
      if (
        node.hasAttribute('disabled') ||
        !/^(?:all|screen)?$/i.test(node.getAttribute('media') || '')
      )
        continue
      if (node.localName === 'style') {
        const text = node.textContent || ''
        if (text.length <= maxSheetSize) styles.push(...rules(text))
        continue
      }
      const href = node.getAttribute('href')?.trim()
      if (!href || !section.resolveHref || /^(?:[a-z][\w+.-]*:|\/\/)/i.test(href)) continue
      try {
        const path = section.resolveHref(href).split('#')[0]
        if (!cache.has(path)) {
          const size = getSize(path)
          if (!size || size > maxSheetSize || cache.size >= 128) continue
          cache.set(path, rules((await loadText(path)) || ''))
        }
        styles.push(...cache.get(path)!)
      } catch {
        // Missing or damaged optional styles must not prevent reading.
      }
    }
    for (const { selector, style } of styles.sort((a, b) => a.specificity - b.specificity)) {
      for (const el of doc.querySelectorAll(selector)) {
        const previous = matches.get(el)
        matches.set(el, previous ? { ...previous, ...style } : style)
      }
    }
  }
  function copy(original: HTMLElement, el: HTMLElement) {
    let style = matches.get(original)
    if (original.hasAttribute('style')) style = { ...style, ...typography(original.style) }
    if (style) apply(original, el, style)
  }
  return { prepare, copy }
}
