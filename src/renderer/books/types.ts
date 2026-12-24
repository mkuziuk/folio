import type { Box, Location, Meta } from '../../shared/model'

export interface Chapter extends Location {
  label: string
  depth: number
}
export interface FlowChapter {
  label: string
  depth: number
  target: HTMLElement
}
export interface FlowSource {
  kind: 'flow'
  content: HTMLElement
  chapters: FlowChapter[]
  initial?: HTMLElement
  sectioned: boolean
  deferred: Map<HTMLImageElement, () => Promise<void>>
  dispose: () => void
}
export type PageSize = { width: number; height: number }
export type PageLink = { box: Box; url?: string; page?: number; title?: string }
export type RenderTarget = {
  canvas: HTMLCanvasElement
  width: number
  dpr: number
  layer?: HTMLElement
  onAnnotation?: (box: Box) => void
  signal?: AbortSignal
}
export type PasswordRequest = (incorrect: boolean) => Promise<string | null>
export interface FixedSource {
  kind: 'fixed'
  flavor: 'pdf' | 'image' | 'djvu'
  pages: number
  pageLabels?: string[]
  coverPage?: number
  chapters: Chapter[]
  meta: Meta
  size: (page: number) => Promise<PageSize>
  draw: (page: number, target: RenderTarget) => Promise<PageLink[]>
  text: (page: number) => Promise<string>
  dispose: () => void
}
export type BookSource = FlowSource | FixedSource
export type NavNode = { label: string; href: string; subitems?: NavNode[] | null }
export type RawMetadata = { title?: unknown; author?: unknown; language?: unknown }
export interface ESection {
  id: string | number
  load: () => Promise<string> | string
  createDocument?: () => Promise<Document> | Document
  resolveHref?: (href: string) => string
  linear?: string
}
export interface Ebook {
  markdown?: boolean
  metadata?: RawMetadata
  sections: ESection[]
  toc?: NavNode[]
  landmarks?: { label: string; href: string; type?: string[] }[]
  dir?: string
  rendition?: { layout?: string }
  resolveHref?: (
    href: string,
  ) =>
    | Promise<{ index: number; anchor?: (doc: Document) => Node | Range | null }>
    | { index: number; anchor?: (doc: Document) => Node | Range | null }
    | null
  getSize?: (name: string) => number
  loadText?: (name: string) => Promise<string | null> | null
  loadBlob?: (name: string) => Promise<Blob | null> | null
  pictureSize?: (name: string) => Promise<PageSize | undefined>
  getCover?: () => Promise<Blob | null> | null
  destroy?: () => void
}
