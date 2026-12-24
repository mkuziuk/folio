import { useLayoutEffect, useRef } from 'react'
import { clamp, clean } from '../../shared/model'
import { labeledPage } from '../../shared/pageLabels'
import type {
  Box,
  Citation,
  Clip,
  FixedZoom,
  Location,
  Mark,
  OCRLine,
  TextSpan,
} from '../../shared/model'
import { fullImage, rotateBox, rotatedSize } from '../../shared/geometry'
import { fixedImage, paintTextLines, rotationStyle } from '../books/media'
import type { FixedSource, PageSize } from '../books/types'
import { useCurrent } from '../components/UI'
import { addHighlight, findInText, noteMatch, passageExcerpt, TextIndex } from './text'
import type { FindOptions, Hit, ScanProgress, ViewPort, ViewProps } from './viewer'
import {
  scrollEdges,
  scrollMotion,
  chapterAt,
  displayRect,
  emptySelection,
  horizontalPosition,
  isCancelled,
  pageLabel,
  selectedRange,
  validRect,
} from './viewer'
import { paragraphRange } from './paragraph'
import { pdfMargins } from './pdfMargins'
import './fixed.css'

type Props = ViewProps & {
  source: FixedSource
  zoom: FixedZoom
  rotations: Record<number, number>
  trimMargins?: boolean
  horizontalLock?: number
}
type Geometry = PageSize & {
  page: number
  left: number
  top: number
  rotation: number
  crop: Box
  paper: PageSize
}
type Sheet = {
  el: HTMLElement
  paper: HTMLElement
  canvas: HTMLCanvasElement
  links: Box[]
  layer: HTMLElement
  marks: HTMLElement
  geometry: Geometry
  controller: AbortController
  loaded: boolean
}
const localBox = (rect: DOMRect, bounds: DOMRect, page: number): Box => {
  const x = clamp((rect.left - bounds.left) / bounds.width, 0, 1)
  const y = clamp((rect.top - bounds.top) / bounds.height, 0, 1)
  const right = clamp((rect.right - bounds.left) / bounds.width, 0, 1)
  const bottom = clamp((rect.bottom - bounds.top) / bounds.height, 0, 1)
  return { x, y, w: right - x, h: bottom - y, page }
}
const setBox = (el: HTMLElement, box: Box) =>
  Object.assign(el.style, {
    left: box.x * 100 + '%',
    top: box.y * 100 + '%',
    width: box.w * 100 + '%',
    height: box.h * 100 + '%',
  })
function rectsForRange(range: Range, host: HTMLElement) {
  const boxes: Box[] = []
  for (const sheet of host.querySelectorAll<HTMLElement>('.fixed-sheet')) {
    const visible = sheet.getBoundingClientRect()
    const bounds = (sheet.querySelector('.sheet-page') ?? sheet).getBoundingClientRect()
    const page = Number(sheet.dataset.page)
    // The text layer can report both a parent and its text node. Deduplicate
    // overlapping rectangles to avoid double-darkening the same line.
    for (const rect of Array.from(range.getClientRects()).filter(validRect)) {
      // The untrimmed paper can overlap an adjacent sheet in a spread.
      if (
        rect.right <= visible.left ||
        rect.left >= visible.right ||
        rect.bottom <= visible.top ||
        rect.top >= visible.bottom
      )
        continue
      const box = localBox(rect, bounds, page)
      if (box.w < 0.0002 || box.h < 0.0002 || (box.h > 0.25 && box.w > 0.7)) continue
      const previous = boxes.at(-1)
      if (
        previous &&
        previous.page === page &&
        Math.abs(previous.y - box.y) < 0.003 &&
        Math.abs(previous.h - box.h) < 0.004 &&
        box.x >= previous.x - 0.002 &&
        box.x - previous.x - previous.w < 0.005
      ) {
        previous.w = Math.max(previous.w, box.x + box.w - previous.x)
      } else boxes.push(box)
    }
  }
  return boxes.map((box) => {
    const sheet = host.querySelector<HTMLElement>('.fixed-sheet[data-page="' + box.page + '"]')
    return rotateBox(box, -Number(sheet?.dataset.rotation || 0))
  })
}
function paintOCR(
  sheet: { layer: HTMLElement; geometry: Pick<Geometry, 'paper' | 'rotation'> },
  lines: OCRLine[],
) {
  const { layer, geometry } = sheet
  const recognitionAngle = lines[0]?.rotation ?? 0
  const { width, height } = rotatedSize(geometry.paper, geometry.rotation - recognitionAngle)
  // Recognition coordinates refer to the bitmap sent to Vision. Keep that
  // orientation when the user turns this page again.
  Object.assign(layer.style, {
    width: width + 'px',
    height: height + 'px',
    transform: rotationStyle(-recognitionAngle),
  })
  paintTextLines(layer, lines, width, height)
}

class FixedLayout implements ViewPort {
  private page: number
  private count: number
  private spread = 1
  private scroll = false
  private sizes = new Map<number, PageSize>()
  private crops = new Map<number, Box>()
  private requesting = new Set<number>()
  private geometry: Geometry[] = []
  private sheets = new Map<number, Sheet>()
  private ocr = new Map<number, OCRLine[]>()
  private processed = new Set<number>()
  private pendingOCR = new Map<number, Promise<number>>()
  private observer: ResizeObserver
  private dirty = false
  private frame = 0
  private scrollFrame = 0
  private listeners = new AbortController()
  private marks = new Map<number, { mark: Mark; box: Box }[]>()
  private find?: Citation
  private initialSize?: PageSize
  private previousLayout?: { key: string; height: number; lock?: number }
  private anchor = 0
  private lastReported = ''

  constructor(
    private source: FixedSource,
    private host: HTMLElement,
    private track: HTMLElement,
    private props: () => Props,
  ) {
    this.count = source.pages
    this.page = clamp(props().book.position?.page || 1, 1, this.count)
    this.anchor = props().book.position?.scroll || 0
    const options = { signal: this.listeners.signal }
    host.addEventListener('scroll', this.onScroll, options)
    host.addEventListener('click', this.onClick, options)
    host.addEventListener('mouseup', this.onSelect, options)
    host.addEventListener('contextmenu', this.onContext, options)
    document.addEventListener('keyup', this.onKeyUp, options)
    this.observer = new ResizeObserver(() => this.schedule())
    this.observer.observe(host)
    const id = props().book.id
    const off = window.rillo.onRecognitionPreview((event) => {
      if (event.id === id) this.applyOCR(event.page, event.lines)
    })
    this.listeners.signal.addEventListener('abort', off, { once: true })
    void window.rillo
      .recognized(id)
      .then((pages) => {
        if (this.listeners.signal.aborted) return
        for (const saved of pages) {
          this.processed.add(saved.page)
          this.applyOCR(saved.page, saved.lines)
        }
      })
      .catch((e) => {
        if (!this.listeners.signal.aborted) this.props().error(e)
      })
    void source
      .size(this.page)
      .then((size) => {
        if (this.listeners.signal.aborted) return
        this.sizes.set(this.page, size)
        this.initialSize = size
        this.layout(true)
      })
      .catch((e) => {
        if (!this.listeners.signal.aborted) this.props().error(e)
      })
  }
  dispose() {
    this.listeners.abort()
    cancelAnimationFrame(this.frame)
    cancelAnimationFrame(this.scrollFrame)
    this.observer.disconnect()
    this.sheets.forEach((sheet) => this.remove(sheet))
    this.clearFind()
  }
  private requestSize(n: number) {
    if (this.sizes.has(n) || this.requesting.has(n)) return
    this.requesting.add(n)
    this.source
      .size(n)
      .then((size) => {
        if (this.listeners.signal.aborted) return
        this.sizes.set(n, size)
        if (
          this.initialSize &&
          Math.abs(size.width / size.height - this.initialSize.width / this.initialSize.height) >
            0.0005
        )
          this.schedule(true)
      })
      .catch(() => {})
      .finally(() => this.requesting.delete(n))
  }
  private schedule(refresh = false) {
    this.dirty ||= refresh
    cancelAnimationFrame(this.frame)
    this.frame = requestAnimationFrame(() => this.layout())
  }
  private pageCrop(page: number, rotation: number) {
    const crop = this.crops.get(page)
    if (!crop || crop === fullImage) return fullImage
    const outside = (b: Box) =>
      b.x < crop.x || b.y < crop.y || b.x + b.w > crop.x + crop.w || b.y + b.h > crop.y + crop.h
    if (
      this.marks.get(page)?.some(({ box }) => outside(box)) ||
      this.find?.boxes?.some((b) => (b.page ?? this.find?.page) === page && outside(b))
    )
      return fullImage
    return rotateBox(crop, rotation)
  }
  layout(force = false) {
    if (!this.initialSize || !this.host.clientWidth || !this.host.clientHeight) return
    const { settings, zoom, rotations, horizontalLock, trimMargins } = this.props()
    const cw = this.host.clientWidth,
      ch = this.host.clientHeight
    if (trimMargins) {
      for (const { loaded, geometry, canvas, links } of this.sheets.values()) {
        if (!loaded || this.crops.has(geometry.page)) continue
        const crop = pdfMargins(canvas, links)
        this.crops.set(geometry.page, crop)
        this.dirty ||= crop !== fullImage
      }
    }
    const key = [cw, settings.mode, zoom, trimMargins, JSON.stringify(rotations)].join('-')
    const previous = this.previousLayout
    this.previousLayout = { key, height: ch, lock: horizontalLock }
    const refit = !force && previous?.key === key
    if (refit && previous.height === ch && !this.dirty) return
    this.dirty = false
    // A scrollbar or newly measured page may change the fit a frame later.
    // Keep an in-progress pan through that second layout.
    const alignment =
      horizontalLock ?? previous?.lock ?? (refit ? horizontalPosition(this.host) : 0.5)
    // Loading a landscape page can introduce a horizontal scrollbar after a
    // jump to the end. Preserve the bottom edge across that change in height.
    const atEnd =
      !force &&
      this.scroll &&
      settings.mode === 'scroll' &&
      this.page === this.count &&
      this.host.scrollTop > 1 &&
      !scrollEdges(this.host).canNext
    this.scroll = settings.mode === 'scroll'
    this.spread = settings.mode === 'spread' && cw >= 580 ? 2 : 1
    const margin = 16,
      gap = this.spread > 1 ? 12 : 18
    const available = cw - 2 * margin
    const maxW = Math.max(80, (available - (this.spread - 1) * gap) / this.spread)
    const maxH = ch - 18
    const fitSize = (ratio: number) => {
      const fit = this.scroll
        ? Math.min(maxW, Math.max(740, maxH * ratio))
        : Math.min(maxW, maxH * ratio)
      const width = Math.max(1, Math.round(zoom === 'width' ? maxW : fit * zoom))
      return { width, height: Math.max(1, Math.round(width / ratio)) }
    }
    const positions: Geometry[] = []
    const first = this.scroll ? 1 : this.page
    const last = this.scroll ? this.count : Math.min(this.page + this.spread - 1, this.count)
    let top = this.scroll ? 12 : 0
    let rowW = 0,
      rowH = 0
    for (let page = first; page <= last; page++) {
      const rotation = this.pageRotation(page)
      const size = rotatedSize(this.sizes.get(page) ?? this.initialSize, rotation)
      const crop = trimMargins ? this.pageCrop(page, rotation) : fullImage
      const paper = fitSize(size.width / size.height)
      const { width, height } =
        crop === fullImage ? paper : fitSize((size.width * crop.w) / (size.height * crop.h))
      positions.push({ width, height, left: 0, top, page, rotation, crop, paper })
      if (this.scroll) {
        top += height + gap
        rowW = Math.max(width, rowW)
      } else {
        rowW += width + (page > first ? gap : 0)
        rowH = Math.max(rowH, height)
      }
    }
    const trackWidth = Math.max(cw, rowW + margin * 2)
    const trackHeight = Math.max(ch, this.scroll ? top - gap + 12 : rowH + 18)
    let left = (trackWidth - rowW) / 2
    for (const g of positions) {
      g.left = Math.round(this.scroll ? (trackWidth - g.width) / 2 : left)
      if (!this.scroll) g.top = Math.round((trackHeight - g.height) / 2)
      left += g.width + gap
    }
    this.geometry = positions
    this.track.style.width = trackWidth + 'px'
    this.track.style.height = trackHeight + 'px'
    const active = positions.find((g) => g.page === this.page)
    // Keep saved positions in full-page coordinates as nearby pages finish
    // loading, or the same passage would drift when trimming changes.
    const offset = active
      ? (Math.max(0, this.anchor - active.crop.y) * active.height) / active.crop.h
      : 0
    this.host.scrollTop = active && this.scroll ? active.top + offset - 12 : offset
    this.host.scrollLeft = Math.round((trackWidth - cw) * alignment)
    this.renderVisible()
    if (atEnd && active) {
      this.host.scrollTop = this.host.scrollHeight
      this.anchor = this.scrollAnchor(active)
    }
    this.report()
  }

  private scrollAnchor(g: Geometry) {
    const offset = this.host.scrollTop - (this.scroll ? g.top - 12 : 0)
    return offset <= 0 ? 0 : clamp(g.crop.y + (offset * g.crop.h) / g.height, 0, 1)
  }

  private renderVisible() {
    const next = new Set<number>()
    const { scrollTop, clientHeight } = this.host
    const distance = clientHeight * 0.6
    for (const geometry of this.geometry) {
      const { top, height, page } = geometry
      if (
        this.scroll &&
        (top + height < scrollTop - distance || top > scrollTop + clientHeight + distance)
      )
        continue
      next.add(page)
      this.requestSize(page)
      let sheet = this.sheets.get(page)
      if (
        sheet &&
        (sheet.geometry.paper.width !== geometry.paper.width ||
          sheet.geometry.paper.height !== geometry.paper.height ||
          sheet.geometry.rotation !== geometry.rotation)
      ) {
        this.remove(sheet)
        sheet = undefined
      }
      if (!sheet) this.create(geometry)
      else if (sheet.geometry !== geometry) this.place(sheet, geometry)
    }
    for (const [page, sheet] of this.sheets) if (!next.has(page)) this.remove(sheet)
  }
  private remove(sheet: Sheet) {
    sheet.controller.abort()
    sheet.el.remove()
    this.sheets.delete(sheet.geometry.page)
  }
  private place(sheet: Sheet, geometry: Geometry) {
    sheet.geometry = geometry
    const { width, height, left, top, crop, paper } = geometry
    Object.assign(sheet.el.style, {
      width: width + 'px',
      height: height + 'px',
      top: top + 'px',
      left: left + 'px',
    })
    // Clip the whole source page as one unit. The canvas, text, links and
    // marks share a single transform and survive both directions of a toggle.
    Object.assign(sheet.paper.style, {
      width: paper.width + 'px',
      height: paper.height + 'px',
      left: (-crop.x * width) / crop.w + 'px',
      top: (-crop.y * height) / crop.h + 'px',
      transform:
        crop === fullImage
          ? 'none'
          : `scale(${width / crop.w / paper.width}, ${height / crop.h / paper.height})`,
    })
  }
  private create(geometry: Geometry) {
    const { page, rotation } = geometry
    const el = document.createElement('section')
    el.className = 'fixed-sheet'
    el.dataset.page = String(page)
    el.dataset.rotation = String(rotation)
    el.setAttribute('aria-label', pageLabel(page))
    const paper = document.createElement('div')
    paper.className = 'sheet-page'
    const canvas = document.createElement('canvas'),
      layer = document.createElement('div'),
      marks = document.createElement('div'),
      spinner = document.createElement('div')
    layer.className = 'textLayer'
    marks.className = 'sheet-marks'
    spinner.className = 'sheet-loading'
    canvas.setAttribute('aria-hidden', 'true')
    const surface = document.createElement('div')
    const native = rotatedSize(geometry.paper, rotation)
    surface.className = 'sheet-surface'
    Object.assign(surface.style, {
      width: native.width + 'px',
      height: native.height + 'px',
      transform: rotationStyle(rotation),
    })
    surface.append(canvas, layer)
    paper.append(surface, marks)
    el.append(paper, spinner)
    const after = Array.from(this.track.children).find(
      (c) => Number((c as HTMLElement).dataset.page) > page,
    )
    this.track.insertBefore(el, after || null)
    const sheet: Sheet = {
      el,
      paper,
      canvas,
      links: [],
      layer,
      marks,
      geometry,
      controller: new AbortController(),
      loaded: false,
    }
    this.place(sheet, geometry)
    this.sheets.set(page, sheet)
    const { signal } = sheet.controller
    // Allow for enlargement on the first render without a second PDF pass.
    // PDF.js rendering remains capped by safeScale.
    const dpr = Math.max(this.props().trimMargins ? 2 : 1.6, window.devicePixelRatio)
    this.source
      .draw(page, { canvas, width: native.width, dpr, layer, signal })
      .then((links) => {
        if (signal.aborted) return
        spinner.remove()
        for (const link of links) {
          const anchor = document.createElement('button')
          anchor.className = 'sheet-link'
          setBox(anchor, link.box)
          anchor.setAttribute('aria-label', link.url || pageLabel(link.page!))
          if (link.url) anchor.title = link.url
          anchor.onclick = (e) => {
            e.stopPropagation()
            if (link.url) void window.rillo.openLink(link.url).catch(this.props().error)
            else if (link.page) this.props().follow({ page: link.page })
          }
          surface.append(anchor)
        }
        sheet.links = links.map((link) => link.box)
        sheet.loaded = true
        if (this.props().trimMargins && !this.crops.has(page)) this.layout()
        if (signal.aborted) return
        const ocr = this.ocr.get(page)
        if (ocr) paintOCR(sheet, ocr)
        this.drawMarks(sheet)
        this.drawFind(sheet)
        if (this.page === page) this.report()
      })
      .catch((err) => {
        if (signal.aborted || isCancelled(err)) return
        spinner.textContent = 'This page could not be displayed.'
        spinner.classList.add('failed')
        this.props().error(err)
      })
  }
  private report() {
    const current = this.sheets.get(this.page)
    const noText = !!current?.loaded && !current.layer.textContent?.trim()
    const scrolling = this.scroll ? scrollEdges(this.host) : undefined
    const key = [
      this.page,
      this.spread,
      noText,
      scrolling?.canPrev,
      scrolling?.canNext,
      Math.round(this.anchor * 1000),
    ].join(':')
    if (key === this.lastReported) return
    this.lastReported = key
    this.props().report({
      position: {
        page: this.page,
        pages: this.count,
        chapter: chapterAt(this.source.chapters, { page: this.page }),
        fraction: this.count > 1 ? (this.page - 1 + this.anchor) / this.count : 0,
        scroll: this.anchor,
      },
      chapters: this.source.chapters,
      pageLabels: this.source.pageLabels,
      spread: this.spread,
      noText,
      scrolling,
    })
  }
  private onScroll = () => {
    // Hidden overflow still allows focus, selection or a script to pan a page.
    const { horizontalLock } = this.props()
    if (horizontalLock !== undefined) {
      const target = Math.round((this.host.scrollWidth - this.host.clientWidth) * horizontalLock)
      if (Math.abs(this.host.scrollLeft - target) > 1) this.host.scrollLeft = target
    }
    cancelAnimationFrame(this.scrollFrame)
    this.scrollFrame = requestAnimationFrame(() => {
      if (!this.scroll) {
        const current = this.sheets.get(this.page)
        if (current) {
          this.anchor = this.scrollAnchor(current.geometry)
          this.report()
        }
        return
      }
      const key = this.host.scrollTop + Math.min(80, this.host.clientHeight * 0.16)
      const edges = scrollEdges(this.host)
      const active =
        edges.canPrev && !edges.canNext
          ? this.geometry.at(-1)
          : (this.geometry.find((g) => g.top + g.height >= key) ?? this.geometry.at(-1))
      if (!active) return
      this.page = active.page
      this.anchor = this.scrollAnchor(active)
      this.renderVisible()
      this.report()
    })
  }
  pageFor(location: Location) {
    return clamp(location.page, 1, this.count)
  }
  locationFor(page: number) {
    return { page: clamp(page, 1, this.count) }
  }
  pageAt(x: number, y: number) {
    for (const [, sheet] of this.sheets) {
      const r = sheet.el.getBoundingClientRect()
      if (x >= r.left && x <= r.right && y >= r.top && y <= r.bottom)
        return { page: sheet.geometry.page }
    }
    return { page: this.page }
  }
  go(location: Citation, span?: TextSpan, query?: string) {
    emptySelection()
    this.clearFind()
    const next = this.pageFor(location)
    if (span || query || location.boxes?.length)
      this.find = { page: next, span, query, boxes: location.boxes }
    this.page = next
    this.anchor = 0
    this.layout(true)
    const sheet = this.sheets.get(this.page)
    if (sheet?.loaded) this.drawFind(sheet)
  }
  turn(direction: number, byPage = false) {
    if (this.scroll && !byPage) {
      this.host.scrollBy({
        top: direction * Math.round(this.host.clientHeight * 0.9),
        behavior: scrollMotion(this.props().settings),
      })
    } else if (!(
      (direction > 0 && this.page + this.spread > this.count) ||
      (direction < 0 && this.page <= 1)
    )) {
      this.go({ page: this.page + direction * this.spread })
    }
  }
  private async text(page: number) {
    return (
      this.ocr
        .get(page)
        ?.map((l) => l.text)
        .join('\n') ?? (await this.source.text(page))
    )
  }
  pageRotation(page: number) {
    return this.props().rotations[page] ?? 0
  }
  async captureArea(rect: DOMRect) {
    for (const [page, sheet] of this.sheets) {
      const bounds = sheet.el.getBoundingClientRect()
      if (
        rect.left < bounds.left - 1 ||
        rect.top < bounds.top - 1 ||
        rect.right > bounds.right + 1 ||
        rect.bottom > bounds.bottom + 1
      )
        continue
      const rotation = sheet.geometry.rotation
      const box = rotateBox(localBox(rect, sheet.paper.getBoundingClientRect(), page), -rotation)
      const image = await fixedImage(this.source, page, 2050, rotation, box)
      return { page, image, boxes: [box] }
    }
  }
  async getPage(page: number, withImage = false): Promise<Clip> {
    const text = await this.text(page)
    const image =
      withImage || !text.trim()
        ? await fixedImage(this.source, page, 1750, this.pageRotation(page))
        : undefined
    return {
      kind: 'page',
      label: labeledPage(page, this.source.pageLabels),
      text,
      image,
      page,
      chapter: chapterAt(this.source.chapters, { page }),
    }
  }
  private applyOCR(page: number, lines: OCRLine[]) {
    if (!lines.length || this.listeners.signal.aborted) return
    this.ocr.set(page, lines)
    const sheet = this.sheets.get(page)
    if (!sheet?.loaded) return
    const { layer, controller } = sheet
    const paint = () => {
      if (controller.signal.aborted) return
      if (selectedRange(layer)) {
        // Keep a partially selected line intact while the accurate pass finishes.
        document.addEventListener('selectionchange', paint, {
          once: true,
          signal: controller.signal,
        })
        return
      }
      paintOCR(sheet, lines)
      this.drawFind(sheet)
      if (this.page === page) this.report()
    }
    paint()
  }
  async recognize(page = this.page) {
    const queued = this.pendingOCR.get(page)
    if (queued) return queued
    const process = async () => {
      const rotation = this.pageRotation(page)
      const data = await fixedImage(this.source, page, 2250, rotation)
      this.listeners.signal.throwIfAborted()
      const lines = await window.rillo.recognize(this.props().book.id, page, data, rotation)
      this.processed.add(page)
      this.applyOCR(page, lines)
      return lines.length
    }
    const task = process().finally(() => this.pendingOCR.delete(page))
    this.pendingOCR.set(page, task)
    return task
  }
  async recognizeAll(signal: AbortSignal, progress: (value: ScanProgress) => void) {
    const total = this.count
    let found = 0
    const check = () => {
      signal.throwIfAborted()
      this.listeners.signal.throwIfAborted()
    }
    for (let page = 1; page <= total; page++) {
      check()
      if (this.processed.has(page)) continue
      // Only render pages without a native text layer. Run Vision serially
      // so large documents do not queue hundreds of full-resolution images.
      const scan = !(await this.text(page)).trim()
      check()
      if (scan || page === 1 || page % 16 === 0) progress({ page, total, found })
      if (scan) {
        if ((await this.recognize(page)) > 0) found++
        check()
      }
      if (page % 16 === 0) await new Promise((r) => setTimeout(r, 0))
    }
    check()
    return { page: total, total, found }
  }
  async passage(hit: Hit, lastPage: number): Promise<Clip | undefined> {
    const { page, span } = hit
    if (page > lastPage) return
    const text = await this.text(page)
    const excerpt = passageExcerpt(text, span, text.length, true)
    if (!excerpt) return
    return {
      kind: 'text',
      label: 'Passage · p. ' + page,
      text: excerpt.text,
      match: excerpt.match,
      page,
      span,
      query: hit.match,
      chapter: chapterAt(this.source.chapters, hit),
    }
  }
  async noteAnchor(
    page: number,
    quote: string,
    occurrence: number | undefined,
    signal: AbortSignal,
  ): Promise<Clip> {
    signal.throwIfAborted()
    const locate = (layer: HTMLElement, host: HTMLElement): Clip => {
      const index = new TextIndex(layer)
      const hit = noteMatch(index.text, quote, occurrence)
      const boxes = rectsForRange(index.range(hit.span), host).filter((box) => box.page === page)
      if (!boxes.length)
        throw new Error('Unable to highlight this text. Select it in the reader to attach a note.')
      return {
        kind: 'text',
        label: pageLabel(page),
        page,
        boxes,
        text: clean(hit.match),
        chapter: chapterAt(this.source.chapters, { page }),
      }
    }
    const visible = this.sheets.get(page)
    if (visible?.loaded) return locate(visible.layer, this.host)

    // Use the reader’s actual text layer and coordinate system even when the
    // requested PDF page is not mounted. Never scroll the reader to measure it.
    const size = await this.source.size(page)
    signal.throwIfAborted()
    const scale = 1100 / Math.max(size.width, size.height)
    const width = size.width * scale,
      height = size.height * scale
    const host = document.createElement('div')
    host.style.cssText = 'position:fixed;left:-10000px;top:0;pointer-events:none;opacity:0'
    host.setAttribute('aria-hidden', 'true')
    const sheet = document.createElement('div')
    sheet.className = 'fixed-sheet'
    sheet.dataset.page = String(page)
    Object.assign(sheet.style, { width: width + 'px', height: height + 'px' })
    const layer = document.createElement('div')
    layer.className = 'textLayer'
    sheet.append(layer)
    host.append(sheet)
    document.body.append(host)
    try {
      const ocr = this.ocr.get(page)
      if (ocr) paintOCR({ layer, geometry: { paper: { width, height }, rotation: 0 } }, ocr)
      else
        await this.source.draw(page, {
          canvas: document.createElement('canvas'),
          layer,
          width,
          dpr: 1,
          signal,
        })
      signal.throwIfAborted()
      return locate(layer, host)
    } finally {
      host.remove()
    }
  }
  async search(query: string, options: FindOptions = {}) {
    const hits: Hit[] = []
    const last = Math.min(options.lastPage ?? this.count, this.count)
    for (let page = 1; page <= last; page++) {
      options.signal?.throwIfAborted()
      const text = await this.text(page)
      for (const match of findInText(text, query)) {
        hits.push({ ...match, page })
        if (hits.length >= (options.limit ?? 200)) return hits
      }
      if (page % 16 === 0) {
        options.partial?.([...hits])
        await new Promise((r) => setTimeout(r, 0))
      }
    }
    return hits
  }
  private drawFind(sheet: Sheet) {
    if (!this.find || this.find.page !== sheet.geometry.page) return
    if (this.find.boxes?.length) {
      this.drawMarks(sheet)
      const stored = this.find.boxes.find((b) => (b.page ?? this.page) === sheet.geometry.page)
      const box = stored && rotateBox(stored, sheet.geometry.rotation)
      const { crop } = sheet.geometry
      if (
        box &&
        this.props().horizontalLock === undefined &&
        this.host.scrollWidth > this.host.clientWidth
      ) {
        this.host.scrollLeft =
          sheet.geometry.left +
          ((box.x + box.w / 2 - crop.x) * sheet.geometry.width) / crop.w -
          this.host.clientWidth / 2
      }
      if (box && (this.scroll || this.host.scrollHeight > this.host.clientHeight)) {
        this.host.scrollTop =
          sheet.geometry.top +
          ((box.y - crop.y) * sheet.geometry.height) / crop.h -
          this.host.clientHeight * 0.25
      }
      return
    }
    const index = new TextIndex(sheet.layer)
    const { span, query } = this.find
    let target = span
    if (query) {
      const hits = Array.from(findInText(index.text, query))
      target =
        hits.sort(
          (a, b) =>
            Math.abs(a.span.start - (span?.start ?? 0)) -
            Math.abs(b.span.start - (span?.start ?? 0)),
        )[0]?.span ?? target
    }
    if (!target || target.end > index.text.length) return
    const range = index.range(target)
    addHighlight('rillo-find', [range])
    if (
      this.scroll ||
      this.host.scrollHeight > this.host.clientHeight ||
      this.host.scrollWidth > this.host.clientWidth
    ) {
      const r = range.getBoundingClientRect(),
        h = this.host.getBoundingClientRect()
      if (r.top < h.top || r.bottom > h.bottom)
        this.host.scrollTop += r.top - h.top - h.height * 0.25
      if (this.props().horizontalLock === undefined && (r.left < h.left || r.right > h.right))
        this.host.scrollLeft += r.left - h.left - h.width * 0.25
    }
  }
  clearFind() {
    const boxes = this.find?.boxes
    this.find = undefined
    if (boxes) {
      for (const sheet of this.sheets.values()) this.drawMarks(sheet)
      if (this.props().trimMargins && !this.listeners.signal.aborted) this.schedule(true)
    }
    CSS.highlights.delete('rillo-find')
  }
  setMarks(marks: Mark[]) {
    this.marks.clear()
    for (const mark of marks) {
      if (mark.type === 'clip') continue
      for (const box of mark.boxes ?? []) {
        const page = box.page ?? mark.page
        if (!this.marks.has(page)) this.marks.set(page, [])
        this.marks.get(page)!.push({ mark, box })
      }
    }
    if (this.props().trimMargins && this.crops.size) this.schedule(true)
    for (const sheet of this.sheets.values()) this.drawMarks(sheet)
  }
  private drawMarks(sheet: Sheet) {
    const elements: HTMLElement[] = []
    for (const { mark, box } of this.marks.get(sheet.geometry.page) ?? []) {
      const el = document.createElement('span')
      setBox(el, rotateBox(box, sheet.geometry.rotation))
      el.style.backgroundColor = 'var(--mark-' + mark.color + ')'
      elements.push(el)
    }
    for (const box of this.find?.boxes ?? []) {
      if ((box.page ?? this.find?.page) !== sheet.geometry.page) continue
      const el = document.createElement('span')
      setBox(el, rotateBox(box, sheet.geometry.rotation))
      el.className = 'found-quote'
      elements.push(el)
    }
    sheet.marks.replaceChildren(...elements)
  }
  private onSelect = () => {
    const range = selectedRange(this.host)
    if (!range) return
    const text = window.getSelection()?.toString().trim() ?? ''
    const boxes = rectsForRange(range, this.host)
    if (!text || !boxes.length) return
    const page = boxes[0].page!
    const last = boxes.at(-1)!.page
    const label = 'Selection · ' + (last === page ? 'p. ' + page : 'pp. ' + page + '–' + last)
    this.props().select({
      clip: {
        kind: 'text',
        page,
        label,
        selectedText: true,
        text: clean(text),
        boxes,
        chapter: chapterAt(this.source.chapters, { page }),
      },
      rect: displayRect(range),
    })
  }
  private onContext = (e: MouseEvent) => {
    e.preventDefault()
    if (!selectedRange(this.host) && e.target instanceof Element) {
      const el = e.target.closest<HTMLElement>('.textLayer span')
      if (el) {
        const range = paragraphRange(el)
        emptySelection()
        window.getSelection()?.addRange(range)
      }
    }
    this.onSelect()
  }
  private onKeyUp = (e: KeyboardEvent) => {
    if (e.shiftKey && e.key.startsWith('Arrow')) this.onSelect()
  }
  private onClick = (e: MouseEvent) => {
    if (!(e.target instanceof Element) || selectedRange(this.host)) return
    const sheet = e.target.closest<HTMLElement>('.fixed-sheet')
    if (sheet) {
      const page = Number(sheet.dataset.page)
      const r = sheet.querySelector('.sheet-page')!.getBoundingClientRect()
      const { x, y } = rotateBox(
        { x: (e.clientX - r.left) / r.width, y: (e.clientY - r.top) / r.height, w: 0, h: 0 },
        -Number(sheet.dataset.rotation || 0),
      )
      const mark = this.marks
        .get(page)
        ?.find(({ box: b }) => x >= b.x && x <= b.x + b.w && y >= b.y && y <= b.y + b.h)?.mark
      if (mark) {
        const rect = new DOMRect(e.clientX - 5, e.clientY - 10, 10, 20)
        this.props().select({
          clip: {
            kind: 'text',
            page,
            label: 'Highlight · p. ' + page,
            selectedText: true,
            text: mark.quote,
            boxes: mark.boxes,
            chapter: mark.chapter,
          },
          rect,
          mark,
        })
        return
      }
    }
    this.props().select()
    this.clearFind()
    const host = this.host.getBoundingClientRect()
    if (!sheet && !this.scroll && e.clientX - host.left < host.width * 0.13) this.turn(-1)
    else if (!sheet && !this.scroll && host.right - e.clientX < host.width * 0.13) this.turn(1)
    else this.props().focus()
  }
}

export function FixedView(props: Props) {
  const host = useRef<HTMLDivElement>(null),
    track = useRef<HTMLDivElement>(null)
  const current = useCurrent(props)
  const { source, port, settings, marks, zoom, rotations } = props
  const layout = useRef<FixedLayout | null>(null)
  useLayoutEffect(() => {
    const view = new FixedLayout(source, host.current!, track.current!, () => current.current)
    port.current = layout.current = view
    return () => {
      view.dispose()
      port.current = layout.current = null
    }
  }, [source, port, current])
  useLayoutEffect(
    () => layout.current?.layout(),
    [settings, zoom, rotations, props.horizontalLock, props.trimMargins],
  )
  useLayoutEffect(() => layout.current?.setMarks(marks), [marks])
  return (
    <div
      ref={host}
      className="fixed-host"
      data-horizontal-lock={props.horizontalLock !== undefined}
      data-book-content=""
      data-tint={settings.pdfTint}
      aria-label="Document pages"
    >
      <div ref={track} className="fixed-track" />
    </div>
  )
}
