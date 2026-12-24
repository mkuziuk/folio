// Run a real packaged reader with a disposable library. No requests to Codex.
import assert from 'node:assert/strict'
import { setTimeout as pause } from 'node:timers/promises'
import { createHash } from 'node:crypto'
import { mkdirSync, readFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { _electron as electron } from '@playwright/test'
import { disposableMac } from '../disposable-mac.ts'

const pdf = resolve('output/pdf/Harbor-Almanac.pdf')
const digest = createHash('sha256').update(readFileSync(pdf)).digest('hex')
export const button = (page, name) => page.getByRole('button', { name, exact: true })
export const status = (page) => page.evaluate(() => window.rillo.updateStatus())

export async function launch(executablePath, home, native = false) {
  // Native installer dialogs may only run on disposable CI desktops.
  if (native) {
    if (process.platform === 'darwin') assert(disposableMac())
    else {
      assert.equal(process.env.RUNNER_ENVIRONMENT, 'github-hosted')
      assert.equal(process.env.GITHUB_ACTIONS, 'true')
    }
  }
  // Only the native Mac runner uses the default profile and OS temp
  // directory, just as Launch Services will on the automatic restart.
  const productionMac = native && process.platform === 'darwin'
  const downloads = join(home, 'Downloads')
  mkdirSync(downloads, { recursive: true })
  const env =
    process.platform === 'darwin'
      ? {
          PATH: '/usr/bin:/bin:/usr/sbin:/sbin',
          HOME: home,
          CFFIXED_USER_HOME: home,
          TMPDIR: productionMac ? process.env.TMPDIR : join(home, 'tmp') + '/',
        }
      : { ...process.env }
  delete env.ELECTRON_RUN_AS_NODE
  const app = await electron.launch({
    executablePath,
    args: [],
    chromiumSandbox: true,
    timeout: 60000,
    env: {
      ...env,
      RILLO_TEST_HIDDEN: native ? '' : '1',
      RILLO_USER_DATA: productionMac
        ? ''
        : join(home, process.platform === 'darwin' ? 'data' : 'Rillo Reader'),
      RILLO_CODEX: join(home, 'offline'),
    },
  })
  try {
    const page = await app.firstWindow({ timeout: 45000 })
    await page.waitForSelector('.shelf-inner', { timeout: 45000 })
    // This scenario starts the check from Settings after preparing a test library.
    await page.evaluate(() =>
      localStorage.setItem(
        location.protocol.slice(0, -1) + '.last-update-check',
        String(Date.now()),
      ),
    )
    await app.evaluate(
      ({ app, BrowserWindow, dialog }, { downloads, pdf }) => {
        const w = BrowserWindow.getAllWindows()[0]
        if (
          process.env.RILLO_TEST_HIDDEN &&
          (w.isFocused() || w.isVisible() || !w.webContents.isOffscreen())
        )
          throw new Error('Expected an offscreen reader')
        if (
          !app.isPackaged ||
          process.env.ELECTRON_DISABLE_SANDBOX ||
          app.commandLine.hasSwitch('no-sandbox')
        ) {
          throw new Error('Expected a packaged, sandboxed reader')
        }
        app.setPath('downloads', downloads)
        dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [pdf] })
      },
      { downloads, pdf },
    )
    if (process.platform === 'linux') {
      const pid = await app.evaluate(({ BrowserWindow }) =>
        BrowserWindow.getAllWindows()[0].webContents.getOSProcessId(),
      )
      const proc = readFileSync('/proc/' + pid + '/status', 'utf8')
      assert.match(proc, /^Seccomp:\s+2$/m)
      assert.match(proc, /^NoNewPrivs:\s+1$/m)
    }
    const state = await status(page)
    console.log('Launched', executablePath, 'PID', app.process().pid, state)
    return { app, page, state }
  } catch (error) {
    await app.close().catch(() => {})
    throw error
  }
}

export async function seed(page) {
  // Use the same image on every runner, regardless of when the virtual
  // display starts painting. This test compares the stored bytes after restart.
  const image = readFileSync('docs/select-area.png')
  await page.evaluate(
    async (image) => {
      const f = window.rillo
      const [file] = await f.choose()
      const [{ book, error }] = await f.finishImports(
        [{ id: file.info.id, metadata: { title: 'Update log', author: 'Test' } }],
        null,
      )
      if (!book) throw new Error(error)
      const bookId = book.id
      const position = { page: 2, pages: 5, fraction: 0.2, chapter: 'Harbor' }
      await f.update({ type: 'edit', ids: [bookId], changes: { favorite: true, position } })
      // Check the preview and separately stored, editable strokes after restart.
      const preview = document.createElement('canvas')
      preview.width = 120
      preview.height = 64
      const ctx = preview.getContext('2d')
      ctx.strokeStyle = '#2063cf'
      ctx.lineWidth = 3
      ctx.moveTo(10, 52)
      ctx.lineTo(110, 12)
      ctx.stroke()
      const canvas = {
        key: 'drawing-1',
        label: 'Drawing',
        description: 'Rising tide',
        preview: preview.toDataURL(),
        items: [{ type: 'pen', color: 'blue', size: 3, points: [10, 52, 110, 12] }],
      }
      await f.putMark({
        id: 'm',
        bookId,
        type: 'note',
        color: 'mint',
        quote: 'tide',
        note: 'Area $x^2$\n\n$$y=2x$$',
        canvas,
        page: 2,
        chapter: 'Harbor',
        created: 1,
      })
      await f.saveMessage(
        {
          id: 'q',
          role: 'user',
          text: 'Which tide?',
          bookId,
          time: 2,
          chatId: 'c',
          clips: [{ kind: 'area', text: '', label: 'Capture', page: 2, image }],
        },
        { id: 'c', title: 'Tides', bookId, updated: 2 },
      )
      await f.saveMessage({
        id: 'a',
        bookId,
        chatId: 'c',
        role: 'assistant',
        text: 'A test answer.',
        time: 3,
      })
      await f.update({ type: 'edit', ids: [bookId], changes: { chatId: 'c', chatOpen: true } })
      await f.saveChatDraft(bookId, 'c', {
        text: 'Compare currents',
        sharePage: false,
        options: { model: 'test', speed: 'fast', effort: 'high' },
      })
      const grant = await f.enableFullAccess(bookId, 'c')
      if (!grant?.full) throw new Error('Unable to set test chat access')
      await f.disableFullAccess(grant.id)
    },
    'data:image/png;base64,' + image.toString('base64'),
  )
  const before = await snapshot(page)
  assert.equal(before.pdf, digest)
  assert.equal(before.book.position.page, 2)
  assert.equal(before.marks[0].color, 'mint')
  assert.equal(before.marks[0].note, 'Area $x^2$\n\n$$y=2x$$')
  assert.match(before.marks[0].canvas.preview, /^data:image\/png;base64,/)
  assert.deepEqual(before.drawing, [
    { type: 'pen', color: 'blue', size: 3, points: [10, 52, 110, 12] },
  ])
  assert.equal(before.messages.length, 2)
  assert.equal(before.workspace.full, true)
  assert.equal(before.workspace.draft.text, 'Compare currents')
  assert.equal(before.workspace.draft.sharePage, false)
  assert.equal(before.workspace.draft.options.speed, 'fast')
  assert.equal(before.image, createHash('sha256').update(image).digest('hex'))
  return before
}

async function snapshot(page) {
  return page.evaluate(async () => {
    const f = window.rillo
    const { books } = await f.library()
    const book = books.find((b) => b.title === 'Update log')
    const marks = await f.getMarks(book.id)
    const [note] = marks
    const drawing = await f.getCanvas(book.id, note.id, note.canvas.key)
    const [chat] = await f.chats(book.id)
    const messages = await f.history(chat.id)
    const { draft, grant } = await f.openChatState(book.id, book.chatId)
    const workspace = { draft, full: grant?.full === true }
    if (grant?.full) await f.disableFullAccess(grant.id)
    async function hash(url) {
      const response = await fetch(url)
      if (!response.ok) throw new Error('Missing library file')
      const bytes = await response.arrayBuffer()
      const hash = await crypto.subtle.digest('SHA-256', bytes)
      return new Uint8Array(hash).toHex()
    }
    const image = await hash(messages[0].clips[0].image)
    // Compare the stored media path independently of the client's URL scheme.
    messages[0].clips[0].image = new URL(messages[0].clips[0].image).pathname
    return {
      book,
      marks,
      drawing,
      chat,
      messages,
      workspace,
      pdf: await hash('/books/' + book.id + '/content'),
      image,
    }
  })
}

export async function verify(page, before, version, kind) {
  await page.waitForSelector('.shelf-inner', { timeout: 45000 })
  const state = await status(page)
  assert.equal(state.current, version)
  assert.equal(state.kind, kind)
  assert.deepEqual(await snapshot(page), before)
  const { settings } = await page.evaluate(() => window.rillo.library())
  assert.equal(settings.tabletWriting, false)
  assert.equal(await page.evaluate(async () => (await window.rillo.syncStatus()).phase), 'off')
  console.log('Restored the original canvas preview and editable stroke.')
  await button(page, 'Open Update log').first().click()
  await page
    .locator('.fixed-sheet[data-page="2"]:not(:has(.sheet-loading))')
    .waitFor({ timeout: 60000 })
  assert.match(await button(page, 'Go to page').innerText(), /^(?:South jetty\s*·\s*)?2 of 5$/)
  const access = page.locator('button[aria-label="Full access"][aria-pressed="true"]')
  const question = page.getByLabel('Question for Codex')
  await access.waitFor()
  await button(page, 'Book access').click()
  const spoilers = page.getByRole('switch', { name: 'Avoid spoilers' })
  assert.equal(await spoilers.getAttribute('aria-checked'), 'true')
  await page.keyboard.press('Escape')
  console.log('Verified spoiler protection, tablet writing and sync defaults after upgrade.')
  assert.equal(await question.inputValue(), before.workspace.draft.text)
  await button(page, 'New chat').click()
  await page.waitForFunction(
    (previous) =>
      window.rillo
        .library()
        .then(({ books }) => books.some((b) => b.chatId && b.chatId !== previous)),
    before.chat.id,
  )
  await access.waitFor()
  assert.equal(await question.inputValue(), '')
  console.log('Restored chat, draft and Full access. New chat inherited access without the draft.')
  console.log('Verified', version, kind, 'PDF, page 2, note, chat and image', before.image)
}

export async function prepare(page, kind) {
  const stage = async (target) => {
    const deadline = Date.now() + 15 * 60 * 1000
    let s = await status(page)
    while (![target, 'error'].includes(s.phase) && Date.now() < deadline) {
      await pause(250)
      s = await status(page)
    }
    console.log(s)
    assert.equal(s.phase, target, s.detail ?? 'Update timed out')
    assert.equal(s.kind, kind)
    return s
  }
  await button(page, 'Settings').click()
  await button(page, 'Check for Updates').click()
  const { latest } = await stage('available')
  if (process.env.RILLO_TEST_UPGRADE === 'published')
    assert.equal(latest, JSON.parse(readFileSync('package.json', 'utf8')).version)
  const restart = kind === 'mac' || kind === 'deb' || kind === 'tar'
  await button(page, restart ? 'Prepare Update' : 'Download Update').click()
  assert.equal((await stage('ready')).latest, latest)
  return latest
}
