import { contextBridge, ipcRenderer, webUtils } from 'electron'
import type { Folio } from '../shared/api'

type Command = {
  [K in keyof Folio]: ReturnType<Folio[K]> extends Promise<unknown> ? K : never
}[keyof Folio]
const invoke = <K extends Command>(
  name: K,
  ...args: K extends 'drop' ? [string[]] : Parameters<Folio[K]>
) => ipcRenderer.invoke('folio:' + name, ...args) as ReturnType<Folio[K]>
const watch = <T>(name: string, handler: (item: T) => void) => {
  const callback = (_event: Electron.IpcRendererEvent, item: T) => handler(item)
  ipcRenderer.on('folio:' + name, callback)
  return () => ipcRenderer.removeListener('folio:' + name, callback)
}
const api: Folio = {
  platform: () => process.platform,
  syncStatus: (setup) => invoke('syncStatus', setup),
  syncAction: (action) => invoke('syncAction', action),
  syncRecoveryKey: () => invoke('syncRecoveryKey'),
  syncLink: (page) => invoke('syncLink', page),
  syncReading: (book) => ipcRenderer.send('folio:sync-reading', book),
  onSyncStatus: (handler) => watch('sync-status', handler),
  onSyncApplied: (handler) => watch('sync-applied', handler),
  updateStatus: () => invoke('updateStatus'),
  updateApp: (action) => invoke('updateApp', action),
  updateCodex: (action) => invoke('updateCodex', action),
  onUpdateStatus: (handler) => watch('update-status', handler),
  library: () => invoke('library'),
  update: (action) => invoke('update', action),
  choose: (directory) => invoke('choose', directory),
  drop: (files) => invoke('drop', files.map((f) => webUtils.getPathForFile(f)).filter(Boolean)),
  takeIncoming: () => invoke('takeIncoming'),
  cancelImport: () => invoke('cancelImport'),
  finishImports: (items, folder) => invoke('finishImports', items, folder),
  commitBookEdit: (callId) => invoke('commitBookEdit', callId),
  undoBookEdit: (book, edit) => invoke('undoBookEdit', book, edit),
  abandon: (id) => invoke('abandon', id),
  resetSamples: (restore) => invoke('resetSamples', restore),
  chooseCover: () => invoke('chooseCover'),
  editDetails: (id, details) => invoke('editDetails', id, details),
  exportOriginal: (id) => invoke('exportOriginal', id),
  exportNotes: (id, markdown, kind) => invoke('exportNotes', id, markdown, kind),
  getMarks: (id) => invoke('getMarks', id),
  getCanvas: (book, mark, key) => invoke('getCanvas', book, mark, key),
  putMark: (mark, expected) => invoke('putMark', mark, expected),
  removeMark: (id) => invoke('removeMark', id),
  startTablet: (address) => invoke('startTablet', address),
  allowTablet: (...args) => invoke('allowTablet', ...args),
  changeTablet: (...args) => invoke('changeTablet', ...args),
  pauseTablet: (...args) => invoke('pauseTablet', ...args),
  tabletPicker: (...args) => invoke('tabletPicker', ...args),
  saveTablet: (...args) => invoke('saveTablet', ...args),
  endTablet: (...args) => invoke('endTablet', ...args),
  onTablet: (handler) => watch('tablet', handler),
  chats: (id) => invoke('chats', id),
  saveChat: (chat) => invoke('saveChat', chat),
  history: (id) => invoke('history', id),
  visualURL: (html, layout) => invoke('visualURL', html, layout),
  saveMessage: (message, conversation) => invoke('saveMessage', message, conversation),
  deleteChat: (id) => invoke('deleteChat', id),
  openChatState: (book, chat) => invoke('openChatState', book, chat),
  saveChatDraft: (book, chat, draft) => invoke('saveChatDraft', book, chat, draft),
  forgetChatAccess: (book, chat) => invoke('forgetChatAccess', book, chat),
  chatDocument: (book, chat, hash) => invoke('chatDocument', book, chat, hash),
  chooseReferenceFolder: (book, chat, remember) =>
    invoke('chooseReferenceFolder', book, chat, remember),
  disconnectReferenceFolder: (id) => invoke('disconnectReferenceFolder', id),
  enableFullAccess: (book, chat) => invoke('enableFullAccess', book, chat),
  disableFullAccess: (id) => invoke('disableFullAccess', id),
  models: () => invoke('models'),
  ask: (request) => invoke('ask', request),
  stop: (id) => invoke('stop', id),
  answerTool: (id, result) => ipcRenderer.send('folio:tool-result', id, result),
  capture: (rect) => invoke('capture', rect),
  recognized: (id) => invoke('recognized', id),
  recognize: (id, page, image, rotation) => invoke('recognize', id, page, image, rotation),
  onRecognitionPreview: (handler) => watch('ocr-preview', handler),
  defineSelection: () => invoke('defineSelection'),
  openLink: (url) => invoke('openLink', url),
  setWindowAppearance: (dark, reading) => ipcRenderer.send('folio:appearance', dark, reading),
  ready: () => ipcRenderer.send('folio:ready'),
  onFiles: (handler) => watch('incoming', handler),
  onImportProgress: (handler) => watch('import-progress', handler),
  onMenu: (handler) => watch('menu', handler),
  onChat: (handler) => watch('chat', handler),
  onTool: (handler) => watch('tool', handler),
}
contextBridge.exposeInMainWorld('folio', api)
