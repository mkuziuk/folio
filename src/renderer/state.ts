import { createContext, useContext } from 'react'
import type { Book, Library, LibraryAction, Settings } from '../shared/model'

export interface AlertInfo {
  message: string
  action?: string
  onAction?: () => void
  error?: boolean
}
export interface AppState {
  library: Library
  opened?: Book
  update: (action: LibraryAction) => Promise<Library>
  configure: (settings: Partial<Settings>) => void
  replace: (next: Library) => void
  openBook: (book: Book) => void
  closeBook: () => void
  addBooks: (folder?: string | null) => void
  importing: boolean
  showSettings: () => void
  showSync: () => void
  showHelp: () => void
  alert: (notice: string | AlertInfo) => void
  error: (error: unknown) => void
}
export const AppContext = createContext<AppState | null>(null)
export function useApp() {
  const app = useContext(AppContext)
  if (!app) throw new Error('Rillo was not initialized.')
  return app
}
