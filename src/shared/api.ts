import type {
  Ask,
  Book,
  Chat,
  ChatDraft,
  ChatEvent,
  CodexStatus,
  FullAccess,
  ImportResult,
  Library,
  LibraryAction,
  Mark,
  Message,
  Meta,
  OCRLine,
  ReferenceFolder,
  ToolRequest,
  ToolResult,
  VisualLayout,
} from './model'

import type {
  CodexUpdateAction,
  CodexUpdateState,
  UpdateAction,
  UpdateSnapshot,
  UpdateState,
} from './updates'
import type { CanvasItem } from './canvas'
import type {
  TabletChange,
  TabletEvent,
  TabletInvitation,
  TabletHandoff,
  TabletSave,
  PickerReply,
} from './tablet'
import type { SyncAction, SyncStatus } from './sync'

export type MenuCommand =
  | 'updates'
  | 'import'
  | 'importDirectory'
  | 'folder'
  | 'find'
  | 'library'
  | 'settings'
  | 'readerSettings'
  | 'chat'
  | 'bookmark'
  | 'contents'
  | 'help'
  | 'notes'
  | 'newNote'
  | 'capture'
  | 'increaseScale'
  | 'decreaseScale'
  | 'resetScale'
  | 'bigger'
  | 'smaller'
  | 'resetZoom'
  | 'next'
  | 'previous'
type Watch<T> = (listener: (value: T) => void) => () => void

export type ImportMetadata = { id: string; metadata: Meta }
export type ImportOutcome = { book: Book } | { error: string }

export interface Rillo {
  platform(): string
  syncStatus(setup?: boolean): Promise<SyncStatus>
  syncAction(action: SyncAction): Promise<SyncStatus>
  syncRecoveryKey(): Promise<string>
  syncLink(page: 'account' | 'password'): Promise<void>
  syncReading(book: string): void
  onSyncStatus: Watch<SyncStatus>
  onSyncApplied: Watch<void>
  updateStatus(): Promise<UpdateSnapshot>
  updateApp(action: UpdateAction): Promise<UpdateState>
  updateCodex(action: CodexUpdateAction): Promise<CodexUpdateState>
  onUpdateStatus: Watch<UpdateSnapshot>
  library(): Promise<Library>
  update(action: LibraryAction): Promise<void>
  choose(directory?: boolean): Promise<ImportResult[]>
  drop(files: File[]): Promise<ImportResult[]>
  takeIncoming(): Promise<ImportResult[]>
  cancelImport(): Promise<void>
  finishImports(items: ImportMetadata[], folder: string | null): Promise<ImportOutcome[]>
  commitBookEdit(callId: string): Promise<Library>
  undoBookEdit(bookId: string, editId: string): Promise<Library>
  abandon(id: string): Promise<void>
  resetSamples(restore: boolean): Promise<Library>
  chooseCover(): Promise<string | null>
  editDetails(id: string, details: Meta): Promise<Library>
  exportOriginal(id: string): Promise<void>
  exportNotes(id: string, markdown: string, kind?: 'notes' | 'chat'): Promise<boolean>
  getMarks(id: string): Promise<Mark[]>
  getCanvas(book: string, mark: string, key: string): Promise<CanvasItem[]>
  putMark(mark: Mark, expectedCanvas?: string | null): Promise<void>
  removeMark(id: string): Promise<void>
  startTablet(address?: string): Promise<TabletInvitation>
  allowTablet(id: string, code: string, target: TabletHandoff): Promise<Mark>
  changeTablet(id: string, change: TabletChange): Promise<Mark>
  pauseTablet(id: string, pause: boolean): Promise<void>
  tabletPicker(id: string, reply: PickerReply): Promise<void>
  saveTablet(id: string, edit: TabletSave): Promise<Mark | undefined>
  endTablet(id: string, failed?: boolean): Promise<void>
  onTablet: Watch<TabletEvent>
  chats(bookId: string): Promise<Chat[]>
  saveChat(chat: Chat): Promise<void>
  history(chatId: string): Promise<Message[]>
  visualURL(html: string, layout: VisualLayout): Promise<string>
  saveMessage(message: Message, conversation?: Chat): Promise<Message>
  deleteChat(chatId: string): Promise<void>
  openChatState(
    bookId: string,
    chatId: string,
  ): Promise<{ draft?: ChatDraft; grant?: FullAccess | ReferenceFolder; warning?: string }>
  saveChatDraft(bookId: string, chatId: string, draft: ChatDraft): Promise<void>
  forgetChatAccess(bookId: string, chatId: string): Promise<void>
  chatDocument(bookId: string, chatId: string, hash: string): Promise<Uint8Array>
  chooseReferenceFolder(
    bookId: string,
    chatId: string,
    remember?: boolean,
  ): Promise<ReferenceFolder | null>
  disconnectReferenceFolder(id: string): Promise<void>
  enableFullAccess(bookId: string, chatId: string): Promise<FullAccess | null>
  disableFullAccess(id: string): Promise<void>
  models(): Promise<CodexStatus>
  ask(request: Ask): Promise<void>
  stop(requestId: string): Promise<void>
  answerTool(callId: string, result: ToolResult): void
  capture(rect: { x: number; y: number; width: number; height: number }): Promise<string>
  recognized(id: string): Promise<{ page: number; lines: OCRLine[] }[]>
  recognize(id: string, page: number, image: string, rotation?: number): Promise<OCRLine[]>
  onRecognitionPreview: Watch<{ id: string; page: number; lines: OCRLine[] }>
  defineSelection(): Promise<void>
  openLink(url: string): Promise<void>
  setWindowAppearance(dark: boolean, reading: boolean): void
  ready(): void
  onFiles: Watch<void>
  onImportProgress: Watch<number>
  onMenu: Watch<MenuCommand>
  onChat: Watch<ChatEvent>
  onTool: Watch<ToolRequest>
}
declare global {
  interface Window {
    rillo: Rillo
  }
}
