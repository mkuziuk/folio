import {
  app,
  BrowserWindow,
  dialog,
  ipcMain,
  Menu,
  nativeImage,
  powerMonitor,
  protocol,
  safeStorage,
  session,
  shell,
  systemPreferences,
} from 'electron'
import type { MenuItemConstructorOptions as MenuItem } from 'electron'
import { execFileSync } from 'node:child_process'
import { basename, dirname, extname, join, resolve, sep } from 'node:path'
import { Readable } from 'node:stream'
import { copyFile, readFile, realpath, writeFile, stat } from 'node:fs/promises'
import {
  accessSync,
  constants,
  createReadStream,
  existsSync,
  lstatSync,
  mkdirSync,
  mkdtempDisposableSync,
  readFileSync,
  writeFileSync,
} from 'node:fs'
import { Updates } from './updates/controller'
import { CodexUpdates } from './updates/codex'
import { updateKind } from './updates/release'
import { relaunchLinux } from './updates/linux'
import { installedMac } from './updates/mac'
import { launchDocuments } from './platform'
import { Recognition } from './recognition'
import { Storage } from './storage'
import { TabletNotes } from './tabletNotes'
import { LibrarySync } from './sync/controller'
import { macProfile } from './sync/mac'
import { ProtectedProfile, systemProtection } from './sync/profile'
import { marker } from './sync/remote'
import { Codex } from './codex'
import { isVisualURL, previewVisual, visualResource, visualScheme, visualURL } from './visualFrame'
import { randomUUID } from 'node:crypto'
import { WritingSession } from './writing'
import { FolderGrant } from './referenceFolder'
import { clamp, errorMessage, supportedExtensions, type OCRLine } from '../shared/model'
import type { MenuCommand, Rillo } from '../shared/api'

// The UI test harness supplies a separate profile and an agent app bundle.
// Keep every launch path, including Finder events, invisible during testing.
const hiddenTest = process.env.RILLO_TEST_HIDDEN === '1' && !!process.env.RILLO_USER_DATA
if (hiddenTest && process.platform === 'darwin') app.setActivationPolicy('accessory')
const isMac = process.platform === 'darwin'
app.setName('Rillo')
if (process.platform === 'win32') app.setAppUserModelId('app.rillo.reader')
// Electron uses this desktop file's ID for both Wayland app_id and X11 WM_CLASS.
if (process.platform === 'linux') app.setDesktopName('app.rillo.reader.desktop')
const home = process.env.RILLO_USER_DATA || join(app.getPath('appData'), 'Rillo Reader')
const assets = app.isPackaged ? process.resourcesPath : join(app.getAppPath(), 'dist')
const renderer = join(app.getAppPath(), 'dist', 'renderer')
const storeBounds = join(home, 'window.json')
const origin = 'rillo://app'
let win: BrowserWindow | null = null
let iconDark: boolean | undefined
let storage: Storage
let tablet: TabletNotes
let sync: LibrarySync
let syncReady: Promise<void>
let reading = ''
let codex: Codex
const recognition = new Recognition(join(assets, 'native', isMac ? 'recognize' : 'recognize.cjs'))
let updates: Updates
let codexUpdates: CodexUpdates
const updateSnapshot = () => ({ ...updates.state, codex: codexUpdates.state })
const publishUpdates = () => send('update-status', updateSnapshot())
function availableCodex() {
  if (codexUpdates.installing) throw new Error('Codex CLI is updating. Try again when it finishes.')
  return codex
}
let showUpdates = false
let ready = false
const startupFiles = (argv: string[], cwd: string) =>
  isMac ? [] : launchDocuments(argv.slice(app.isPackaged ? 1 : 2), cwd)
const pending: string[] = startupFiles(process.argv, process.cwd())
let incomingSent = false
let importController: AbortController | undefined
let importQueue = Promise.resolve()

protocol.registerSchemesAsPrivileged([
  { scheme: visualScheme, privileges: { standard: true } },
  {
    scheme: 'rillo',
    privileges: {
      standard: true,
      secure: true,
      supportFetchAPI: true,
      stream: true,
      corsEnabled: true,
      codeCache: true,
    },
  },
])

const contentTypes: Record<string, string> = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.wasm': 'application/wasm',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.woff2': 'font/woff2',
  '.woff': 'font/woff',
  '.ttf': 'font/ttf',
  '.jpg': 'image/jpeg',
  '.json': 'application/json',
}
const csp =
  "default-src 'none'; script-src 'self' 'wasm-unsafe-eval'; worker-src 'self' blob:; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; font-src 'self' data:; connect-src 'self' blob: data:; frame-src rillo-visual://frame; object-src 'none'; base-uri 'none'; form-action 'none'"
async function localResource(request: Request) {
  try {
    const url = new URL(request.url)
    if (url.host !== 'app' || !['GET', 'HEAD'].includes(request.method))
      return new Response(null, { status: 403 })
    const path = decodeURIComponent(url.pathname)
    const media = path.match(/^\/media\/([a-f0-9]{64})\/([A-Za-z0-9_-]{1,120})\/([a-f0-9]{64})$/)
    if (media) {
      const { mime, data } = storage.chatImage(media[1], media[2], media[3])
      return new Response(request.method === 'HEAD' ? null : data, {
        headers: {
          'Content-Type': mime,
          'Content-Length': String(data.byteLength),
          'Cache-Control': 'no-store',
          'X-Content-Type-Options': 'nosniff',
          'Content-Security-Policy': "default-src 'none'; sandbox",
        },
      })
    }
    const book = path.match(/^\/books\/([a-f0-9]{64})\/(cover|content)$/)
    if (book) {
      const cover = book[2] === 'cover'
      const file = storage.file(book[1], cover ? 'cover' : 'content')
      const { size } = await stat(file)
      const range = request.headers.get('range')?.match(/^bytes=(\d+)-(\d*)$/)
      const start = range ? Number(range[1]) : 0
      const end = range?.[2] ? Math.min(Number(range[2]), size - 1) : size - 1
      if (start > end || start >= size)
        return new Response(null, { status: 416, headers: { 'Content-Range': 'bytes */' + size } })
      const out = new Headers({
        'Content-Type': cover ? 'image/jpeg' : 'application/octet-stream',
        'Cache-Control': cover ? 'private, max-age=86400' : 'no-store',
        'Accept-Ranges': 'bytes',
        'Content-Length': String(end - start + 1),
        'X-Content-Type-Options': 'nosniff',
        'Content-Security-Policy': "default-src 'none'; sandbox",
      })
      if (range) out.set('Content-Range', 'bytes ' + start + '-' + end + '/' + size)
      const body =
        request.method === 'HEAD'
          ? null
          : (Readable.toWeb(createReadStream(file, { start, end })) as ReadableStream<
              Uint8Array<ArrayBuffer>
            >)
      return new Response(body, { status: range ? 206 : 200, headers: out })
    }
    const filename = resolve(renderer, '.' + (path === '/' ? '/index.html' : path))
    if (!filename.startsWith(renderer + sep)) return new Response(null, { status: 403 })
    const data = await readFile(filename)
    return new Response(request.method === 'HEAD' ? null : data, {
      headers: {
        'Content-Type': contentTypes[extname(filename)] ?? 'application/octet-stream',
        'Content-Security-Policy': csp,
        'X-Content-Type-Options': 'nosniff',
        'Content-Length': String(data.byteLength),
      },
    })
  } catch {
    return new Response(null, { status: 404 })
  }
}

function send(name: string, payload: unknown) {
  if (win && !win.isDestroyed()) win.webContents.send('rillo:' + name, payload)
}
function command(id: MenuCommand) {
  send('menu', id)
}
function installMenus() {
  const item = (label: string, id: MenuCommand, accelerator?: string): MenuItem => ({
    label,
    accelerator,
    click: () => command(id),
  })
  const line: MenuItem = { type: 'separator' }
  const macOnly = (...items: MenuItem[]) => (isMac ? items : [])
  Menu.setApplicationMenu(
    Menu.buildFromTemplate([
      {
        label: 'Rillo',
        submenu: [
          { role: 'about' },
          {
            label: 'Check for Updates…',
            click: () => {
              if (!win || !ready) {
                showUpdates = true
                if (!win) createWindow()
              } else command('updates')
            },
          },
          line,
          item('Settings…', 'settings', 'CommandOrControl+,'),
          line,
          ...macOnly({ role: 'hide' }, { role: 'hideOthers' }, { role: 'unhide' }, line),
          { role: 'quit' },
        ],
      },
      {
        label: 'File',
        submenu: [
          item('Add Books…', 'import', 'CommandOrControl+O'),
          ...(!isMac ? [item('Add Folder of Books…', 'importDirectory', 'Control+Shift+O')] : []),
          item('New Folder…', 'folder', 'CommandOrControl+Shift+N'),
          line,
          item('Back to Library', 'library', 'CommandOrControl+L'),
          line,
          { role: 'close' },
        ],
      },
      {
        label: 'Edit',
        submenu: [
          { role: 'undo' },
          { role: 'redo' },
          line,
          { role: 'cut' },
          { role: 'copy' },
          { role: 'paste' },
          { role: 'selectAll' },
          line,
          item('Find…', 'find', 'CommandOrControl+F'),
        ],
      },
      {
        label: 'View',
        submenu: [
          item('Table of Contents', 'contents', 'CommandOrControl+Shift+T'),
          item('Notes & Highlights', 'notes', 'CommandOrControl+Shift+H'),
          item('Ask Codex', 'chat', 'CommandOrControl+J'),
          item('Reading Settings', 'readerSettings', 'CommandOrControl+Shift+A'),
          line,
          item('Increase App Scale', 'increaseScale', 'CommandOrControl+='),
          item('Decrease App Scale', 'decreaseScale', 'CommandOrControl+-'),
          item('Reset App Scale', 'resetScale', 'CommandOrControl+0'),
          line,
          item('Increase Content Size', 'bigger'),
          item('Decrease Content Size', 'smaller'),
          item('Reset Content Size', 'resetZoom'),
          line,
          { role: 'togglefullscreen' },
          ...(!app.isPackaged
            ? [{ role: 'toggleDevTools' } as MenuItem, { role: 'reload' } as MenuItem]
            : []),
        ],
      },
      {
        label: 'Book',
        submenu: [
          item('Bookmark Page', 'bookmark', 'CommandOrControl+D'),
          item('Add Note…', 'newNote', 'CommandOrControl+N'),
          item('Select Area', 'capture', 'CommandOrControl+Shift+X'),
          line,
          item('Previous Page', 'previous'),
          item('Next Page', 'next'),
        ],
      },
      ...macOnly({ role: 'windowMenu' }),
      { role: 'help', submenu: [item('Rillo Guide & Shortcuts', 'help', 'CommandOrControl+/')] },
    ]),
  )
}

function positionWindowButtons(inReader = !!reading) {
  if (!isMac || !win) return
  // The native controls stay 14 points tall as the two header heights scale.
  const scale = storage.library.settings.appScale / 100
  win.setWindowButtonPosition({
    x: Math.min(21, Math.round(56 * scale) - 35),
    y: Math.round((inReader ? 22 : 28) * scale) - 7,
  })
}
function readBounds() {
  const defaults = { width: 1280, height: 875 }
  try {
    const rect = JSON.parse(readFileSync(storeBounds, 'utf8'))
    if (typeof rect.width === 'number' && typeof rect.height === 'number')
      return { width: clamp(rect.width, 760, 7680), height: clamp(rect.height, 540, 4320) }
  } catch {
    /* First launch. */
  }
  return defaults
}
function createWindow() {
  if (win) {
    if (!hiddenTest) win.show()
    return
  }
  ready = false
  iconDark = undefined
  const w = new BrowserWindow({
    ...readBounds(),
    minWidth: 760,
    minHeight: 540,
    show: false,
    backgroundColor: '#faf9f7',
    title: 'Rillo',
    focusable: !hiddenTest,
    skipTaskbar: hiddenTest,
    paintWhenInitiallyHidden: true,
    titleBarStyle: isMac ? 'hiddenInset' : 'default',
    trafficLightPosition: isMac ? { x: 21, y: 21 } : undefined,
    autoHideMenuBar: !isMac,
    icon: !isMac || !app.isPackaged ? join(assets, 'Rillo.png') : undefined,
    fullscreenable: true,
    webPreferences: {
      zoomFactor: storage.library.settings.appScale / 100,
      preload: join(__dirname, '../preload/index.cjs'),
      sandbox: true,
      contextIsolation: true,
      nodeIntegration: false,
      backgroundThrottling: !hiddenTest,
      offscreen: hiddenTest,
      webSecurity: true,
      webviewTag: false,
      allowRunningInsecureContent: false,
      spellcheck: false,
      disableBlinkFeatures: 'Auxclick',
    },
  })
  win = w
  if (isMac) sync.resume()
  w.webContents.setWindowOpenHandler(() => ({ action: 'deny' }))
  // A reloaded renderer cannot inherit the last document’s access.
  w.webContents.on('did-start-navigation', ({ isMainFrame, isSameDocument }) => {
    if (isMainFrame && !isSameDocument) {
      tablet?.end()
      codex.close()
    }
  })
  w.webContents.on('will-frame-navigate', (e) => {
    if (e.isMainFrame || e.initiator !== w.webContents.mainFrame || !isVisualURL(e.url))
      e.preventDefault()
  })
  w.webContents.on('will-attach-webview', (e) => e.preventDefault())
  w.webContents.on('render-process-gone', (_e, info) => {
    tablet?.end()
    if (info.reason !== 'clean-exit') {
      detachImports()
      codex.close()
      w.reload()
    }
  })
  if (!hiddenTest)
    w.once('ready-to-show', () => {
      if (!w.isDestroyed()) w.show()
    })
  w.on('close', (event) => {
    // Let the authorized installer finish before retiring its staged file.
    if (updates?.installingLinux) {
      event.preventDefault()
      return
    }
    try {
      const { width, height } = w.getNormalBounds()
      writeFileSync(storeBounds, JSON.stringify({ width, height }))
    } catch {
      /* Window size is optional. */
    }
  })
  w.on('closed', () => {
    win = null
    tablet?.end()
    if (reading) sync.changed(true)
    reading = ''
    detachImports()
    codex.close()
    recognition.close()
  })
  w.on('focus', () => sync.wake())
  void w.loadURL(origin + '/index.html')
}

function focused() {
  if (!win || win.isDestroyed()) throw new Error('The reading window is closed.')
  return win
}
function checkSource(e: Electron.IpcMainInvokeEvent | Electron.IpcMainEvent) {
  if (
    e.sender !== win?.webContents ||
    e.senderFrame !== win.webContents.mainFrame ||
    !e.senderFrame.url.startsWith(origin + '/')
  )
    throw new Error('Invalid window.')
}
// Finder, the open dialog and external drops all share the renderer's queue.
// Retain paths here until that queue is ready, so stopping one job never
// discards files from the next one.
function ingest() {
  if (!ready || !pending.length || incomingSent || updates?.installingLinux) return
  incomingSent = true
  send('incoming', undefined)
}
function serializeImport<T>(task: () => Promise<T>) {
  const result = importQueue.then(task)
  importQueue = result.then(
    () => {},
    () => {},
  )
  return result
}
function importPaths(paths: string[]) {
  if (updates?.installingLinux) throw new Error('Wait for Rillo to restart before adding books.')
  const controller = new AbortController()
  importController = controller
  let last = 0
  return serializeImport(() =>
    storage.import(paths, controller.signal, (count) => {
      if (Date.now() - last >= 120 && !controller.signal.aborted) {
        last = Date.now()
        send('import-progress', count)
      }
    }),
  ).finally(() => {
    if (importController === controller) importController = undefined
  })
}
function cancelImport() {
  importController?.abort()
  // Finish any catalog write already in progress before clearing staging.
  return serializeImport(() => storage.abandonPending())
}
function detachImports() {
  ready = false
  incomingSent = false
  void cancelImport().catch(() => {
    /* The next launch also clears staging. */
  })
}
type AsyncApi = {
  [
    K in keyof Rillo as Rillo[K] extends (...args: never[]) => Promise<unknown> ? K : never
  ]: Rillo[K]
}
function writingGrant(bookId: string, chatId: string) {
  return codex.enableWriting(
    new WritingSession(storage, bookId, chatId, join(home, 'Imports', randomUUID())),
  )
}
function grantTarget(bookId: string, chatId: string) {
  if (typeof chatId !== 'string' || !/^[a-zA-Z0-9_-]{1,120}$/.test(chatId))
    throw new Error('Invalid conversation.')
  if (codex.busy) throw new Error('Wait for the current reply or stop it first.')
  return storage.book(bookId)
}
function librarySync() {
  const koofr = join(hiddenTest ? dirname(home) : app.getPath('home'), 'Koofr')
  const suggested = () => !!lstatSync(koofr, { throwIfNoEntry: false })?.isDirectory()
  return new LibrarySync({
    store: storage.sync,
    profiles: isMac
      ? macProfile(home, join(assets, 'native/sync-profile'))
      : new ProtectedProfile(
          join(home, 'Library Sync'),
          hiddenTest ? undefined : systemProtection(() => safeStorage),
        ),
    suggested,
    choose: async (useKoofr) => {
      if (useKoofr && !suggested()) throw new Error('Choose your Koofr folder again.')
      const selected = useKoofr
        ? koofr
        : (
            await dialog.showOpenDialog(focused(), {
              title: 'Choose a private synced folder',
              buttonLabel: 'Use Folder',
              properties: ['openDirectory', 'createDirectory'],
            })
          ).filePaths[0]
      if (!selected) return
      let folder = await realpath(selected)
      if (basename(folder) === 'Rillo' && existsSync(join(folder, marker))) folder = dirname(folder)
      const profile = await realpath(home)
      if (folder === profile || folder.startsWith(profile + sep))
        throw new Error('Choose a cloud folder outside Rillo’s local data.')
      return folder
    },
    canApply: (changed) => !importController && !codex.busy && !changed.has(reading),
    changed: (status) => send('sync-status', status),
    applied: () => send('sync-applied', undefined),
  })
}

const syncWrites = new Set([
  'update',
  'finishImports',
  'commitBookEdit',
  'undoBookEdit',
  'resetSamples',
  'editDetails',
  'putMark',
  'removeMark',
  'allowTablet',
  'changeTablet',
  'saveTablet',
  'saveChat',
  'saveMessage',
  'deleteChat',
  'saveChatDraft',
])

function installHandlers() {
  const actions: Omit<AsyncApi, 'drop'> & { drop: (paths: string[]) => ReturnType<Rillo['drop']> } =
    {
      updateStatus: async () => updateSnapshot(),
      syncStatus: async (setup) => {
        await syncReady
        return setup ? sync.setup() : sync.status()
      },
      syncAction: async (action) => {
        await syncReady
        return sync.action(action)
      },
      syncRecoveryKey: async () => sync.recoveryKey(),
      syncLink: async (page) => {
        if (!hiddenTest)
          await shell.openExternal(
            page === 'password'
              ? 'https://app.koofr.net/app/admin/preferences/password'
              : 'https://koofr.eu/',
          )
      },
      updateCodex: (action) => codexUpdates.run(action),
      updateApp: (action) => updates.run(action),
      library: async () => storage.library,
      update: async (a) => {
        const scale = storage.library.settings.appScale
        storage.update(a)
        if (win && storage.library.settings.appScale !== scale) {
          win.webContents.setZoomFactor(storage.library.settings.appScale / 100)
          positionWindowButtons()
        }
        if (a.type === 'settings' || a.type === 'remove') tablet.libraryChanged()
      },
      choose: async (directory = false) => {
        const owner = focused()
        const result = await dialog.showOpenDialog(owner, {
          title: directory ? 'Add folder of books' : 'Add books',
          buttonLabel: 'Add to Library',
          properties: isMac
            ? ['openFile', 'openDirectory', 'multiSelections']
            : [directory ? 'openDirectory' : 'openFile', 'multiSelections'],
          filters: directory
            ? undefined
            : [
                {
                  name: 'Books and documents',
                  extensions: supportedExtensions.filter((e) => !e.includes('.')),
                },
              ],
        })
        return result.canceled || owner.isDestroyed() ? [] : importPaths(result.filePaths)
      },
      drop: importPaths,
      takeIncoming: () => {
        incomingSent = false
        if (updates.installingLinux) return Promise.resolve([])
        return importPaths(pending.splice(0))
      },
      cancelImport,
      finishImports: (items, folder) => serializeImport(() => storage.finishImports(items, folder)),
      commitBookEdit: async (callId) => codex.commitBookEdit(callId),
      undoBookEdit: async (bookId, editId) => {
        if (codex.busy) throw new Error('Wait for the current reply or stop it first.')
        return storage.undoBookEdit(bookId, editId)
      },
      abandon: (id) => serializeImport(() => storage.abandon(id)),
      resetSamples: async (restore) => storage.samplesVisible(restore),
      chooseCover: async () => {
        const choice = await dialog.showOpenDialog(focused(), {
          title: 'Choose a cover',
          properties: ['openFile'],
          filters: [
            {
              name: 'Images',
              extensions: ['png', 'jpg', 'jpeg', 'webp', ...(isMac ? ['tiff', 'heic'] : [])],
            },
          ],
        })
        if (choice.canceled) return null
        const img = nativeImage.createFromPath(choice.filePaths[0])
        if (img.isEmpty()) throw new Error('This image couldn’t be read.')
        const size = img.getSize()
        const cover = img.resize({
          width: Math.max(
            1,
            Math.round(size.width * Math.min(1, 1080 / Math.max(size.width, size.height))),
          ),
          quality: 'best',
        })
        return 'data:image/jpeg;base64,' + cover.toJPEG(90).toString('base64')
      },
      editDetails: (id, meta) => storage.editDetails(id, meta),
      exportOriginal: async (id) => {
        const book = storage.book(id)
        const target = await dialog.showSaveDialog(focused(), {
          title: 'Save a Copy',
          defaultPath: basename(book.name),
        })
        if (!target.canceled && target.filePath)
          await copyFile(storage.file(id, 'original'), target.filePath)
      },
      exportNotes: async (id, markdown, kind) => {
        const label = kind === 'chat' ? 'Conversation' : 'Notes'
        const filename =
          storage
            .book(id)
            .title.replace(/[\\/:*?"<>|]/g, '-')
            .slice(0, 92) +
          ' — ' +
          label +
          '.md'
        const target = await dialog.showSaveDialog(focused(), {
          title: 'Export ' + label,
          defaultPath: filename,
          filters: [{ name: 'Markdown', extensions: ['md'] }],
        })
        if (target.canceled || !target.filePath) return false
        await writeFile(
          target.filePath,
          kind === 'chat' ? storage.inlineChatMedia(id, markdown) : markdown,
          'utf8',
        )
        return true
      },
      getMarks: async (id) => storage.marks(id),
      getCanvas: async (book, mark, key) => storage.canvas(book, mark, key),
      putMark: async (mark, expected) => {
        tablet?.checkWriter(mark.id)
        storage.putMark(mark, expected)
      },
      removeMark: async (id) => {
        tablet?.checkWriter(id)
        storage.removeMark(id)
      },
      startTablet: (address) => tablet.start(address),
      allowTablet: async (...args) => tablet.approve(...args),
      changeTablet: (...args) => tablet.change(...args),
      pauseTablet: async (...args) => tablet.pause(...args),
      tabletPicker: async (...args) => tablet.picker(...args),
      saveTablet: async (...args) => tablet.save(...args),
      endTablet: async (...args) => tablet.end(...args),
      chats: async (id) => storage.chats(id),
      history: async (id) => storage.history(id),
      visualURL: async (html, layout) => visualURL(html, layout),
      saveChat: async (chat) => storage.saveChat(chat),
      saveMessage: async (message, conversation) => storage.saveMessage(message, conversation),
      deleteChat: async (id) => storage.deleteChat(id),
      saveChatDraft: async (bookId, chatId, draft) => storage.saveDraft(bookId, chatId, draft),
      forgetChatAccess: async (bookId, chatId) => storage.saveAccess(bookId, chatId),
      chatDocument: async (bookId, chatId, hash) => storage.chatDocument(bookId, chatId, hash),
      openChatState: async (bookId, chatId) => {
        const book = grantTarget(bookId, chatId)
        if (book.chatId !== chatId) throw new Error('This chat is no longer selected.')
        const { access, draft } = storage.chatState(bookId, chatId)
        storage.discardEmptyChats(bookId, chatId)
        if (access?.kind === 'full') return { draft, grant: writingGrant(bookId, chatId) }
        if (access?.kind === 'folder') {
          const owner = focused()
          try {
            const folder = await FolderGrant.restore(access, bookId, chatId)
            if (owner.isDestroyed() || win !== owner || storage.book(bookId).chatId !== chatId)
              return { draft }
            return { draft, grant: { ...codex.connectFolder(folder), remembered: true } }
          } catch {
            return {
              draft,
              warning:
                'Your reference folder is unavailable or has changed. Reconnect it to use it here.',
            }
          }
        }
        return { draft }
      },
      chooseReferenceFolder: async (bookId, chatId, remember) => {
        grantTarget(bookId, chatId)
        const owner = focused()
        const choice = await dialog.showOpenDialog(owner, {
          title: 'Choose a read-only folder for this chat',
          buttonLabel: 'Connect Folder',
          properties: ['openDirectory', 'noResolveAliases'],
        })
        if (choice.canceled || !choice.filePaths[0] || owner.isDestroyed()) return null
        const folder = await FolderGrant.create(choice.filePaths[0], bookId, chatId)
        if (owner.isDestroyed() || win !== owner) return null
        if (grantTarget(bookId, chatId).chatId !== chatId) return null
        const grant = codex.connectFolder(folder)
        storage.saveAccess(bookId, chatId, remember === true ? folder.savedChoice() : undefined)
        return { ...grant, remembered: remember === true }
      },
      disconnectReferenceFolder: async (id) => codex.disconnectFolder(id),
      enableFullAccess: async (bookId, chatId) => {
        if (grantTarget(bookId, chatId).chatId !== chatId) return null
        const grant = writingGrant(bookId, chatId)
        storage.saveAccess(bookId, chatId, { kind: 'full' })
        return grant
      },
      disableFullAccess: async (id) => codex.disableWriting(id),
      models: () => availableCodex().models(true),
      ask: (req) =>
        availableCodex().ask(
          { ...req, clips: storage.resolveClips(req.bookId, req.clips) },
          storage.book(req.bookId),
        ),
      stop: async (id) => codex.stop(id),
      capture: async (rect) => {
        const [width, height] = focused().getContentSize()
        // The selection uses CSS pixels. Electron captures window coordinates.
        const factor = focused().webContents.getZoomFactor()
        const x = clamp(Math.round(rect.x * factor), 0, width - 1),
          y = clamp(Math.round(rect.y * factor), 0, height - 1)
        const image = await focused().webContents.capturePage({
          x,
          y,
          width: clamp(Math.round(rect.width * factor), 1, width - x),
          height: clamp(Math.round(rect.height * factor), 1, height - y),
        })
        const jpeg = image.getSize().width > 1800 ? image.resize({ width: 1800 }) : image
        return 'data:image/jpeg;base64,' + jpeg.toJPEG(92).toString('base64')
      },
      recognized: async (id) => storage.recognized(id),
      recognize: async (id, page, image, rotation = 0) => {
        const editId = storage.book(id).editId
        if (!Number.isSafeInteger(page) || page < 1) throw new Error('Invalid page number.')
        const orient = (lines: OCRLine[]) =>
          rotation ? lines.map((line) => ({ ...line, rotation })) : lines
        const result = orient(
          await recognition.recognize(image, (lines) =>
            send('ocr-preview', { id, page, lines: orient(lines) }),
          ),
        )
        if (storage.book(id).editId === editId) storage.saveRecognition(id, page, result)
        return result
      },
      defineSelection: async () => {
        if (isMac) focused().webContents.showDefinitionForSelection()
      },
      openLink: async (raw) => {
        const url = new URL(raw)
        if (!['https:', 'http:'].includes(url.protocol))
          throw new Error('Only web links can be opened.')
        const { response } = await dialog.showMessageBox(focused(), {
          type: 'question',
          message: 'Open a link in your browser?',
          detail: url.href.slice(0, 600),
          buttons: ['Open Link', 'Cancel'],
          defaultId: 0,
          cancelId: 1,
        })
        if (response === 0) await shell.openExternal(url.href)
      },
    }
  for (const [name, fn] of Object.entries(actions)) {
    const method = fn as (...args: unknown[]) => Promise<unknown>
    ipcMain.handle('rillo:' + name, (e, ...args) => {
      checkSource(e)
      const result = method(...args)
      if (!syncWrites.has(name)) return result
      return result.then((value) => {
        sync.changed()
        return value
      })
    })
  }
  ipcMain.on('rillo:sync-reading', (e, book) => {
    checkSource(e)
    if (typeof book !== 'string') return
    const previous = reading
    reading = book
    if (previous && previous !== book) sync.changed(true)
  })
  ipcMain.on('rillo:tool-result', (e, id, result) => {
    checkSource(e)
    codex.answer(id, result)
  })
  ipcMain.on('rillo:appearance', (e, dark, reading) => {
    checkSource(e)
    if (win && typeof dark === 'boolean' && iconDark !== dark) {
      const icon = join(assets, dark ? 'Rillo-dark.png' : 'Rillo.png')
      if (!isMac) win.setIcon(icon)
      else if (!hiddenTest) app.dock?.setIcon(icon)
      iconDark = dark
    }
    win?.setBackgroundColor(dark ? '#1e1e1c' : '#faf9f7')
    positionWindowButtons(reading)
  })
  ipcMain.on('rillo:ready', (e) => {
    checkSource(e)
    ready = true
    // The new renderer has opened the library. Only now can the native
    // updater retire the previous bundle, even if Launch Services returned early.
    const launch = process.env.RILLO_UPDATE_ID
    if (isMac && launch && /^[0-9A-F-]{36}$/.test(launch)) {
      delete process.env.RILLO_UPDATE_ID
      systemPreferences.postNotification(
        'app.rillo.reader.ready.' + launch,
        { pid: process.pid, version: app.getVersion() },
        true,
      )
    }
    if (showUpdates) {
      showUpdates = false
      command('updates')
    }
    ingest()
  })
}

const libraryError = 'Rillo couldn’t open your library.'

function showLibraryError() {
  if (hiddenTest) return
  const detail = 'Check that you can read and write this folder, then reopen Rillo.\n\n' + home
  if (app.isReady())
    dialog.showMessageBoxSync({ type: 'error', message: libraryError, detail, buttons: ['Quit'] })
  else dialog.showErrorBox(libraryError, detail)
}

function libraryUnavailable(error: unknown) {
  console.error(libraryError, home, errorMessage(error))
  if (process.platform === 'linux' && !app.isReady()) {
    // Linux needs a running event loop for native dialogs. Chromium can write
    // through shutdown, so remove the private profile only after it exits.
    try {
      using config = mkdtempDisposableSync(join(app.getPath('temp'), 'rillo-error-'))
      execFileSync(process.execPath, app.isPackaged ? [] : [app.getAppPath()], {
        env: {
          ...process.env,
          XDG_CONFIG_HOME: config.path,
          RILLO_USER_DATA: home,
          RILLO_LIBRARY_WARNING: '1',
        },
        stdio: 'inherit',
      })
    } catch (warningError) {
      console.error('Library warning failed', errorMessage(warningError))
    }
  } else showLibraryError()
  app.exit(1)
}

function claimLibrary() {
  if (process.platform === 'linux' && process.env.RILLO_LIBRARY_WARNING === '1') {
    void app.whenReady().then(() => {
      showLibraryError()
      app.exit(0)
    })
    return false
  }
  try {
    mkdirSync(home, { recursive: true, mode: 0o700 })
    // An unwritable profile also prevents the instance lock. Distinguish it
    // from a second launch that should quietly hand off to the running reader.
    accessSync(home, constants.R_OK | constants.W_OK | constants.X_OK)
    app.setPath('userData', home)
  } catch (error) {
    libraryUnavailable(error)
    return false
  }
  if (app.requestSingleInstanceLock()) return true
  app.quit()
  return false
}

app.on('open-file', (event, path) => {
  event.preventDefault()
  pending.push(path)
  if (storage && app.isReady()) {
    createWindow()
    ingest()
  }
})
if (claimLibrary()) {
  app.on('second-instance', (_event, argv, cwd) => {
    pending.push(...startupFiles(argv, cwd))
    if (!hiddenTest) {
      createWindow()
      if (win?.isMinimized()) win.restore()
      win?.focus()
    }
    ingest()
  })
  app.whenReady().then(() => {
    try {
      storage = new Storage(home, join(assets, 'shelf'))
    } catch (error) {
      return libraryUnavailable(error)
    }
    // Tests stay on loopback unless one specific LAN device is selected.
    const peer = hiddenTest ? process.env.RILLO_TEST_TABLET_PEER || '127.0.0.1' : undefined
    tablet = new TabletNotes(
      storage,
      join(__dirname, 'tablet'),
      (event) => send('tablet', event),
      peer,
    )
    if (hiddenTest && process.env.RILLO_TEST_STARTERS === '1') storage.samplesVisible(true)
    codex = new Codex(
      join(home, 'Reading Room'),
      (event) => send('chat', event),
      (request) => send('tool', request),
      previewVisual,
    )
    protocol.handle('rillo', localResource)
    protocol.handle(visualScheme, visualResource)
    session.defaultSession.setPermissionRequestHandler((_, permission, cb, details) =>
      cb(details.isMainFrame && permission === 'clipboard-sanitized-write'),
    )
    session.defaultSession.setPermissionCheckHandler(
      (_, permission, _origin, details) =>
        details.isMainFrame && permission === 'clipboard-sanitized-write',
    )
    session.defaultSession.webRequest.onBeforeRequest((details, cb) => {
      if (details.resourceType === 'subFrame') {
        cb({ cancel: !isVisualURL(details.url) })
        return
      }
      cb({ cancel: !/^(rillo:|data:|blob:|devtools:|chrome-extension:)/.test(details.url) })
    })
    const portable =
      process.platform === 'win32'
        ? existsSync(join(dirname(process.execPath), 'INSTALL.txt'))
        : process.execPath !== '/opt/rillo/Rillo'
    updates = new Updates({
      kind: updateKind(process.platform, portable),
      current: app.getVersion(),
      arch: process.arch,
      macTarget: app.isPackaged && !hiddenTest ? installedMac(process.execPath) : undefined,
      linuxTarget:
        process.platform === 'linux' && app.isPackaged && !hiddenTest
          ? process.execPath
          : undefined,
      downloads: () =>
        process.platform === 'linux' ? join(home, 'Updates') : app.getPath('downloads'),
      status: (state) => {
        publishUpdates()
        // Resume opening documents if authorization was canceled or failed.
        if (state.phase === 'ready' || state.phase === 'error') ingest()
      },
      busy: () => !!importController || codex.busy || codexUpdates.installing,
      open: async (file) => {
        if (hiddenTest) return 'Blocked in tests'
        return shell.openPath(file)
      },
      reveal: (file) => {
        if (!hiddenTest) shell.showItemInFolder(file)
      },
      quit: async () => {
        if (hiddenTest) return
        if (process.platform === 'linux') await relaunchLinux(process.execPath, pending)
        app.quit()
      },
    })
    codexUpdates = new CodexUpdates({
      status: publishUpdates,
      busy: () => codex.busy || updates.state.phase === 'installing',
      reset: () => codex.resetForUpdate(),
    })
    sync = librarySync()
    syncReady = sync.start()
    powerMonitor.on('resume', () => sync.wake())
    installHandlers()
    installMenus()
    createWindow()
    if (!hiddenTest) app.on('activate', createWindow)
  })
  app.on('window-all-closed', () => {
    // macOS keeps Rillo alive after closing the reader. Cmd-Q skips this
    // event and goes straight to the bounded final sync in will-quit.
    if (isMac) sync?.suspend()
    else app.quit()
  })
  let finishing = false
  app.on('will-quit', (event) => {
    tablet?.end()
    if (!finishing && updates?.state.phase !== 'installing') {
      const finalSync = sync?.finish()
      if (finalSync) {
        event.preventDefault()
        finishing = true
        void finalSync.then(
          () => app.quit(),
          () => app.quit(),
        )
        return
      }
    }
    sync?.close()
    updates?.close()
    codexUpdates?.close()
    codex?.close()
    recognition.close()
    storage?.close()
  })
}
