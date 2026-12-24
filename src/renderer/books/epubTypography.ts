import type { Ebook, ESection } from './types'

type Format = {
  caps?: string
  emphasis?: string
  align?: string
  display?: string
  padding?: number
  margin?: number
  indent?: number
  before?: number
  after?: number
}
type Declarations = { normal: Format; important?: Format }
type Rule = { selector: string; specificity: number; tag?: string; declarations: Declarations }

// Convert fixed lengths to reader-relative units. No expressions, variables,
// device units, negative margins or unbounded offsets reach the live document.
function em(value: string) {
  const match = /^(-?[\d.]+)(em|rem|px|pt)$/.exec(value)
  if (!match) return
  const n = Number(match[1]) / (match[2] === 'px' ? 16 : match[2] === 'pt' ? 12 : 1)
  if (Math.abs(n) <= 8) return n
}

function declarations(style: CSSStyleDeclaration, keepGaps = true): Declarations {
  const normal: Format = {}
  const important: Format = {}
  // CSSOM expands shorthands such as margin and font-variant for us.
  for (const name of style) {
    const value = style.getPropertyValue(name)
    const format = style.getPropertyPriority(name) ? important : normal
    switch (name) {
      case 'font-variant-caps':
        if (/^(normal|small-caps|all-small-caps)$/.test(value)) format.caps = value
        break
      case 'font-style':
        if (/^(normal|italic|oblique)$/.test(value)) format.emphasis = value
        break
      case 'text-align':
        if (/^(center|right|end|left|start|initial|justify)$/.test(value)) format.align = value
        break
      case 'display':
        if (/^(block|inline-block|inline)$/.test(value)) format.display = value
        break
      case 'text-indent':
      case 'padding-left':
      case 'padding-inline-start':
      case 'margin-left':
      case 'margin-inline-start':
      case 'margin-top':
      case 'margin-block-start':
      case 'margin-bottom':
      case 'margin-block-end': {
        const n = em(value)
        if (n === undefined) break
        if (name === 'text-indent') format.indent = n
        else if (n >= 0) {
          if (name.startsWith('padding')) format.padding = n
          else if (name === 'margin-left' || name === 'margin-inline-start') format.margin = n
          else if (!keepGaps) continue
          else if (name === 'margin-top' || name === 'margin-block-start') format.before = n
          else format.after = n
        }
      }
    }
  }
  return Object.keys(important).length ? { normal, important } : { normal }
}

// Match only simple, structural selectors on the original, inert chapter.
// Limit both selector depth and work per sheet. In particular no :has(),
// state-dependent selectors, generated content or nested selector lists.
function structuralSelector(selector: string) {
  if (selector.length > 200) return
  const tokens = selector.match(
    /[.#]?[\w-]+|\[(?:epub\\:type|role|class|type)(?:~?="[\w.:-]+")?\]|:(?:(?:first|last|only)-(?:child|of-type)|nth-(?:child|of-type)\(\d+\))|\s*[>+~]\s*|\s+|\*/g,
  )
  if (!tokens || tokens.length > 20 || tokens.join('') !== selector) return
  let specificity = 0
  let tag: string | undefined
  for (const token of tokens) {
    if (token[0] === '#') specificity += 1024
    else if ('.[:'.includes(token[0])) specificity += 32
    else if (/^[\w-]/.test(token)) {
      specificity++
      tag = token
    }
  }
  return { selector, specificity, tag }
}

const sheetLimit = 256 * 1024
const ruleLimit = 512

function parseSheet(css: string) {
  const rules: Rule[] = []
  // Constructed sheets ignore @import. Never adopt the sheet or attach a
  // publisher style element, even temporarily. Only inspect ordinary rules.
  const sheet = new CSSStyleSheet()
  sheet.replaceSync(css)
  for (const rule of sheet.cssRules) {
    if (!(rule instanceof CSSStyleRule)) continue
    // Reject the whole list if a comma belongs to an unsupported function
    // or attribute value. Never treat part of a selector as a separate rule.
    const selectors = rule.selectorText
      .split(',')
      .map((part) => structuralSelector(part.trim().replaceAll('[epub|type', '[epub\\:type')))
    if (!selectors.every((selector) => selector !== undefined)) continue
    // Keep targeted gaps (stanzas, scene breaks) without importing a book's
    // default paragraph spacing. A bare tag rule still supplies indents.
    const targeted = selectors.every(({ selector }) => /[.#\[:+~]/.test(selector))
    const values = declarations(rule.style, targeted)
    if (!Object.keys(values.normal).length && !values.important) continue
    for (const selector of selectors) {
      rules.push({ ...selector, declarations: values })
      if (rules.length >= ruleLimit) return rules
    }
  }
  return rules
}

// Scale the whole indent ladder together on narrow pages. A hanging first
// line always has enough padding to bring it back inside the text column.
function offset(n: number) {
  if (!n) return '0'
  const size = Math.abs(n)
  const distance = `min(${size}em, calc(var(--page-w) * ${size} / 18))`
  return n < 0 ? `calc(-1 * ${distance})` : distance
}

function apply(el: HTMLElement, format: Format, remaining: number) {
  const { style, localName: tag } = el
  if (format.caps) {
    style.fontVariantCaps = format.caps
    if (format.caps !== 'normal') style.fontSynthesisSmallCaps = 'auto'
  }
  if (format.emphasis && !(format.emphasis === 'italic' && (tag === 'em' || tag === 'i')))
    style.fontStyle = format.emphasis
  const line = format.display === 'block' && (tag === 'span' || tag === 'cite')
  if (line) el.dataset.line = ''
  if (format.align === 'center' || format.align === 'right' || format.align === 'end')
    style.textAlign = format.align
  else if (format.align && el.parentElement?.style.textAlign) style.textAlign = 'start'
  if (!line && tag !== 'p' && tag !== 'div') return 0
  if (format.display === 'inline-block' && el.parentElement?.style.textAlign === 'center')
    el.dataset.stanza = ''
  // Nested blocks share the same eight-em limit. Otherwise a few legal
  // insets can add up to more than a whole column at large text sizes.
  const indent = Math.max(-remaining, format.indent ?? 0)
  const inset = Math.min(remaining, Math.max(-indent, (format.padding ?? 0) + (format.margin ?? 0)))
  if (inset) style.paddingInlineStart = offset(inset)
  if (format.indent !== undefined) style.textIndent = offset(Math.min(remaining - inset, indent))
  if (format.before) style.marginBlockStart = Math.min(3, format.before) + 'em'
  if (format.after)
    style.marginBlockEnd = `max(var(--book-paragraph), ${Math.min(3, format.after)}em)`
  return inset
}

export function epubTypography(book: Ebook) {
  if (!book.getSize || !book.loadText) return
  const { getSize, loadText } = book
  const sheets = new Map<string, Rule[]>()
  let budget = 1024 * 1024
  async function linked(href: string, section: ESection) {
    if (!section.resolveHref || !href || /^(?:[a-z][\w+.-]*:|\/\/)/i.test(href)) return
    const path = section.resolveHref(href).split('#')[0]
    if (!/\.css$/i.test(path) || /^(?:[a-z][\w+.-]*:|\/\/)/i.test(path)) return
    if (sheets.has(path)) return sheets.get(path)
    const size = getSize(path)
    if (!size || size > sheetLimit || size > budget || sheets.size >= 128) return
    budget -= size
    sheets.set(path, [])
    const css = await loadText(path)
    if (css) sheets.set(path, parseSheet(css))
    return sheets.get(path)
  }

  return async (doc: Document, section: ESection) => {
    const rules: Rule[] = []
    let remaining = sheetLimit
    for (const el of doc.querySelectorAll('style, link[rel~="stylesheet" i]')) {
      if (
        !(el instanceof HTMLLinkElement || el instanceof HTMLStyleElement) ||
        el.hasAttribute('disabled') ||
        (el instanceof HTMLLinkElement && el.relList.contains('alternate')) ||
        (el.type && el.type.toLowerCase() !== 'text/css') ||
        !/^(?:all|screen)?$/i.test(el.media.trim())
      )
        continue
      try {
        let sheet: Rule[] | undefined
        if (el instanceof HTMLLinkElement)
          sheet = await linked(el.getAttribute('href')?.trim() ?? '', section)
        else {
          const css = el.textContent
          if (css.length > remaining) continue
          remaining -= css.length
          sheet = parseSheet(css)
        }
        if (sheet) rules.push(...sheet.slice(0, ruleLimit - rules.length))
        if (rules.length === ruleLimit) break
      } catch {
        // A missing or malformed optional stylesheet must never prevent reading.
      }
    }
    const matches = new WeakMap<Element, Declarations>()
    // Reuse the parsed declarations for the common single-rule case. Large
    // shared stylesheets often have many rules for absent tags (e.g. tables).
    const absent = new Set<string>()
    let remainingMatches = 100_000
    for (const rule of rules.sort((a, b) => a.specificity - b.specificity)) {
      const { tag, selector, declarations: next } = rule
      if (tag && (absent.has(tag) || !doc.getElementsByTagName(tag)[0])) {
        absent.add(tag)
        continue
      }
      const elements = doc.querySelectorAll(selector)
      if (elements.length > remainingMatches) break
      remainingMatches -= elements.length
      for (const el of elements) {
        const previous = matches.get(el)
        matches.set(
          el,
          previous
            ? {
                normal: { ...previous.normal, ...next.normal },
                important: { ...previous.important, ...next.important },
              }
            : next,
        )
      }
    }
    return (original: HTMLElement, copy: HTMLElement, remaining: number) => {
      const match = matches.get(original)
      if (original.hasAttribute('style')) {
        const inline = declarations(original.style)
        return apply(
          copy,
          { ...match?.normal, ...inline.normal, ...match?.important, ...inline.important },
          remaining,
        )
      }
      if (!match) return 0
      return apply(
        copy,
        match.important ? { ...match.normal, ...match.important } : match.normal,
        remaining,
      )
    }
  }
}
