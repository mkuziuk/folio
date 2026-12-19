import type { RefObject } from 'react'
import type {
  Book,
  Citation,
  Clip,
  Location,
  Mark,
  Position,
  ReaderSettings,
  TextSpan,
} from '../../shared/model'
import type { Chapter } from '../books/types'
import { clamp } from '../../shared/model'

// The restored chat and its loading placeholder must occupy the same space.
// Otherwise the reader paginates once for each width as the panel opens.
export function chatPanelWidth(preferred = 700, viewport = window.innerWidth) {
  return clamp(Math.round(preferred), 318, Math.min(700, viewport - 380))
}

export type Hit = Location & { before: string; match: string; after: string; span: TextSpan }
export type SelectionInfo = {
  clip: Clip
  rect: DOMRect
  mark?: Mark
  footnote?: { title: string; destination: Location }
}
export type ReadingState = {
  position: Position
  pageLabels?: string[]
  chapters: Chapter[]
  spread: number
  noText?: boolean
  scrolling?: ScrollEdges
}
export type FindOptions = {
  limit?: number
  lastPage?: number
  signal?: AbortSignal
  partial?: (hits: Hit[]) => void
}
export interface ScanProgress {
  page: number
  total: number
  found: number
}
export type BookPages = Pick<
  ViewPort,
  'pageFor' | 'locationFor' | 'getPage' | 'search' | 'noteAnchor'
>
export interface ViewPort {
  finishNavigation?(): void
  snapshot?(signal: AbortSignal, last: number): BookPages
  turn(direction: number): void
  go(location: Citation, hit?: TextSpan, query?: string): void
  keep?(location: Location): void
  pageFor(location: Location): number
  locationFor(page: number): Location
  pageAt(x: number, y: number): Location
  getPage(page: number, withImage?: boolean): Promise<Clip>
  passage(hit: Hit, lastPage: number): Promise<Clip | undefined>
  pageRotation?(page: number): number
  captureArea?(bounds: DOMRect): Promise<Pick<Clip, 'image' | 'boxes' | 'page'> | undefined>
  noteAnchor?(
    page: number,
    quote: string,
    occurrence: number | undefined,
    signal: AbortSignal,
  ): Promise<Clip>
  search(query: string, options?: FindOptions): Promise<Hit[]>
  clearFind(): void
  recognize?(): Promise<number>
  recognizeAll?(signal: AbortSignal, progress: (value: ScanProgress) => void): Promise<ScanProgress>
}
export interface ViewProps {
  book: Book
  settings: ReaderSettings
  marks: Mark[]
  port: RefObject<ViewPort | null>
  report: (reading: ReadingState) => void
  select: (item?: SelectionInfo) => void
  follow: (location: Location) => void
  focus: () => void
  error: (e: unknown) => void
}
export function chapterAt(chapters: Chapter[], location: Location) {
  for (let i = chapters.length - 1; i >= 0; i--) {
    const entry = chapters[i]
    if (
      entry.page < location.page ||
      (entry.page === location.page &&
        (location.offset === undefined ||
          entry.offset === undefined ||
          entry.offset <= location.offset + 2))
    )
      return entry.label
  }
  return ''
}
export function selectedRange(root: Node) {
  const selection = window.getSelection()
  if (!selection || !selection.rangeCount || selection.isCollapsed || !selection.toString().trim())
    return
  const range = selection.getRangeAt(0)
  if (root.contains(range.commonAncestorContainer)) return range
}
export function emptySelection() {
  window.getSelection()?.removeAllRanges()
}
export function pageLabel(page: number) {
  return 'Page ' + page
}
export function isCancelled(error: unknown) {
  return (
    error instanceof Error && ['AbortError', 'RenderingCancelledException'].includes(error.name)
  )
}
export function validRect(rect: DOMRect) {
  return rect.width > 0.25 && rect.height > 0.25
}
export function displayRect(range: Range) {
  const list = Array.from(range.getClientRects()).filter(validRect)
  return (
    list.find(
      (rect) =>
        rect.top > 0 &&
        rect.left >= 0 &&
        rect.right <= window.innerWidth &&
        rect.bottom <= window.innerHeight,
    ) ??
    list[0] ??
    range.getBoundingClientRect()
  )
}

export type ScrollEdges = { canPrev: boolean; canNext: boolean }
export function scrollEdges(el: HTMLElement): ScrollEdges {
  return {
    canPrev: el.scrollTop > 1,
    canNext: el.scrollTop + el.clientHeight < el.scrollHeight - 1,
  }
}
export const scrollMotion = (settings: ReaderSettings): ScrollBehavior =>
  settings.pageMotion && !matchMedia('(prefers-reduced-motion: reduce)').matches
    ? 'smooth'
    : 'instant'
