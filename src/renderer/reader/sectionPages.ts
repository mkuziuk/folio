import { readPagination, savePagination } from './paginationCache'
import type { TextIndex } from './text'

type Options = {
  key: string
  gap: number
  stride: number
  height: number
  scroll: boolean
  spread: number
  anchor: number
  chapters: number
}
// A saved layout from disk gets checked again in the background. For
// the same live document at the same size, visit other sections on demand.
const verified = new WeakMap<TextIndex, { key: string; spans: number[]; chapters: number[] }>()

// Each EPUB section starts on a new column, or in a distinct flow root
// when scrolling. Measure those independent blocks around the actual text
// anchor first. Keep one DOM, so selection, links, notes and Codex all refer
// to the same nodes before and after the other sections have been measured.
export class SectionPages {
  private sections: HTMLElement[]
  private offsets: number[]
  private starts: number[] = []
  private pending: number[] = []
  private spans: number[]
  private measured: number[]
  private unit: number
  private margin = 0
  private frame = 0
  private reuse = false
  cachedChapters?: number[]
  pages = 0

  constructor(
    private index: TextIndex,
    private options: Options,
  ) {
    const body = index.root
    this.sections = Array.from(body.children) as HTMLElement[]
    this.offsets = this.sections.map((el) => index.start(el))
    // Preserve fractional line heights across hundreds of scroll sections.
    // Chromium measures layout in 1/64 CSS pixels.
    this.unit = options.scroll ? options.height * 64 : 1
    const recent = verified.get(index)
    const saved =
      recent?.key === options.key
        ? recent
        : readPagination(options.key, this.sections.length, options.chapters, this.unit)
    const active = Math.max(
      0,
      this.offsets.findLastIndex((start) => start <= options.anchor),
    )
    const nearby: number[] = []
    this.measured = Array(this.sections.length).fill(0)
    body.dataset.sections = ''
    for (const [i, section] of this.sections.entries()) {
      section.hidden = Math.abs(i - active) > options.spread * 2 - 1
      if (!section.hidden) nearby.push(i)
    }
    if (options.scroll) this.margin = parseFloat(getComputedStyle(this.sections[1]).marginTop)
    this.measure(nearby)
    // A scroll viewport can span several short chapters.
    if (options.scroll) {
      let end = active + 1
      let beyond = this.measured[end] ?? 0
      while (beyond < this.unit * 2 && end + 1 < this.sections.length) {
        this.measure([++end])
        nearby.push(end)
        beyond += this.measured[end]
      }
    }
    this.sections.forEach((section, i) => {
      if (section.hidden) this.pending.push(i)
    })
    if (saved && nearby.every((i) => saved.spans[i] === this.measured[i])) {
      this.cachedChapters = saved.chapters
      this.spans = saved.spans
      this.reuse = saved === recent
    } else {
      this.spans = this.measured.slice()
    }
    this.place()
  }

  private measure(batch: number[]) {
    const { gap, stride, scroll } = this.options
    for (const i of batch) this.sections[i].hidden = false
    for (const i of batch) {
      const element = this.sections[i]
      if (scroll) {
        const height = element.getBoundingClientRect().height + (i ? this.margin : 0)
        const bottom = i === this.sections.length - 1 ? 1 : 0
        this.measured[i] = Math.round((height + bottom) * 64)
      } else {
        this.measured[i] = Math.max(1, Math.round((element.scrollWidth + gap) / stride))
      }
    }
  }

  private place() {
    const { stride, scroll } = this.options
    let at = 0
    this.sections.forEach((section, i) => {
      this.starts[i] = scroll ? at / 64 : at * stride
      if (!this.spans[i]) return
      section.style.left = scroll ? '0px' : this.starts[i] + 'px'
      if (scroll) {
        // Large CSS coordinates lose fractional precision. Keep the
        // subpixel part next to the section, even a million pixels down.
        const y = this.starts[i] + (i ? this.margin : 0)
        section.style.top = Math.floor(y) + 'px'
        section.style.marginTop = (y % 1) + 'px'
      }
      at += this.spans[i]
    })
    this.pages = Math.ceil(at / this.unit)
    if (scroll) {
      // Include the existing bottom padding in the same fixed-point sum.
      // Rounding the height up by half a pixel can move the final line.
      this.index.root.style.height = Math.floor(at / 64 - 1) + 'px'
      this.index.root.style.paddingBottom = 1 + (at % 64) / 64 + 'px'
    } else if (this.pending.length)
      this.index.root.style.setProperty('--stage', (at + 6) * stride + 'px')
  }

  // On a cache hit navigation is available immediately. Unhide any target
  // needed by a link, selection or search before asking Chromium for its rect.
  reveal(offset: number) {
    if (!this.pending.length) return
    const i = this.offsets.findLastIndex((start) => start <= offset)
    if (this.spans[i]) this.sections[i].hidden = false
  }

  bounds(value: number) {
    if (!this.pending.length) return
    const x = Math.max(0, value + (this.options.scroll ? 0 : this.options.gap / 2))
    const i = Math.max(
      0,
      this.starts.findLastIndex((start, j) => start <= x && this.spans[j] > 0),
    )
    const ahead = this.options.scroll ? 2 * this.options.height : 2 * this.options.stride
    for (let j = Math.max(0, i - 1); j < this.sections.length && this.starts[j] <= x + ahead; j++)
      if (this.spans[j]) this.sections[j].hidden = false
    return { low: this.offsets[i], high: this.offsets[i + 1] ?? this.index.text.length }
  }

  start(complete: () => void) {
    if (this.reuse) return
    const step = () => {
      const start = performance.now()
      do {
        this.measure(this.pending.splice(-3))
      } while (this.pending.length && performance.now() - start < 8)
      if (this.pending.length) this.frame = requestAnimationFrame(step)
      else complete()
    }
    this.frame = requestAnimationFrame(() => {
      this.frame = requestAnimationFrame(step)
    })
  }

  finish() {
    cancelAnimationFrame(this.frame)
    this.measure(this.pending.splice(0))
    if (this.cachedChapters && this.spans.every((n, i) => n === this.measured[i])) {
      verified.set(this.index, {
        key: this.options.key,
        spans: this.spans,
        chapters: this.cachedChapters,
      })
      return false
    }
    this.spans = this.measured
    this.place()
    return true
  }

  save(chapters: number[]) {
    verified.set(this.index, { key: this.options.key, spans: this.spans, chapters })
    savePagination(this.options.key, { spans: this.spans, chapters })
  }

  dispose() {
    cancelAnimationFrame(this.frame)
    const body = this.index.root
    delete body.dataset.sections
    body.style.removeProperty('--stage')
    body.style.removeProperty('height')
    body.style.removeProperty('padding-bottom')
    for (const section of this.sections) {
      section.hidden = false
      section.style.removeProperty('left')
      section.style.removeProperty('top')
      section.style.removeProperty('margin-top')
    }
  }
}
