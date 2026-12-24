import { execFileSync, spawnSync } from 'node:child_process'
import { mkdtempDisposableSync, readdirSync } from 'node:fs'
import { chmod, mkdir, readFile, writeFile } from 'node:fs/promises'
import { createRequire } from 'node:module'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { testExecutable } from '../fixtures/runtime'
import { expect, test } from './app'

function expectLibraryError(root: string, library: string) {
  const packaged = process.env.RILLO_TEST_APP
  const executable = testExecutable(packaged) ?? createRequire(import.meta.url)('electron')
  // Playwright's output path can exceed the Unix socket limit for Chromium's lock.
  using temp = mkdtempDisposableSync(join(tmpdir(), 'rillo-'))
  const run = spawnSync(executable, packaged ? [] : ['.'], {
    env: {
      ...process.env,
      HOME: root,
      CFFIXED_USER_HOME: root,
      APPDATA: root,
      // Exercise the same parent for Electron's default profile and Rillo.
      // A writable XDG_CONFIG_HOME would mask a crash before app readiness.
      XDG_CONFIG_HOME: dirname(library),
      TMPDIR: temp.path,
      TMP: temp.path,
      TEMP: temp.path,
      RILLO_TEST_HIDDEN: '1',
      RILLO_USER_DATA: library,
    },
    windowsHide: true,
    encoding: 'utf8',
    timeout: 20000,
  })
  expect(run.error).toBeUndefined()
  expect(run.status, run.stderr).toBe(1)
  expect(run.stderr).toContain('open your library')
  expect(run.stderr).toContain(library)
  expect(run.stderr).toContain('Check that you can read and write this folder')
  expect(run.stderr).not.toMatch(/Uncaught Exception|A JavaScript error occurred/)
  expect(readdirSync(temp.path).filter((name) => name.startsWith('rillo-error-'))).toEqual([])
}

test('exits cleanly when the library or its books folder cannot be opened', async ({}, info) => {
  for (const blocked of ['profile', 'books']) {
    const root = info.outputPath(blocked)
    const library = join(root, 'Rillo Reader')
    const file = blocked === 'profile' ? library : join(library, 'Books')
    await mkdir(blocked === 'profile' ? root : library, { recursive: true })
    await writeFile(file, 'Keep this file.')
    expectLibraryError(root, library)
    expect(await readFile(file, 'utf8')).toBe('Keep this file.')
  }
})

test('reports a read-only library or parent before the instance lock', async ({}, info) => {
  test.skip(process.platform === 'win32' || process.getuid?.() === 0, 'Requires POSIX permissions')
  const root = info.outputPath('home')
  const config = join(root, '.config')
  const library = join(config, 'Rillo Reader')
  for (const folder of [config, library]) {
    await mkdir(folder, { recursive: true })
    await chmod(folder, 0o500)
    try {
      expectLibraryError(root, library)
      expect(readdirSync(folder)).toEqual([])
      if (folder === library) expect(readdirSync(config)).toEqual(['Rillo Reader'])
    } finally {
      await chmod(folder, 0o700)
    }
  }
})

if (process.platform === 'linux' && process.env.RILLO_TEST_X11_ICON === '1') {
  test('matches the X11 window to the launcher and exports an icon for portable use', async ({
    reader: r,
  }) => {
    // Check the window the shell sees, including the fallback icon when
    // the portable build runs without a desktop entry installed.
    const xid = await r.app.evaluate(({ BrowserWindow }) =>
      BrowserWindow.getAllWindows()[0].getNativeWindowHandle().readUInt32LE(),
    )
    const props = execFileSync(
      'xprop',
      [
        '-id',
        '0x' + xid.toString(16),
        '-notype',
        '-len',
        '128',
        '-f',
        '_NET_WM_ICON',
        '32c',
        'WM_CLASS',
        '_NET_WM_ICON',
      ],
      { encoding: 'utf8' },
    )
    expect(props).toContain('WM_CLASS = "app.rillo.reader", "app.rillo.reader"')
    expect(props).toMatch(/_NET_WM_ICON = [1-9]\d*, [1-9]\d*,/)
  })
}

test('keeps library views, folders and the search field available at every window size', async ({
  reader: r,
}) => {
  const page = r.page
  const views = page.getByRole('navigation', { name: 'Library views' })
  const folders = page.getByRole('navigation', { name: 'Folders' })
  for (const [width, height] of [
    [1280, 875],
    [760, 540],
  ]) {
    await r.size(width, height)
    await expect(views.getByRole('button', { name: 'Favorites' })).toBeInViewport()
    await expect(folders.getByRole('button', { name: 'Novels' })).toBeInViewport()
    await expect(r.button('Settings')).toBeInViewport()
    await expect(r.button('New folder')).toBeInViewport()
    const layout = await page.evaluate(() => {
      const box = (selector: string) => document.querySelector(selector)!.getBoundingClientRect()
      const column = box('.shelf-sidebar')
      const search = box('.shelf-search')
      const cover = box('.book-card')
      const add = box('.add-books')
      return {
        separate:
          column.x === 0 &&
          column.height === innerHeight &&
          column.right < cover.left &&
          box('.shelf-filters').bottom < box('.shelf-tabs').top,
        controlsFit:
          search.width > 130 &&
          search.right <= box('.book-count').left &&
          box('.shelf-views').right <= add.left &&
          add.right <= innerWidth,
        aligned: Math.abs(search.left - cover.left) < 1 && search.top === add.top,
        firstCover: cover.top,
      }
    })
    expect(layout).toMatchObject({ aligned: true, separate: true, controlsFit: true })
    expect(layout.firstCover).toBeLessThan(100)
  }
  const field = r.label('Search library')
  const search = page.locator('.shelf-search')
  const compact = await search.evaluate((el) => el.clientWidth)
  await search.click()
  await expect(field).toBeFocused()
  expect(await search.evaluate((el) => el.clientWidth)).toBe(compact)
  await field.fill('moby')
  await expect(page.locator('.book-card')).toHaveCount(1)
  await field.press('ArrowDown')
  await expect(r.button('Open Moby Dick')).toBeFocused()
  await r.button('Clear search').click()
  await expect(field).toHaveValue('')
  await page.keyboard.press('/')
  await expect(field).toBeFocused()
  await field.press('Escape')
  expect(await search.evaluate((el) => el.clientWidth)).toBe(compact)
  await search.click()
  await r.button('Favorites').click()
  await expect(r.button('Favorites')).toHaveAttribute('aria-pressed', 'true')
})

test('opens the bundled EPUB, an imported Markdown book and a persisted page note', async ({
  reader: r,
}) => {
  // Cold-starting a complete EPUB and restarting Electron can be slow on hosted runners.
  if (process.env.CI) test.setTimeout(150000)
  if (process.platform === 'linux') {
    const pid = await r.app.evaluate(({ BrowserWindow }) =>
      BrowserWindow.getAllWindows()[0].webContents.getOSProcessId(),
    )
    const status = await readFile('/proc/' + pid + '/status', 'utf8')
    expect(status).toMatch(/^Seccomp:\s+2$/m)
    expect(status).toMatch(/^NoNewPrivs:\s+1$/m)
  }
  await r.open('Moby Dick')
  await r.button('Back to library').click()
  const file = await r.newDocument(
    '# Field notes\n\nA measured distance is $x^2$.',
    'Field notes.md',
  )
  await r.import(file)
  await r.open('Field notes')
  await expect(r.page.locator('.flow-book math').first()).toBeVisible()
  await r.button('Table of contents').click()
  await r.button('Notes').click()
  await r.button('Add page note').click()
  await r.page.keyboard.insertText('**Area** $x^2$')
  await expect(r.label('Note').locator('.active-formula math')).toHaveCount(1)
  await r.button('Read').click()
  await expect(r.page.locator('.note-reading strong')).toHaveText('Area')
  await r.button('Save').click()
  const book = (await r.shelf()).books.find((b) => b.title === 'Field notes')!
  await r.restart()
  expect((await r.marks(book.id))[0].note).toBe('**Area** $x^2$')
  await r.open('Field notes')
})

test('loads PDF assets, receives math from the CLI fixture and follows a citation', async ({
  reader: r,
}) => {
  await r.pdf()
  await r.button('Ask Codex').click()
  await r.allowSpoilers()
  await r.ask('Refine the partitions')
  const answer = r.page.locator('.chat-answer')
  await expect(answer.locator('math')).toHaveCount(8)
  await expect(answer.locator('.katex-error')).toHaveCount(0)
  await r.button('Go to cited page 2').click()
  await expect(r.sheet(2)).toBeVisible()
})

test('recognizes a scan from the bundled offline engine', async ({ reader: r }) => {
  test.setTimeout(150000)
  await r.pdf()
  await r.go(3)
  const scan = r.sheet(3)
  await scan.waitFor()
  // Distinguish a missing scan from a failure of the recognition engine.
  const [red, , blue] = await scan.locator('canvas').evaluate((c: HTMLCanvasElement) => {
    const ctx = c.getContext('2d')!
    return [...ctx.getImageData(c.width / 2, (c.height * 519) / 1320, 1, 1).data]
  })
  expect(red - blue, 'Expected the orange tide marker before OCR').toBeGreaterThan(100)
  await r.button('Recognize text').click()
  await expect(scan.locator('.scan-word').first()).toBeVisible({ timeout: 115000 })
  await expect(scan).toContainText(/tide markers|gulls|inlet|Survey station/i)
})

test('opens files forwarded to an existing desktop instance', async ({ reader: r }) => {
  test.skip(process.platform === 'darwin', 'Finder sends open-file instead of command line paths')
  const file = await r.newDocument('A new desktop request.', 'A book with spaces.txt')
  await r.app.evaluate(({ app }, filename) => {
    const argv = app.isPackaged ? ['Rillo'] : ['electron', '.']
    app.emit('second-instance', {}, [...argv, '--log-file=a.log', filename], process.cwd(), {})
  }, file)
  await expect(r.page.locator('.flow-host')).toContainText('A new desktop request.')
})

test('keeps the compact controls aligned and gives scrolling text the entire space between them', async ({
  reader: r,
}) => {
  const page = r.page
  const path = await r.newDocument(
    '# Scroll test\n\n' + 'A line of text with $x^2$.\n\n'.repeat(60),
    'Scroll test.md',
  )
  await r.import(path)
  await r.open('Scroll test')
  await r.button('Reading settings').click()
  await r.button('Scroll').click()
  await page.keyboard.press('Escape')
  const clip = page.locator('.flow-host[data-mode="scroll"] .flow-clip')
  await expect(clip).toBeVisible()
  await r.button('Ask Codex').click()
  await expect(page.locator('.chat-top')).toBeVisible()
  for (const [width, height] of [
    [1280, 875],
    [860, 570],
  ]) {
    await r.size(width, height)
    await expect
      .poll(() =>
        page.evaluate(() => {
          const bounds = (selector: string) =>
            document.querySelector(selector)!.getBoundingClientRect()
          const top = bounds('.reader-bar')
          const bottom = bounds('.reader-bottom')
          const text = bounds('.flow-clip')
          return {
            aligned: top.height === bounds('.chat-top').height,
            header: top.height,
            footer: bottom.height,
            gapAbove: text.top - top.bottom,
            gapBelow: bottom.top - text.bottom,
          }
        }),
      )
      .toEqual({ aligned: true, header: 44, footer: 36, gapAbove: 0, gapBelow: 0 })
  }
  await clip.evaluate((el) => {
    el.scrollTop = 137
  })
  await expect.poll(() => clip.evaluate((el) => el.scrollTop)).toBeGreaterThan(100)
})
