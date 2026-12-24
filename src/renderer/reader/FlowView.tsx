import { useLayoutEffect, useRef } from 'react'
import { clamp, clean, highlightColors } from '../../shared/model'
import type {
  Box,
  Clip,
  Location,
  Mark,
  Position,
  ReaderSettings,
  TextSpan,
} from '../../shared/model'
import { fullImage } from '../../shared/geometry'
import { resizeImage } from '../books/media'
import type { Chapter, FlowSource } from '../books/types'
import { useCurrent } from '../components/UI'
import { addHighlight, findInText, noteMatch, passageExcerpt, TextIndex } from './text'
import type { BookPages, FindOptions, Hit, ViewPort, ViewProps } from './viewer'
import {
  scrollEdges,
  scrollMotion,
  chapterAt,
  displayRect,
  emptySelection,
  pageLabel,
  selectedRange,
  wheelZoom,
} from './viewer'
import { pageImage, type PageStyle } from './pageImage'
import { SectionPages } from './sectionPages'
import './flow.css'

type Props = ViewProps & {
  source: FlowSource
  enlarge: (clip: Clip, illustration: HTMLImageElement, view: Box) => void
}
type Frames = { host: HTMLDivElement; clip: HTMLDivElement; track: HTMLDivElement }
const indexes = new WeakMap<FlowSource, TextIndex>()

export const fontStack = (font: ReaderSettings['font']) =>
  font === 'System'
    ? '-apple-system, system-ui, sans-serif'
    : '"' +
      font +
      '", ' +
      (font === 'Helvetica Neue' ? 'sans-serif' : font === 'Menlo' ? 'monospace' : 'Georgia, serif')

class FlowLayout implements ViewPort {
  private index: TextIndex
  private chapters: Chapter[] = []
  private width = 0
  private height = 0
  private stride = 0
  private pages = 1
  private page = 1
  private spread = 1
  private pageOffsets = new Map<number, number>()
  private wideContent: HTMLElement[]
  private scroll = false
  private anchor: number | undefined
  private scrollFrame = 0
  private resizeFrame = 0
  private observer: ResizeObserver
  private illustrations?: IntersectionObserver
  private handlers = new AbortController()
  private ready = false
  private marks: Mark[] = []
  private highlight?: TextSpan
  private lastGeometry = ''
  private beforeReflow?: () => void
  private sections?: SectionPages
  private finish?: () => void
  private movedWhileOpening = false
  private openingTop = 0

  constructor(
    private source: FlowSource,
    private frames: Frames,
    private props: () => Props,
  ) {
    const { host, clip } = frames
    this.index = indexes.get(source) ?? new TextIndex(source.content)
    indexes.set(source, this.index)
    this.wideContent = [
      ...source.content.querySelectorAll<HTMLElement>('[data-columns],[data-equation]'),
    ]
    const { position } = props().book
    this.anchor =
      position?.offset ?? (source.initial ? this.index.start(source.initial) : undefined)
    this.page = position?.page ?? 1
    this.observer = new ResizeObserver(() => this.schedule())
    this.observer.observe(host)
    const options = { signal: this.handlers.signal }
    const request = () => this.schedule(true)
    if (source.deferred.size) {
      this.illustrations = new IntersectionObserver(
        (entries, observer) => {
          for (const { target, isIntersecting } of entries) {
            if (!isIntersecting || !(target instanceof HTMLImageElement)) continue
            observer.unobserve(target)
            void source.deferred.get(target)?.()
          }
        },
        { root: clip, rootMargin: '100%' },
      )
      for (const image of source.deferred.keys()) this.illustrations.observe(image)
    }
    for (const { image } of this.index.images)
      if (!image.complete && image.loading !== 'lazy') {
        image.addEventListener('load', request, options)
        image.addEventListener('error', request, options)
      }
    clip.addEventListener('scroll', this.onScroll, options)
    host.addEventListener('focusin', this.onFocus, options)
    host.addEventListener('click', this.onClick, options)
    host.addEventListener('wheel', this.onWheel, { ...options, passive: false })
    host.addEventListener('mouseup', this.onSelect, options)
    host.addEventListener('contextmenu', this.onContext, options)
    document.addEventListener('keyup', this.onKeyUp, options)
    this.layout(true)
  }
  dispose() {
    this.sections?.dispose()
    cancelAnimationFrame(this.scrollFrame)
    cancelAnimationFrame(this.resizeFrame)
    this.handlers.abort()
    this.observer.disconnect()
    this.illustrations?.disconnect()
    this.frames.track.replaceChildren()
    for (const color of highlightColors) CSS.highlights.delete('rillo-' + color)
    this.clearFind()
  }
  private schedule(refresh = false) {
    if (refresh) this.lastGeometry = ''
    cancelAnimationFrame(this.resizeFrame)
    this.resizeFrame = requestAnimationFrame(() => this.layout())
  }
  layout(force = false) {
    const { host, clip, track } = this.frames
    if (!host.clientWidth || !host.clientHeight) return
    const { settings } = this.props()
    const { font, fontSize, lineHeight, width, justify, hyphenate, spacing, paragraph, mode } =
      settings
    const body = this.source.content
    const spread = mode === 'spread' && host.clientWidth >= 580 ? 2 : 1
    const margin = clamp(Math.round(host.clientWidth * 0.068), 24, 75)
    // In scroll mode the viewport runs right up to the controls. Only
    // discrete pages need a little space around the first and last lines.
    const vpad = mode === 'scroll' ? 0 : clamp(Math.round(host.clientHeight * 0.012), 6, 12)
    const gap = spread > 1 ? clamp(Math.round(host.clientWidth * 0.068), 40, 110) : 64
    const pageHeight = Math.max(80, host.clientHeight - 2 * vpad)
    const pageWidth = Math.min(
      width,
      Math.floor((host.clientWidth - 2 * margin - gap * (spread - 1)) / spread),
    )
    const geometry = [
      pageWidth,
      pageHeight,
      gap,
      spread,
      font,
      fontSize,
      lineHeight,
      justify,
      hyphenate,
      spacing,
      paragraph,
      mode,
    ].join(',')
    if (!force && this.lastGeometry === geometry) return
    this.beforeReflow?.()
    this.sections?.dispose()
    this.sections = undefined
    this.finish = undefined
    this.beforeReflow = undefined
    this.lastGeometry = geometry
    this.spread = spread
    this.scroll = mode === 'scroll'
    this.height = pageHeight
    this.width = pageWidth
    this.stride = this.width + gap
    host.dataset.mode = this.scroll ? 'scroll' : this.spread === 2 ? 'spread' : 'single'
    host.style.setProperty('--page-h', this.height + 'px')
    host.style.setProperty('--page-w', this.width + 'px')
    host.style.setProperty('--gutter', gap + 'px')
    body.style.setProperty('--book-font', fontStack(font))
    body.style.setProperty('--book-size', fontSize + 'px')
    body.style.setProperty('--book-spacing', spacing + 'em')
    body.style.setProperty('--book-leading', String(lineHeight))
    body.style.setProperty('--book-paragraph', paragraph + 'em')
    body.style.setProperty('--book-justify', justify ? 'justify' : 'start')
    body.style.setProperty('--book-hyphenate', hyphenate ? 'auto' : 'manual')
    clip.style.width = this.scroll ? '100%' : this.stride * this.spread - gap + 'px'
    clip.style.height = this.height + 'px'
    track.style.width = this.width + 'px'
    for (const element of this.wideContent) {
      if (element.dataset.columns) {
        element.toggleAttribute(
          'data-wide',
          Number(element.dataset.columns) * fontSize * 5.25 > pageWidth,
        )
      }
    }
    // Measure the empty host first. Reading its size after mounting an
    // unstyled EPUB forces the browser to lay out every chapter twice.
    if (body.parentNode !== track) track.replaceChildren(body)
    // Batch measurements to avoid a document reflow for every formula.
    const overflow = this.wideContent.map((element) => {
      // MathML glyphs and annotations can extend the reported scroll area
      // by a few pixels even when the equation itself fits comfortably.
      const equation = element.dataset.equation
      const math = equation && element.firstElementChild?.getBoundingClientRect()
      const x = (math ? math.width : element.scrollWidth) > element.clientWidth + 1
      const y = math
        ? !this.scroll && equation === 'block' && math.height > element.clientHeight + 1
        : element.scrollHeight > element.clientHeight + 1
      return { x, y }
    })
    this.wideContent.forEach((element, i) => {
      const { x, y } = overflow[i]
      element.toggleAttribute('data-pan', x || y)
      element.toggleAttribute('data-pan-y', y)
      if (x || y) {
        element.tabIndex = 0
        element.setAttribute('role', 'region')
        const message = element.dataset.columns ? 'Scrollable table' : 'Scrollable equation'
        element.setAttribute('aria-label', message)
        element.title = message + ' · Swipe or use the arrow keys to see more'
      } else {
        for (const attribute of ['tabindex', 'role', 'aria-label', 'title'])
          element.removeAttribute(attribute)
      }
    })
    if (
      this.source.sectioned &&
      !this.wideContent.length &&
      (this.anchor !== undefined || this.page === 1)
    ) {
      const { book } = this.props()
      const sections = new SectionPages(this.index, {
        key: [book.contentHash ?? book.id, geometry, devicePixelRatio].join('/'),
        stride: this.stride,
        gap,
        height: this.height,
        scroll: this.scroll,
        spread,
        anchor: this.anchor ?? 0,
        chapters: this.source.chapters.length,
      })
      this.sections = sections
      const finish = () => {
        this.finish = undefined
        if (sections.finish()) {
          this.complete(sections.pages, gap)
          sections.save(this.chapters.map((c) => c.page))
        }
      }
      if (sections.cachedChapters) {
        this.complete(sections.pages, gap, sections.cachedChapters)
      } else if (this.ready) {
        finish()
        return
      } else {
        this.finish = finish
        const position = this.anchor !== undefined ? this.coordinate(this.anchor) : 0
        if (this.scroll) {
          clip.scrollTop = position
          this.openingTop = clip.scrollTop
        } else {
          track.style.width = (sections.pages + spread - 1) * this.stride - gap + 'px'
          clip.scrollLeft = Math.floor((position + gap / 2) / this.stride) * this.stride
        }
        host.dataset.paginating = 'true'
      }
      sections.start(finish)
      return
    }
    this.complete(
      this.scroll
        ? Math.max(1, Math.ceil(body.scrollHeight / this.height))
        : Math.max(1, Math.round((body.scrollWidth + gap) / this.stride)),
      gap,
    )
  }
  private complete(pages: number, gap: number, chapterPages?: number[]) {
    const { host, track } = this.frames
    delete host.dataset.paginating
    this.pages = pages
    if (!this.scroll) track.style.width = (this.pages + this.spread - 1) * this.stride - gap + 'px'
    this.pageOffsets.clear()
    this.chapters = this.source.chapters.map(({ target, label, depth }, i) => {
      const offset = this.index.visibleChar(this.index.start(target))
      return { offset, label, depth, page: chapterPages?.[i] ?? this.pageFor({ page: 1, offset }) }
    })
    const destination =
      this.anchor !== undefined ? this.pageFor({ page: this.page, offset: this.anchor }) : this.page
    this.show(destination, false, this.anchor)
    this.ready = true
    host.dataset.ready = 'true'
  }

  private coordinate(offset: number) {
    this.sections?.reveal(this.index.visibleChar(offset))
    const origin = this.source.content.getBoundingClientRect()
    const rect = this.index.rect(offset)
    return this.scroll ? rect.top - origin.top : rect.left - origin.left
  }
  pageFor(location: Location) {
    this.finish?.()
    if (location.offset === undefined) return clamp(location.page, 1, this.pages)
    const value = this.coordinate(location.offset)
    const page = this.scroll
      ? Math.floor((value + 1) / this.height) + 1
      : Math.floor((value + (this.stride - this.width) / 2) / this.stride) + 1
    return clamp(page, 1, this.pages)
  }
  private offsetAt(value: number) {
    const bounds = this.sections?.bounds(value)
    if (value <= 0) return this.index.visibleChar(bounds?.low ?? 0)
    // Browser line breaking handles ligatures, images, footnotes and widows.
    // Bisect over its actual geometry rather than estimating words per page.
    let low = bounds?.low ?? 0,
      high = bounds?.high ?? this.index.text.length
    while (low < high) {
      const mid = Math.floor((low + high) / 2)
      if (this.coordinate(mid) < value - 0.6) low = mid + 1
      else high = mid
    }
    return this.index.visibleChar(low)
  }
  private offset(page: number) {
    this.finish?.()
    if (page > this.pages) return this.index.text.length
    if (!this.pageOffsets.has(page)) {
      const value = this.scroll
        ? (page - 1) * this.height
        : (page - 1) * this.stride - (this.stride - this.width) / 2
      this.pageOffsets.set(page, this.offsetAt(value))
    }
    return this.pageOffsets.get(page)!
  }
  locationFor(page: number) {
    return { page, offset: this.offset(page) }
  }
  pageAt(x: number, y: number) {
    const { clip } = this.frames
    const rect = clip.getBoundingClientRect()
    if (this.scroll) {
      const pos = clip.scrollTop + y - rect.top
      return {
        page: clamp(Math.floor(pos / this.height) + 1, 1, this.pages),
        offset: this.offsetAt(pos),
      }
    }
    const page = this.page + (this.spread === 2 && x > rect.left + rect.width / 2 ? 1 : 0)
    return this.locationFor(Math.min(page, this.pages))
  }
  private report() {
    const offset = this.anchor ?? this.offset(this.page)
    const chapter = chapterAt(this.chapters, {
      page: this.page,
      offset: Math.max(offset, this.offset(this.page) + 2),
    })
    const progress = this.index.text.length ? offset / this.index.text.length : 0
    const fraction = clamp(this.page > 1 ? Math.max(progress, 0.001) : 0, 0, 1)
    const position: Position = { page: this.page, pages: this.pages, offset, chapter, fraction }
    this.props().report({
      position,
      chapters: this.chapters,
      spread: this.spread,
      scrolling: this.scroll ? scrollEdges(this.frames.clip) : undefined,
    })
  }

  private show(n: number, motion: boolean, target?: number, align = false) {
    const { clip, track } = this.frames
    const next = clamp(Math.round(n), 1, this.pages)
    const previous = this.page
    this.page = next
    this.sections?.bounds((next - 1) * (this.scroll ? this.height : this.stride))
    this.anchor = target ?? this.offset(next)
    if (this.scroll) {
      clip.scrollLeft = 0
      const top =
        target === undefined
          ? (next - 1) * this.height
          : this.coordinate(target) - (align ? this.height * 0.16 : 0)
      clip.scrollTop = Math.max(0, top)
      this.page = this.scrollPage()
    } else {
      clip.scrollTop = 0
      clip.scrollLeft = (next - 1) * this.stride
      if (
        motion &&
        previous !== next &&
        this.props().settings.pageMotion &&
        !matchMedia('(prefers-reduced-motion: reduce)').matches
      ) {
        for (const a of track.getAnimations()) a.cancel()
        track.animate(
          [
            { opacity: 0.42, transform: 'translateX(' + (next > previous ? 12 : -12) + 'px)' },
            { opacity: 1, transform: 'none' },
          ],
          { duration: 148, easing: 'ease-out' },
        )
      }
    }
    this.report()
  }
  private scrollPage() {
    const { clip } = this.frames
    if (clip.scrollTop + clip.clientHeight >= clip.scrollHeight - 1) return this.pages
    return clamp(Math.floor((clip.scrollTop + 1) / this.height) + 1, 1, this.pages)
  }
  private onScroll = () => {
    if (!this.scroll) return
    if (this.finish) {
      const { scrollTop } = this.frames.clip
      if (scrollTop !== this.openingTop) {
        this.openingTop = scrollTop
        this.movedWhileOpening = true
        this.anchor = this.offsetAt(scrollTop)
      }
      return
    }
    if (!this.ready) return
    cancelAnimationFrame(this.scrollFrame)
    this.scrollFrame = requestAnimationFrame(() => {
      if (!this.scroll) return
      this.page = this.scrollPage()
      this.anchor = this.offsetAt(this.frames.clip.scrollTop)
      this.report()
    })
  }
  finishNavigation() {
    // Closing immediately after an early page turn still saves that turn.
    if (this.movedWhileOpening) this.finish?.()
  }
  turn(direction: number) {
    if (this.scroll) {
      const clip = this.frames.clip
      clip.scrollBy({
        top: direction * Math.round(this.height * 0.9),
        behavior: scrollMotion(this.props().settings),
      })
      return
    }
    if (this.finish && this.sections) {
      const clip = this.frames.clip
      const column = Math.round(clip.scrollLeft / this.stride) + direction * this.spread
      if (column >= 0 && column + this.spread <= this.sections.pages) {
        clip.scrollLeft = column * this.stride
        this.movedWhileOpening = true
        this.anchor = this.offsetAt(clip.scrollLeft - (this.stride - this.width) / 2)
        return
      }
      this.finish()
    }
    if (
      (direction > 0 && this.page + this.spread > this.pages) ||
      (direction < 0 && this.page <= 1)
    )
      return
    this.go({ page: this.page + direction * this.spread })
  }
  keep(location: Location) {
    const p = this.pageFor(location)
    if (p >= this.page && p < this.page + this.spread && location.offset !== undefined)
      this.anchor = location.offset
  }
  go(location: Location, hit?: TextSpan) {
    emptySelection()
    this.clearFind()
    const page = this.pageFor(location)
    this.show(page, true, location.offset, !!hit)
    if (hit) {
      this.highlight = hit
      const range = this.index.range(hit)
      addHighlight('rillo-find', [range])
      const pan = (
        range.startContainer instanceof Element
          ? range.startContainer
          : range.startContainer.parentElement
      )?.closest<HTMLElement>('[data-pan]')
      if (pan) {
        const frame = pan.getBoundingClientRect(),
          match = range.getBoundingClientRect()
        pan.scrollBy({
          left: match.left - frame.left - Math.max(0, (frame.width - match.width) / 2),
          top: match.top - frame.top - frame.height * 0.35,
        })
      }
    }
  }
  private pageStyle(): PageStyle {
    return { width: this.width, height: this.height, style: this.source.content.style.cssText }
  }
  // Pin page references and the spoiler boundary for the lifetime of a turn.
  // Compute a complete page map only if typography or window size actually
  // changes mid-answer. Normal turns continue using the lazy page cache.
  snapshot(signal: AbortSignal, limit: number): BookPages {
    const last = clamp(limit, 1, this.pages)
    const end = this.offset(last + 1)
    const style = this.pageStyle(),
      chapters = this.chapters
    let offsets: Uint32Array | undefined
    const freeze = () => {
      offsets = new Uint32Array(last + 2)
      for (let page = 1; page <= last; page++) offsets[page] = Math.min(this.offset(page), end)
      offsets[last + 1] = end
    }
    this.beforeReflow = freeze
    signal.addEventListener(
      'abort',
      () => {
        if (this.beforeReflow === freeze) this.beforeReflow = undefined
      },
      { once: true },
    )
    const offset = (page: number) =>
      page > last ? end : offsets ? offsets[page] : Math.min(end, this.offset(page))
    const pageFor = (loc: Location) => {
      if (loc.offset === undefined) return loc.page
      if (loc.offset >= end && end < this.index.text.length) return last + 1
      if (!offsets) return this.pageFor(loc)
      let lo = 1,
        hi = last + 1
      while (lo + 1 < hi) {
        const mid = (lo + hi) >> 1
        if (offsets[mid] <= loc.offset) lo = mid
        else hi = mid
      }
      return lo
    }
    return {
      locationFor: (page) => ({ page, offset: offset(page) }),
      pageFor,
      noteAnchor: async (page, quote, occurrence, abort) => {
        abort.throwIfAborted()
        const start = offset(page)
        const hit = noteMatch(this.index.text.slice(start, offset(page + 1)), quote, occurrence)
        const span = { start: start + hit.span.start, end: start + hit.span.end }
        const location = { page, offset: span.start }
        return {
          ...location,
          kind: 'text',
          label: pageLabel(page),
          text: clean(hit.match),
          span,
          chapter: chapterAt(chapters, location),
        }
      },
      getPage: (page, withImage) =>
        this.excerpt(page, offset(page), offset(page + 1), chapters, style, !!withImage),
      search: (query, options = {}) =>
        this.searchText(
          query,
          options,
          offset(Math.min(last, options.lastPage ?? last) + 1),
          pageFor,
        ),
    }
  }
  async preview(page: number) {
    // Use the live page boundaries, but never scroll the book or load deferred illustrations.
    const start = this.offset(page)
    const end = Math.min(this.offset(page + 1), start + 500)
    const opening = document.createElement('div')
    const { font, fontSize } = this.props().settings
    opening.style.fontFamily = fontStack(font)
    opening.style.fontSize = fontSize + 'px'
    opening.lang = this.source.content.lang
    if (end > start) opening.append(this.index.range({ start, end }).cloneContents())
    for (const image of opening.querySelectorAll('img')) image.replaceWith(image.alt)
    for (const link of opening.querySelectorAll('a')) link.replaceWith(...link.childNodes)
    for (const el of opening.querySelectorAll('[data-pan]')) {
      for (const attr of ['tabindex', 'role', 'aria-label', 'title']) el.removeAttribute(attr)
    }
    if (!opening.textContent?.trim() && !opening.querySelector('math'))
      opening.textContent = 'No text on this page'
    return opening
  }
  getPage(page: number, withImage = false) {
    return this.excerpt(
      page,
      this.offset(page),
      this.offset(page + 1),
      this.chapters,
      this.pageStyle(),
      withImage,
    )
  }
  private async excerpt(
    page: number,
    start: number,
    end: number,
    chapters: Chapter[],
    style: PageStyle,
    withImage: boolean,
  ): Promise<Clip> {
    const raw = this.index.text.slice(start, end).replaceAll('\ufffc', '')
    const text = this.source.content.dataset.markdown
      ? raw.replace(/\n{3,}/g, '\n\n').trimEnd()
      : raw
          .replace(/[ \t]+/g, ' ')
          .replace(/\n\s*\n/g, '\n')
          .trim()
    const figures = this.index.images.filter((img) => img.offset >= start && img.offset < end)
    const captions = figures
      .map((i) => i.image.alt || i.image.ariaLabel)
      .filter(Boolean)
      .join(' · ')
    const result: Clip = {
      kind: 'page',
      label: pageLabel(page),
      text: captions ? [text, captions].filter(Boolean).join('\n') : text,
      page,
      offset: start,
      endOffset: end,
      chapter: chapterAt(chapters, { page, offset: start + 2 }),
    }
    // A Codex reference can request a page that has never been on screen.
    if (withImage || !text)
      await Promise.all(figures.map(({ image }) => this.source.deferred.get(image)?.()))
    if (withImage || (!text && figures.length > 1)) {
      result.image = await pageImage(this.index, start, end, style).catch(() => undefined)
    }
    if (!result.image && (withImage || !text)) {
      for (const { image } of figures) {
        if (!image.complete) {
          image.loading = 'eager'
          await image.decode().catch(() => undefined)
        }
        if (image.naturalWidth) {
          result.image = resizeImage(image, 1750)
          break
        }
      }
    }
    return result
  }
  async passage(hit: Hit, lastPage: number): Promise<Clip | undefined> {
    const page = this.pageFor(hit)
    if (page > lastPage) return
    const excerpt = passageExcerpt(this.index.text, hit.span, this.offset(lastPage + 1))
    if (!excerpt) return
    return {
      kind: 'text',
      label: 'Passage · p. ' + page,
      ...excerpt,
      page,
      offset: hit.offset,
      span: hit.span,
      chapter: chapterAt(this.chapters, { page, offset: hit.offset }),
    }
  }
  search(query: string, options: FindOptions = {}) {
    const boundary =
      options.lastPage === undefined ? this.index.text.length : this.offset(options.lastPage + 1)
    return this.searchText(query, options, boundary, (location) => this.pageFor(location))
  }
  private async searchText(
    query: string,
    options: FindOptions,
    boundary: number,
    pageFor: (l: Location) => number,
  ) {
    const hits: Hit[] = []
    // Restrict the excerpt too. A match at the end of the last allowed
    // page should never reveal words from the next page.
    for (const match of findInText(this.index.text.slice(0, boundary), query)) {
      options.signal?.throwIfAborted()
      const offset = match.span.start
      const page = pageFor({ page: 1, offset })
      if (page > (options.lastPage ?? Infinity)) break
      hits.push({ ...match, page, offset })
      if (hits.length >= (options.limit ?? 200)) break
      if (hits.length % 40 === 0) {
        options.partial?.([...hits])
        await new Promise((r) => setTimeout(r, 0))
      }
    }
    return hits
  }

  setMarks(marks: Mark[]) {
    this.marks = marks.filter((m) => m.span && m.type !== 'bookmark')
    for (const color of highlightColors) {
      const group = this.marks.filter((m) => m.color === color)
      addHighlight(
        'rillo-' + color,
        group.map((m) => this.index.range(m.span!)),
      )
    }
  }
  clearFind() {
    if (this.highlight) {
      this.highlight = undefined
      CSS.highlights.delete('rillo-find')
    }
  }
  private onKeyUp = (e: KeyboardEvent) => {
    if (e.shiftKey && e.key.startsWith('Arrow')) this.onSelect()
  }
  private onSelect = () => {
    const range = selectedRange(this.source.content)
    if (!range) return
    const span = this.index.span(range)
    if (span.end <= span.start) return
    const text = this.source.content.dataset.markdown
      ? this.index.text.slice(span.start, span.end).replaceAll('\ufffc', '').trim()
      : range.toString().trim()
    if (!text) return
    const page = this.pageFor({ page: this.page, offset: span.start })
    const chapter = chapterAt(this.chapters, { page, offset: span.start })
    this.props().select({
      clip: {
        kind: 'text',
        page,
        offset: span.start,
        label: 'Selection · p. ' + page,
        selectedText: true,
        span,
        text,
        chapter,
      },
      rect: displayRect(range),
    })
  }
  private onContext = (e: MouseEvent) => {
    e.preventDefault()
    if (selectedRange(this.source.content)) {
      this.onSelect()
      return
    }
    const el = e.target instanceof Element ? e.target : null
    if (el instanceof HTMLImageElement) {
      this.imageSelection(el)
      return
    }
    const paragraph = el?.closest('p,h1,h2,h3,h4,h5,h6,li,blockquote,pre,td,th,math')
    if (!paragraph) return
    const range = document.createRange()
    if (paragraph instanceof MathMLElement) range.selectNode(paragraph)
    else range.selectNodeContents(paragraph)
    const selection = window.getSelection()
    selection?.removeAllRanges()
    selection?.addRange(range)
    this.onSelect()
  }
  private onWheel = (e: WheelEvent) => {
    if (!(e.ctrlKey || e.metaKey) || !(e.target instanceof HTMLImageElement)) return
    // A pinch over a figure should never resize the text behind it.
    e.preventDefault()
    e.stopPropagation()
    if (e.deltaY < 0)
      this.imageSelection(e.target, wheelZoom(fullImage, e, e.target.getBoundingClientRect()))
  }
  private imageSelection(image: HTMLImageElement, view?: Box) {
    if (!image.naturalWidth) return
    const offset = this.index.start(image),
      page = this.pageFor({ page: this.page, offset })
    const clip: Clip = {
      kind: 'image',
      label: 'Image · p. ' + page,
      page,
      offset,
      text: image.alt,
      chapter: chapterAt(this.chapters, { page, offset }),
    }
    if (view) return this.props().enlarge(clip, image, view)
    this.props().select({
      clip: { ...clip, image: resizeImage(image, 1900) },
      illustration: image,
      rect: image.getBoundingClientRect(),
    })
  }
  private footnote(link: HTMLElement, target: HTMLElement, destination: Location) {
    // Notes are already part of the sanitized document. Work with text and
    // stable anchors only, so opening the preview never changes pagination.
    const element =
      target.closest<HTMLElement>('li,aside,[data-semantic~=footnote],[data-semantic~=endnote]') ??
      target
    if (element.classList.contains('flow-section') && element.childElementCount > 1) return false
    const copy = element.cloneNode(true) as HTMLElement
    for (const back of copy.querySelectorAll('a[data-semantic~=backlink],a[data-backlink]'))
      back.remove()
    for (const p of copy.querySelectorAll('p,br,li')) p.after('\n')
    const text = copy.textContent?.split('\n').map(clean).filter(Boolean).join('\n\n') ?? ''
    if (!text) return false
    const ref = clean(link.textContent ?? '').replace(/^\[|\]$/g, '')
    const title = ref && ref.length <= 12 ? 'Footnote ' + ref : 'Footnote'
    const offset = this.index.start(link)
    const page = this.pageFor({ page: this.page, offset })
    this.props().select({
      clip: {
        kind: 'text',
        label: title + ' · p. ' + page,
        page,
        offset,
        chapter: chapterAt(this.chapters, { page, offset }),
        text,
      },
      footnote: { title, destination },
      rect: link.getBoundingClientRect(),
    })
    return true
  }
  private onFocus = (e: FocusEvent) => {
    if (this.scroll || !(e.target instanceof Element) || !this.source.content.contains(e.target))
      return
    // A pointer press can temporarily scroll an overflow-hidden column.
    // Moving the anchor before mouseup would turn the click into plain text.
    if (!e.target.matches(':focus-visible')) return
    const offset = this.index.start(e.target)
    const page = this.pageFor({ page: this.page, offset })
    if (page < this.page || page >= this.page + this.spread) this.show(page, false, offset)
    else this.frames.clip.scrollLeft = (this.page - 1) * this.stride
  }
  private onClick = (e: MouseEvent) => {
    if (!(e.target instanceof Element) || selectedRange(this.source.content)) return
    if (!this.scroll && !this.finish) this.frames.clip.scrollLeft = (this.page - 1) * this.stride
    const { select, follow, focus, error } = this.props()
    const link = e.target.closest<HTMLAnchorElement>('a[href]')
    if (
      e.target instanceof HTMLImageElement &&
      e.target.naturalWidth &&
      !(link && (e.metaKey || e.ctrlKey))
    ) {
      e.preventDefault()
      this.imageSelection(e.target, e.detail === 2 ? fullImage : undefined)
      return
    }
    if (link) {
      e.preventDefault()
      const href = link.getAttribute('href')!
      if (href.startsWith('#')) {
        const target = document.getElementById(href.slice(1))
        if (!target || !this.source.content.contains(target)) return
        const offset = this.index.start(target)
        const destination = { offset, page: this.pageFor({ page: 1, offset }) }
        if (link.dataset.noteref && this.footnote(link, target, destination)) return
        follow(destination)
      } else window.rillo.openLink(href).catch(error)
      return
    }
    const caret = document.caretPositionFromPoint(e.clientX, e.clientY)
    if (caret && this.source.content.contains(caret.offsetNode)) {
      const offset = this.index.at(caret.offsetNode, caret.offset)
      const mark = this.marks.find((m) => m.span!.start <= offset && m.span!.end >= offset)
      if (mark) {
        const range = this.index.range(mark.span!)
        const page = this.pageFor(mark)
        select({
          clip: {
            kind: 'text',
            page,
            offset: mark.offset,
            label: 'Highlight · p. ' + page,
            selectedText: true,
            span: mark.span,
            text: mark.quote,
            chapter: mark.chapter,
          },
          rect: displayRect(range),
          mark,
        })
        return
      }
    }
    this.clearFind()
    select()
    if (e.target.closest('[data-pan]')) return
    const bounds = this.frames.host.getBoundingClientRect()
    const x = e.clientX - bounds.left
    if (!this.scroll && x < Math.min(68, bounds.width * 0.06)) this.turn(-1)
    else if (!this.scroll && x > bounds.width - Math.min(68, bounds.width * 0.06)) this.turn(1)
    else focus()
  }
}

export function FlowView(props: Props) {
  const host = useRef<HTMLDivElement>(null),
    clip = useRef<HTMLDivElement>(null),
    track = useRef<HTMLDivElement>(null)
  const { port, source, settings, marks } = props
  const current = useCurrent(props)
  const view = useRef<FlowLayout | null>(null)
  useLayoutEffect(() => {
    const layout = new FlowLayout(
      source,
      { host: host.current!, clip: clip.current!, track: track.current! },
      () => current.current,
    )
    port.current = view.current = layout
    return () => {
      port.current = view.current = null
      layout.dispose()
    }
  }, [port, source, current])
  useLayoutEffect(() => view.current?.layout(), [settings])
  useLayoutEffect(() => view.current?.setMarks(marks), [marks, source])
  return (
    <div ref={host} className="flow-host" data-book-content="" aria-label="Book text">
      <div className="flow-clip" ref={clip}>
        <div className="flow-track" ref={track} />
      </div>
    </div>
  )
}
