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
import { fixedCanvas, fixedImage, paintTextLines, rotationStyle, safeScale } from '../books/media'
import type { FixedSource, PageSize } from '../books/types'
import { useCurrent } from '../components/UI'
import { addHighlight, findInText, noteMatch, passageExcerpt, TextIndex } from './text'
import type { FindOptions, Hit, ReturnLocation, ScanProgress, ViewPort, ViewProps } from './viewer'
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
import { facingCrop, measurePaper, protectMargins } from './pdfMargins'
import { paragraphRange } from './paragraph'
import './fixed.css'

type Props = ViewProps & {
  source: FixedSource
  zoom: FixedZoom
  rotations: Record<number, number>
  horizontalLock?: number
  trimMargins?: boolean
}
type Geometry = PageSize & {
  page: number
  left: number
  top: number
  rotation: number
  sourceRatio: number
  crop: Box
}
type Sheet = {
  el: HTMLElement
  paper: HTMLElement
  canvas: HTMLCanvasElement
  size: PageSize
  annotations: Box[]
  layer: HTMLElement
  marks: HTMLElement
  geometry: Geometry
  controller: AbortController
  loaded: boolean
  refining?: boolean
}
function needsRepaint(before: Geometry, after: Geometry) {
  if (before.rotation !== after.rotation || before.sourceRatio !== after.sourceRatio) return true
  // A new crop can reuse the live layers, even if it changes the fitted height.
  if (before.crop.w !== after.crop.w || before.crop.h !== after.crop.h) return false
  return before.width !== after.width || before.height !== after.height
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
    if (!range.intersectsNode(sheet)) continue
    const bounds = (sheet.querySelector('.sheet-page') ?? sheet).getBoundingClientRect()
    // A range inside one page has an unambiguous owner, even if its text
    // is outside the visible trim. Only cross-page selections need clipping.
    const frame = sheet.contains(range.commonAncestorContainer)
      ? bounds
      : sheet.getBoundingClientRect()
    const page = Number(sheet.dataset.page)
    // The text layer can report both a parent and its text node. Deduplicate
    // overlapping rectangles to avoid double-darkening the same line.
    for (const rect of Array.from(range.getClientRects()).filter(validRect)) {
      // The hidden margins of adjacent pages can overlap in a spread.
      if (
        rect.right <= frame.left ||
        rect.left >= frame.right ||
        rect.bottom <= frame.top ||
        rect.top >= frame.bottom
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
function paintOCR(layer: HTMLElement, size: PageSize, rotation: number, lines: OCRLine[]) {
  const recognitionAngle = lines[0]?.rotation ?? 0
  const { width, height } = rotatedSize(size, rotation - recognitionAngle)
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
  private margins = new Map<number, Box>()
  private markBoxes = new Map<number, Box[]>()
  private requesting = new Set<number>()
  private geometry: Geometry[] = []
  private sheets = new Map<number, Sheet>()
  private ocr = new Map<number, OCRLine[]>()
  private processed = new Set<number>()
  private pendingOCR = new Map<number, Promise<number>>()
  private observer: ResizeObserver
  private frame = 0
  private scrollFrame = 0
  private listeners = new AbortController()
  private marks: Mark[] = []
  private find?: Citation & { textBoxes?: Box[] }
  private initialSize?: PageSize
  private previousLayout?: { key: string; height: number; lock?: number }
  private anchor = 0
  private pendingScroll?: number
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
    if (refresh) this.previousLayout = undefined
    cancelAnimationFrame(this.frame)
    this.frame = requestAnimationFrame(() => this.layout())
  }
  private pageCrop(page: number, rotation: number) {
    const crop = this.margins.get(page)
    if (!crop || crop === fullImage) return fullImage
    if (protectMargins(crop, this.markBoxes.get(page) ?? []) === fullImage) return fullImage
    const found = this.find?.page === page && (this.find.boxes ?? this.find.textBoxes)
    if (found && protectMargins(crop, found) === fullImage) return fullImage
    return rotateBox(crop, rotation)
  }
  layout(force = false, horizontal?: number) {
    if (!this.initialSize || !this.host.clientWidth || !this.host.clientHeight) return
    const { settings, zoom, rotations, horizontalLock, trimMargins } = this.props()
    let measured = false
    if (trimMargins) {
      for (const [page, sheet] of this.sheets) {
        if (!sheet.loaded || this.margins.has(page)) continue
        const adjacent = this.margins.get(page - 1) ?? this.margins.get(page + 1)
        const crop = protectMargins(measurePaper(sheet.canvas, adjacent), sheet.annotations)
        this.margins.set(page, crop)
        measured ||= crop !== fullImage || (page === this.page && this.pendingScroll !== undefined)
      }
    }
    const cw = this.host.clientWidth,
      ch = this.host.clientHeight
    const key = [cw, settings.mode, zoom, trimMargins, JSON.stringify(rotations)].join('-')
    const previous = this.previousLayout
    this.previousLayout = { key, height: ch, lock: horizontalLock }
    const refit = !force && previous?.key === key
    if (refit && previous.height === ch && !measured) return
    // A horizontal scrollbar can change the height a frame after zoom or
    // unlock. A pan may already be visible but its scroll frame still pending.
    if (refit && previous.height !== ch && !this.scroll && this.pendingScroll === undefined) {
      const current = this.sheets.get(this.page)
      if (current) this.anchor = this.sourceAnchor(current.geometry, this.host.scrollTop)
    }
    const alignment =
      horizontalLock ??
      horizontal ??
      previous?.lock ??
      (refit ? horizontalPosition(this.host) : 0.5)
    // Loading a landscape page can introduce a horizontal scrollbar after a
    // jump to the end. Preserve the bottom edge across that change in height.
    const atEnd =
      !force &&
      this.scroll &&
      settings.mode === 'scroll' &&
      this.page === this.count &&
      this.host.scrollTop !== this.pendingScroll &&
      this.host.scrollTop > 1 &&
      !scrollEdges(this.host).canNext
    this.scroll = settings.mode === 'scroll'
    this.spread = settings.mode === 'spread' && cw >= 580 ? 2 : 1
    const margin = 16,
      gap = this.spread > 1 ? 12 : 18
    const available = cw - 2 * margin
    const maxW = Math.max(80, (available - (this.spread - 1) * gap) / this.spread)
    const maxH = ch - 18
    const positions: Geometry[] = []
    const first = this.scroll ? 1 : this.page
    const last = this.scroll ? this.count : Math.min(this.page + this.spread - 1, this.count)
    let top = this.scroll ? 12 : 0
    let rowW = 0,
      rowH = 0
    for (let page = first; page <= last; page++) {
      const rotation = this.pageRotation(page)
      const size = rotatedSize(this.sizes.get(page) ?? this.initialSize, rotation)
      let crop = trimMargins ? this.pageCrop(page, rotation) : fullImage
      if (this.spread === 2 && first !== last && crop !== fullImage) {
        const facing = page === first ? last : first
        if (this.pageRotation(facing) === rotation)
          crop = facingCrop(crop, this.pageCrop(facing, rotation))
      }
      const sourceRatio = size.width / size.height
      const ratio = (sourceRatio * crop.w) / crop.h
      const fit = this.scroll
        ? Math.min(maxW, Math.max(740, maxH * ratio))
        : Math.min(maxW, maxH * ratio)
      const width = Math.max(1, Math.round(zoom === 'width' ? maxW : fit * zoom))
      const height = Math.max(1, Math.round(width / ratio))
      positions.push({ width, height, left: 0, top, page, rotation, sourceRatio, crop })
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
    // Keep the reading position in source coordinates, including while a
    // newly mounted page is waiting for its first paint.
    const offset = active
      ? clamp((this.anchor - active.crop.y) / active.crop.h, 0, 1) * active.height
      : 0
    const target = this.scroll && active ? active.top + offset - 12 : offset
    this.host.scrollTop = target
    // A provisional full page may be shorter than the trimmed page. Don't
    // replace the saved position with the browser's temporary scroll limit.
    this.pendingScroll =
      trimMargins && !this.margins.has(this.page) && target > this.host.scrollTop + 1
        ? this.host.scrollTop
        : undefined
    this.host.scrollLeft = Math.round((trackWidth - cw) * alignment)
    this.renderVisible()
    if (atEnd && active) {
      this.host.scrollTop = this.host.scrollHeight
      this.anchor = this.sourceAnchor(active, this.host.scrollTop - active.top + 12)
    }
    this.report()
  }

  private sourceAnchor(g: Geometry, offset: number) {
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
      if (sheet && needsRepaint(sheet.geometry, geometry)) {
        this.remove(sheet)
        sheet = undefined
      }
      if (!sheet) this.create(geometry)
      else if (sheet.geometry !== geometry) this.position(sheet, geometry)
    }
    for (const [page, sheet] of this.sheets) if (!next.has(page)) this.remove(sheet)
  }
  private remove(sheet: Sheet) {
    sheet.controller.abort()
    sheet.el.remove()
    this.sheets.delete(sheet.geometry.page)
  }
  private position(sheet: Sheet, geometry: Geometry) {
    sheet.geometry = geometry
    const { width, height, left, top, crop } = geometry
    Object.assign(sheet.el.style, {
      width: width + 'px',
      height: height + 'px',
      top: top + 'px',
      left: left + 'px',
    })
    // Fit the visible window, but keep the canvas, text, links and marks in
    // one full-page coordinate system. Toggling reuses the live page.
    const w = width / crop.w,
      h = height / crop.h
    Object.assign(sheet.paper.style, {
      left: -crop.x * w + 'px',
      top: -crop.y * h + 'px',
      transform:
        w === sheet.size.width && h === sheet.size.height
          ? 'none'
          : 'scale(' + w / sheet.size.width + ',' + h / sheet.size.height + ')',
    })
    if (sheet.loaded && crop !== fullImage)
      this.sharpen(sheet, rotatedSize({ width: w, height: h }, geometry.rotation))
  }
  private sharpen(sheet: Sheet, { width, height }: PageSize) {
    // When enabling trim on an already painted page, keep it readable while
    // PDF.js replaces just the bitmap at the new device resolution.
    const dpr = safeScale(width, height, Math.max(1.6, window.devicePixelRatio))
    if (sheet.refining || width * dpr <= sheet.canvas.width * 1.08) return
    const canvas = document.createElement('canvas')
    canvas.setAttribute('aria-hidden', 'true')
    const { signal } = sheet.controller
    sheet.refining = true
    void this.source
      .draw(sheet.geometry.page, { canvas, width, dpr, signal })
      .then(() => {
        if (signal.aborted) return
        sheet.canvas.replaceWith(canvas)
        sheet.canvas = canvas
      })
      .catch(() => {}) // The original bitmap remains usable.
      .finally(() => {
        sheet.refining = false
      })
  }
  private create(geometry: Geometry) {
    const { width, height, page, rotation, crop } = geometry
    const el = document.createElement('section')
    el.className = 'fixed-sheet'
    el.dataset.page = String(page)
    el.dataset.rotation = String(rotation)
    el.setAttribute('aria-label', pageLabel(page))
    const paper = document.createElement('div')
    paper.className = 'sheet-page'
    const size = { width: width / crop.w, height: height / crop.h }
    paper.style.width = size.width + 'px'
    paper.style.height = size.height + 'px'
    const canvas = document.createElement('canvas'),
      layer = document.createElement('div'),
      marks = document.createElement('div'),
      spinner = document.createElement('div')
    layer.className = 'textLayer'
    marks.className = 'sheet-marks'
    spinner.className = 'sheet-loading'
    canvas.setAttribute('aria-hidden', 'true')
    const surface = document.createElement('div')
    const native = rotatedSize(size, rotation)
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
      size,
      annotations: [],
      layer,
      marks,
      geometry,
      controller: new AbortController(),
      loaded: false,
    }
    this.position(sheet, geometry)
    this.sheets.set(page, sheet)
    const { signal } = sheet.controller
    // Leave room for the first fit before the bounds are known. Subsequent
    // visits render at exactly the fitted size, subject to safeScale.
    const pending = this.props().trimMargins && !this.margins.has(page)
    const dpr = Math.max(1.6, window.devicePixelRatio) * (pending ? 1.25 : 1)
    if (pending) paper.hidden = true
    this.source
      .draw(page, {
        canvas,
        width: native.width,
        dpr,
        layer,
        signal,
        onAnnotation: (box) => sheet.annotations.push(box),
      })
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
        sheet.loaded = true
        if (this.props().trimMargins && !this.margins.has(page)) this.layout()
        paper.hidden = false
        if (signal.aborted) return
        const ocr = this.ocr.get(page)
        if (ocr) paintOCR(sheet.layer, sheet.size, rotation, ocr)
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
      if (this.host.scrollTop === this.pendingScroll && !this.margins.has(this.page)) return
      this.pendingScroll = undefined
      if (!this.scroll) {
        const current = this.sheets.get(this.page)
        if (current) {
          this.anchor = this.sourceAnchor(current.geometry, this.host.scrollTop)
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
      this.anchor = this.sourceAnchor(active, this.host.scrollTop - active.top + 12)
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
  returnLocation() {
    return { page: this.page, scroll: this.anchor, horizontal: horizontalPosition(this.host) }
  }
  go(location: Citation & ReturnLocation, span?: TextSpan, query?: string) {
    emptySelection()
    this.clearFind()
    const next = this.pageFor(location)
    if (span || query || location.boxes?.length)
      this.find = { page: next, span, query, boxes: location.boxes }
    this.page = next
    this.anchor = location.scroll ?? 0
    this.layout(true, location.horizontal)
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
  preview(page: number, signal: AbortSignal) {
    // Draw off the reading surface, without a text layer, OCR or JPEG round trip.
    return fixedCanvas(this.source, page, 560, this.pageRotation(page), { signal })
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
      paintOCR(layer, sheet.size, sheet.geometry.rotation, lines)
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
      if (ocr) paintOCR(layer, { width, height }, 0, ocr)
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
      const { rotation, left, top, width, height, crop } = sheet.geometry
      const box = stored && rotateBox(stored, rotation)
      if (
        box &&
        this.props().horizontalLock === undefined &&
        this.host.scrollWidth > this.host.clientWidth
      ) {
        this.host.scrollLeft =
          left + ((box.x + box.w / 2 - crop.x) * width) / crop.w - this.host.clientWidth / 2
      }
      if (box && (this.scroll || this.host.scrollHeight > this.host.clientHeight)) {
        this.host.scrollTop =
          top + ((box.y - crop.y) * height) / crop.h - this.host.clientHeight * 0.25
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
    // A faint PDF label or OCR match can lie outside the sampled ink.
    // Reveal it before scrolling and keep it visible through later refits.
    this.find.textBoxes = rectsForRange(range, this.host)
    const { page, rotation, crop } = sheet.geometry
    if (crop !== fullImage && this.pageCrop(page, rotation) === fullImage)
      this.layout(true, horizontalPosition(this.host))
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
    const found = this.find
    this.find = undefined
    if (found?.boxes) for (const sheet of this.sheets.values()) this.drawMarks(sheet)
    const boxes = found?.boxes ?? found?.textBoxes
    if (found && boxes) {
      const crop = this.margins.get(found.page)
      if (
        this.props().trimMargins &&
        this.sheets.size &&
        crop &&
        protectMargins(crop, boxes) !== crop
      )
        this.schedule(true)
    }
    CSS.highlights.delete('rillo-find')
  }
  setMarks(marks: Mark[]) {
    this.marks = marks.filter((m) => m.type !== 'clip' && m.boxes?.length)
    const previous = this.markBoxes
    this.markBoxes = new Map()
    for (const mark of marks) {
      for (const box of mark.boxes ?? []) {
        const page = box.page ?? mark.page
        if (!this.markBoxes.has(page)) this.markBoxes.set(page, [])
        this.markBoxes.get(page)!.push(box)
      }
    }
    if (this.props().trimMargins) {
      for (const [page, crop] of this.margins) {
        if (
          protectMargins(crop, previous.get(page) ?? []) !==
          protectMargins(crop, this.markBoxes.get(page) ?? [])
        ) {
          this.schedule(true)
          break
        }
      }
    }
    for (const sheet of this.sheets.values()) this.drawMarks(sheet)
  }
  private drawMarks(sheet: Sheet) {
    const elements: HTMLElement[] = []
    for (const mark of this.marks)
      for (const box of mark.boxes!) {
        if ((box.page ?? mark.page) !== sheet.geometry.page) continue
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
      const mark = this.marks.find((m) =>
        m.boxes?.some(
          (b) =>
            (b.page ?? m.page) === page && x >= b.x && x <= b.x + b.w && y >= b.y && y <= b.y + b.h,
        ),
      )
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
