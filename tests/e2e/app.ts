import { test as base, expect, _electron as electron } from '@playwright/test'
import type { ElectronApplication, Page, Locator, TestInfo } from '@playwright/test'
import { access, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { constants } from 'node:fs'
import { join, resolve } from 'node:path'
import { tmpdir } from 'node:os'
import { makePdf } from '../fixtures/books'
import { testExecutable } from '../fixtures/runtime'
import type {} from '../../src/shared/api'

export class ReaderApp {
  app!: ElectronApplication
  page!: Page
  failures: string[] = []
  private external: string[] = []
  constructor(
    readonly folder: string,
    private signedOut: boolean,
    private info: TestInfo,
    private starterBooks: boolean,
  ) {}
  path(...parts: string[]) {
    return join(this.folder, ...parts)
  }
  async start() {
    const cli = resolve('tests/fixtures/cli.mjs')
    await access(cli, constants.R_OK)
    const packaged = process.env.RILLO_TEST_APP
    this.app = await electron.launch({
      executablePath: testExecutable(packaged),
      args: packaged ? [] : ['.'],
      // Playwright otherwise adds --no-sandbox on Linux, masking broken installs.
      chromiumSandbox: true,
      timeout: process.env.CI ? 45000 : 20000,
      env: {
        ...process.env,
        RILLO_TEST_HIDDEN: '1',
        RILLO_TEST_STARTERS: this.starterBooks && !this.app ? '1' : '',
        RILLO_USER_DATA: this.path('data'),
        RILLO_CODEX: cli,
        RILLO_TEST_AUDIT: this.path('audit.txt'),
        RILLO_TEST_SIGNED_OUT: this.signedOut ? 'yes' : '',
      },
    })
    this.page = await this.app.firstWindow({ timeout: process.env.CI ? 30000 : 15000 })
    this.page.setDefaultTimeout(10000)
    this.page.on('pageerror', (error) => this.failures.push(error.message))
    this.page.on('request', (req) => {
      if (/^https?:/.test(req.url())) this.external.push(req.url())
    })
    await this.page.waitForSelector('.shelf-inner')
    // Keep unrelated tests offline. Scheduler tests advance this timestamp explicitly.
    await this.page.evaluate(() => {
      if (!localStorage.getItem('rillo.last-update-check'))
        localStorage.setItem('rillo.last-update-check', String(Date.now()))
    })
    await this.app.evaluate(({ app, BrowserWindow }) => {
      const w = BrowserWindow.getAllWindows()[0]
      if (app.commandLine.hasSwitch('no-sandbox') || process.env.ELECTRON_DISABLE_SANDBOX)
        throw new Error('Tests require the production Chromium sandbox.')
      if (
        w.isVisible() ||
        w.isFocused() ||
        (process.platform !== 'linux' && w.isFocusable()) ||
        !w.webContents.isOffscreen()
      )
        throw new Error('Tests require an invisible offscreen window.')
      w.on('show', () => {
        throw new Error('An automated window became visible.')
      })
      w.on('focus', () => {
        throw new Error('An automated window took focus.')
      })
      w.webContents.setBackgroundThrottling(false)
    })
    await this.size(1280, 875)
  }
  async size(width: number, height: number) {
    await this.app.evaluate(
      ({ BrowserWindow }, size) => {
        const w = BrowserWindow.getAllWindows()[0]
        w.setContentSize(size[0], size[1])
      },
      [width, height],
    )
    const zoom = await this.app.evaluate(({ BrowserWindow }) =>
      BrowserWindow.getAllWindows()[0].webContents.getZoomFactor(),
    )
    await expect.poll(() => this.page.evaluate(() => innerWidth)).toBe(Math.round(width / zoom))
  }
  async restart() {
    await this.app.close()
    await this.start()
  }
  async done() {
    try {
      if (this.info.status !== this.info.expectedStatus && this.page && !this.page.isClosed()) {
        await this.info.attach('Window', {
          body: await this.page.screenshot({ scale: 'css' }),
          contentType: 'image/png',
        })
      }
      expect(this.failures).toEqual([])
      expect(this.external).toEqual([])
    } finally {
      if (this.app) await this.app.close().catch(() => {})
      await rm(this.folder, { force: true, recursive: true, maxRetries: 5 })
    }
  }
  button(name: string) {
    return this.page.getByRole('button', { name, exact: true })
  }
  menu(name: string) {
    return this.page.getByRole('menuitem', { name, exact: true })
  }
  label(name: string) {
    return this.page.getByLabel(name, { exact: true })
  }
  async drag(from: Locator, to: Locator, fx = 0.5, fy = 0.5) {
    const src = await from.boundingBox(),
      dst = await to.boundingBox()
    if (!src || !dst) throw new Error('Drag target unavailable.')
    await this.page.mouse.move(src.x + src.width / 2, src.y + src.height / 2)
    await this.page.mouse.down()
    await this.page.mouse.move(dst.x + dst.width * fx, dst.y + dst.height * fy, { steps: 10 })
    await this.page.mouse.up()
  }
  async picker(files: string[]) {
    await this.app.evaluate(({ dialog }, paths) => {
      dialog.showOpenDialog = async () => ({ canceled: false, filePaths: paths })
    }, files)
  }
  async saveTo(filename: string) {
    await this.app.evaluate(({ dialog }, filePath) => {
      dialog.showSaveDialog = async () => ({ canceled: false, filePath })
    }, filename)
  }
  async import(...files: string[]) {
    await this.picker(files)
    await this.button('Add books').first().click()
    await this.page.locator('.import-job').waitFor({ state: 'hidden', timeout: 45000 })
  }
  async finder(path: string) {
    await this.app.evaluate(
      ({ app }, file) => app.emit('open-file', { preventDefault() {} }, file),
      path,
    )
    await this.page.locator('.reader').waitFor()
  }
  async pdf() {
    const file = await makePdf(this.path('Harbor.pdf'))
    await this.import(file)
    await this.open('Harbor Almanac')
    await this.sheet(1).waitFor()
    return file
  }
  async open(title: string) {
    // On cold CI machines the offscreen compositor can take more than ten
    // seconds to deliver the stable frames Playwright needs for the first click.
    await this.button('Open ' + title)
      .first()
      .click({ timeout: process.env.CI ? 30000 : 10000 })
    await this.page
      .locator('.flow-host[data-ready=true],.fixed-sheet:not(:has(.sheet-loading))')
      .first()
      .waitFor({ timeout: process.env.CI ? 60000 : 17000 })
  }
  sheet(n: number) {
    return this.page.locator('.fixed-sheet[data-page="' + n + '"]:not(:has(.sheet-loading))')
  }
  pageCount() {
    return this.button('Go to page').locator('.page-count')
  }
  async go(n: number) {
    await this.button('Go to page').click()
    await this.label('Page number').fill(String(n))
    await this.label('Page number').press('Enter')
    await expect(this.pageCount()).toHaveText(new RegExp('^' + n + '( of |–)'))
  }
  async newDocument(text: string, name = 'Notes.txt') {
    const path = this.path(name)
    await writeFile(path, text)
    return path
  }
  async shelf() {
    return this.page.evaluate(() => window.rillo.library())
  }
  async marks(id: string) {
    return this.page.evaluate((book) => window.rillo.getMarks(book), id)
  }
  async allowSpoilers() {
    await this.button('Book access').click()
    const toggle = this.page.getByRole('switch', { name: 'Avoid spoilers' })
    await expect(toggle).toHaveAttribute('aria-checked', 'true')
    await toggle.click()
    await expect(toggle).toHaveAttribute('aria-checked', 'false')
    await this.page.keyboard.press('Escape')
  }
  async attachPageImage() {
    await this.button('Add a reference').click()
    await this.button('Add pages…').click()
    await this.page.getByRole('switch', { name: 'Include page images' }).click()
    await this.button('Add to question').click()
  }
  async ask(question: string) {
    await this.label('Question for Codex').fill(question)
    await this.button('Send question').click()
    await expect(this.page.locator('.chat-question').last()).toContainText(question)
    if (question !== 'Hold reply') await expect(this.button('Stop answer')).toHaveCount(0)
  }
  async audit() {
    const events = await readFile(this.path('audit.txt'), 'utf8').catch(() => '')
    return events
      .trim()
      .split('\n')
      .filter(Boolean)
      .map((s) => JSON.parse(s))
  }
}

export const test = base.extend<{ reader: ReaderApp; signedOut: boolean; starterBooks: boolean }>({
  signedOut: [false, { option: true }],
  starterBooks: [true, { option: true }],
  reader: async ({ signedOut, starterBooks }, use, info) => {
    const dir = await mkdtemp(join(tmpdir(), 'rillo-window-'))
    const reader = new ReaderApp(dir, signedOut, info, starterBooks)
    try {
      await reader.start()
      await use(reader)
    } finally {
      await reader.done()
    }
  },
})
export { expect }
