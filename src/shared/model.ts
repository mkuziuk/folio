import type { CanvasNote, CanvasEdit, Ink, ToolWidths } from './canvas'

export type PageMode = 'single' | 'spread' | 'scroll'
export type Paper = 'paper' | 'cream' | 'white' | 'mist' | 'dusk' | 'night'
export type FontName =
  | 'Iowan Old Style'
  | 'Georgia'
  | 'Charter'
  | 'Athelas'
  | 'Baskerville'
  | 'Palatino'
  | 'System'
  | 'Helvetica Neue'
  | 'Menlo'
export type HighlightColor = 'yellow' | 'mint' | 'blue' | 'rose' | 'purple'
export type FolderColor = 'clay' | 'sage' | 'ocean' | 'violet' | 'gold' | 'rose' | 'slate'
export type Sort = 'manual' | 'recent' | 'added' | 'title' | 'author' | 'progress'
export type View = 'grid' | 'list'
export type ChatOptions = { model: string; effort: string; speed: string }
export type Appearance = 'light' | 'dark' | 'system'

export interface ReaderSettings {
  mode: PageMode
  theme: Paper
  font: FontName
  fontSize: number
  lineHeight: number
  width: number
  justify: boolean
  hyphenate: boolean
  spacing: number
  paragraph: number
  pageMotion: boolean
  brightness: number
  showChapterTitle: boolean
  autoHide: boolean
  pdfTint: boolean
}

export const defaultReader: ReaderSettings = {
  mode: 'single',
  theme: 'paper',
  font: 'Iowan Old Style',
  fontSize: 21,
  lineHeight: 1.55,
  width: 680,
  justify: false,
  hyphenate: true,
  spacing: 0,
  paragraph: 0.6,
  pageMotion: true,
  brightness: 100,
  showChapterTitle: true,
  autoHide: false,
  pdfTint: false,
}
export const chatFontRange = { min: 11, max: 28 }
export const appScaleRange = { min: 80, max: 150, step: 10 }
export interface Settings {
  reader: ReaderSettings
  appearance: Appearance
  appScale: number
  view: View
  shelf?: { filter: string; top: number }
  sort: Sort
  bookSize: number
  chat: ChatOptions
  chatWidth: number | 'full'
  chatFontSize: number
  checkForUpdates: boolean
  tabletWriting: boolean
  showMetadata: boolean
  highlightColor: HighlightColor
  allowBookSearch: boolean
}
export const defaultSettings: Settings = {
  reader: defaultReader,
  appearance: 'light',
  appScale: 100,
  view: 'grid',
  sort: 'manual',
  bookSize: 1,
  chat: { model: '', effort: '', speed: 'default' },
  chatWidth: 370,
  chatFontSize: 14,
  checkForUpdates: true,
  tabletWriting: false,
  showMetadata: true,
  highlightColor: 'yellow',
  allowBookSearch: true,
}

export const formats = {
  ebook: [
    'epub',
    'kepub',
    'ibooks',
    'mobi',
    'prc',
    'azw',
    'azw3',
    'kf8',
    'fb2',
    'fb3',
    'fbz',
    'fb2.zip',
  ],
  pdf: ['pdf', 'azw4'],
  text: ['txt', 'text', 'log'],
  markdown: ['md', 'markdown', 'mdown', 'mkd', 'mkdn', 'mdwn', 'mdtext', 'mdtxt', 'rmd', 'qmd'],
  html: ['html', 'htm', 'xhtml'],
  word: ['docx'],
  rich: ['rtf', 'doc', 'odt', 'webarchive', 'wordml'],
  comic: ['cbz', 'cbr', 'cb7', 'cbt', 'rar', '7z'],
  zip: ['zip', 'htmlz', 'zhtml', 'txtz'],
  legacy: ['pdb', 'tcr'],
  djvu: ['djvu', 'djv'],
  image: ['jpg', 'jpeg', 'png', 'bmp', 'webp', 'gif', 'avif', 'tif', 'tiff', 'heic', 'heif'],
  calibre: ['kfx', 'lit', 'lrf', 'pml', 'pmlz', 'rb', 'snb', 'chm', 'cbc'],
} as const
export type Format = keyof typeof formats
export const supportedExtensions = Object.values(formats).flat()
export function extensionOf(name: string) {
  const lower = name.toLowerCase()
  if (lower.endsWith('.fb2.zip')) return 'fb2.zip'
  return lower.includes('.') ? lower.split('.').at(-1)! : ''
}
export function identify(name: string): Format | undefined {
  const ext = extensionOf(name)
  return (Object.keys(formats) as Format[]).find((k) =>
    (formats[k] as readonly string[]).includes(ext),
  )
}
export function titleFromName(name: string) {
  return (
    name
      .slice(0, name.length - extensionOf(name).length - 1)
      .replace(/[_]+/g, ' ')
      .trim() || 'Untitled'
  )
}
export function sourceURL(id: string) {
  return '/books/' + id + '/content'
}
export function coverURL(book: Pick<Book, 'id' | 'cover'>) {
  return '/books/' + book.id + '/cover?v=' + book.cover
}

export interface Folder {
  id: string
  name: string
  color: FolderColor
}

// Page numbers start at 1. Reflowable books keep a text offset too, so a change
// in size, layout, theme or sidebar width can preserve the passage on screen.
export interface Location {
  page: number
  offset?: number
}
export interface Position extends Location {
  pages: number
  chapter: string
  fraction: number
  scroll?: number
}
export type Box = { x: number; y: number; w: number; h: number; page?: number }
export type TextSpan = { start: number; end: number }
export interface Clip extends Location {
  /** Exact text deliberately selected in the reader, without surrounding context. */
  selectedText?: boolean
  markId?: string
  document?: { kind: 'pdf' | 'text'; pages: number; hash?: string; bytes?: Uint8Array }
  pinned?: boolean
  endOffset?: number
  query?: string
  match?: TextSpan
  kind: 'text' | 'page' | 'image' | 'area' | 'file' | 'reply'
  /** Local anchor in a Codex reply. Like a file, a reply has no book page. */
  reply?: { id: string; start: number; math?: TextSpan[] }
  label: string
  text: string
  span?: TextSpan
  boxes?: Box[]
  image?: string
  chapter?: string
}
export function isBookClip(clip: Clip) {
  return clip.kind !== 'file' && clip.kind !== 'reply'
}
export function isSelectedText(clip: Clip) {
  return (
    clip.selectedText === true &&
    clip.kind === 'text' &&
    !clip.image &&
    !clip.query &&
    !clip.match &&
    !!clip.text.trim() &&
    (!!clip.span || !!clip.boxes?.length)
  )
}
export interface Mark extends Location {
  id: string
  bookId: string
  type: 'highlight' | 'bookmark' | 'clip' | 'note'
  color: HighlightColor
  quote: string
  note: string
  canvas?: CanvasNote
  answerId?: string
  citations?: Citation[]
  question?: string
  chapter: string
  span?: TextSpan
  boxes?: Box[]
  image?: string
  created: number
}
export interface FileInfo {
  id: string
  // The shelf ID is stable across edits. Older imports used their hash as ID.
  contentHash?: string
  name: string
  format: Format
  size: number
  contentSize?: number
  packed?: boolean
  extension: string
}
export type FixedZoom = 'width' | number
export interface DocumentView {
  zoom: FixedZoom
  rotations: Record<number, number>
  trimMargins?: boolean
  /** Fraction of the horizontal scroll range to keep fixed across page turns. */
  horizontalLock?: number
}
export const navigationTabs = ['contents', 'bookmarks', 'notes'] as const
export type NavigationTab = (typeof navigationTabs)[number]
export type TabletTools = { pen: Ink; highlighter: Ink; touch: boolean; widths?: ToolWidths }
export interface Book extends FileInfo {
  editId?: string
  previousFile?: Pick<FileInfo, 'format' | 'size' | 'contentSize' | 'packed' | 'contentHash'> & {
    editId?: string
  }
  chatOpen?: boolean
  chatId?: string
  preventSpoilers?: boolean
  navigation?: { tab: NavigationTab; open: boolean }
  canvasWidths?: ToolWidths
  tabletTools?: TabletTools
  document?: DocumentView
  reader?: ReaderSettings | null
  title: string
  author: string
  folder: string | null
  cover: number
  added: number
  opened: number
  favorite: boolean
  finished: boolean
  position?: Position
  starter?: string
}
export type Meta = { title: string; author: string; cover?: string }
export interface Library {
  books: Book[]
  folders: Folder[]
  settings: Settings
}

export type LibraryAction =
  | { type: 'settings'; settings: Partial<Settings> }
  | { type: 'add'; book: Book }
  | { type: 'remove'; ids: string[] }
  | { type: 'folder'; folder: Folder }
  | { type: 'deleteFolder'; id: string }
  | { type: 'orderFolders'; ids: string[] }
  | { type: 'move'; ids: string[]; folder: string | null }
  | { type: 'reorder'; ids: string[] }
  | {
      type: 'edit'
      ids: string[]
      changes: Partial<
        Pick<
          Book,
          | 'title'
          | 'author'
          | 'favorite'
          | 'finished'
          | 'position'
          | 'opened'
          | 'cover'
          | 'document'
          | 'reader'
          | 'chatOpen'
          | 'chatId'
          | 'preventSpoilers'
          | 'navigation'
          | 'canvasWidths'
          | 'tabletTools'
        >
      >
    }

export interface Model {
  id: string
  name: string
  default: boolean
  efforts: string[]
  defaultEffort: string
  speeds: Array<{ id: string; name: string; description: string }>
  images: boolean
}
export type CodexStatus = { models: Model[]; connected: boolean; problem?: string }
export interface Citation extends Location {
  label?: string
  span?: TextSpan
  boxes?: Box[]
  query?: string
}
export type BookLookup = {
  kind: 'search' | 'visual' | 'text' | 'contents'
  query?: string
  locations: Citation[]
}
export type ChatDraft = { text: string; sharePage: boolean; options?: ChatOptions }
export type ReferenceFolder = { remembered?: boolean; id: string; name: string; chatId: string }
// A session capability, issued in the main process. Never persist it in history.
export type FullAccess = { id: string; chatId: string; full: true }
export type ReferenceSource = { name: string; pages: number[]; attachment?: number }
export type ReferenceAction =
  | { name: 'read_reference'; first: number; last: number }
  | { name: 'search_reference'; query: string; first: number }
  | { name: 'view_reference'; page: number }
export type ReferenceTool = {
  name: 'reference'
  folderId: string
  file: { name: string; bytes: Uint8Array }
  action: ReferenceAction
}
export type ChatVisual = { title: string; html: string; height: number }
export type VisualLayout = { width: number; fontSize: number; dark: boolean }
export const visualHeight = (height: number) => clamp(height, 40, 1600)
export type Message = {
  id: string
  bookId: string
  chatId: string
  role: 'assistant' | 'user'
  text: string
  visuals?: ChatVisual[]
  clips?: Clip[]
  readAt?: Location
  citations?: Citation[]
  lookups?: BookLookup[]
  referenceSources?: ReferenceSource[]
  revisionId?: string
  bookEditId?: string
  noteIds?: string[]
  time: number
  model?: string
  interrupted?: boolean
}
export interface Chat {
  id: string
  bookId: string
  title: string
  updated: number
}
export interface Ask {
  id: string
  bookId: string
  options: ChatOptions
  question: string
  visualLayout?: VisualLayout
  clips: Clip[]
  current: Position
  lastVisible?: number
  history: (Pick<Message, 'role' | 'text'> & { saved?: string[] })[]
  contents: string
  preventSpoilers: boolean
  allowBookSearch: boolean
  folder?: Pick<ReferenceFolder, 'id' | 'chatId'>
  fullAccess?: FullAccess
  notes?: Array<
    Pick<Mark, 'id' | 'page' | 'quote' | 'note'> & { canvas?: string; canvasKey?: string }
  >
}
export type BookTool =
  | { name: 'read_pages'; first: number; last?: number }
  | { name: 'search_book'; query: string }
  | { name: 'view_page'; page: number }
  | { name: 'book_contents' }
export type WritingTool =
  | {
      name: 'add_note'
      accessId: string
      page: number
      text?: string
      reference?: number
      quote?: string
      occurrence?: number
      color?: HighlightColor
      moveId?: string
      keepAnchor?: boolean
      canvas?: CanvasEdit[]
      canvasKey?: string
    }
  | { name: 'save_book_revision'; accessId: string; info: FileInfo }
  | { name: 'save_book_in_place'; accessId: string; info: FileInfo }
export type ToolRequest = {
  requestId: string
  bookId: string
  callId: string
  tool:
    | BookTool
    | ReferenceTool
    | WritingTool
    | { name: 'attachment'; reference: number; action: ReferenceAction }
}
export type ToolResult = { text: string; image?: string; error?: boolean }
export type ChatEvent =
  | { id: string; type: 'delta'; text: string }
  | { id: string; type: 'status'; text: string }
  | { id: string; type: 'visual'; visual: ChatVisual }
  | { id: string; type: 'result'; text: string }
  | { id: string; type: 'error'; text: string }
  | { id: string; type: 'stopped' }
export type ImportResult = {
  info?: FileInfo
  pendingId?: string
  duplicate?: Book
  error?: string
  name: string
}
export type OCRLine = { text: string; box: Box; rotation?: number }
export const folderColors: FolderColor[] = [
  'clay',
  'sage',
  'ocean',
  'violet',
  'gold',
  'rose',
  'slate',
]
export const highlightColors: HighlightColor[] = ['yellow', 'mint', 'blue', 'rose', 'purple']
export const clamp = (value: number, min: number, max: number) =>
  Math.max(min, Math.min(max, value))
export const clean = (s: string) =>
  s
    .replace(/[\u200b\u00ad\u2060]/g, '')
    .replace(/\s+/gu, ' ')
    .trim()
export const errorMessage = (e: unknown) =>
  e instanceof Error
    ? e.message.replace(/^Error invoking remote method '[^']+': (Error: )?/, '')
    : String(e)
