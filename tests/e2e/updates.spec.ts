import { test, expect, type ReaderApp } from './app'

async function releases(r: ReaderApp, offlineFirst = false) {
  await r.app.evaluate(({ app }, offline) => {
    const current = app.getVersion()
    let count = 0
    globalThis.fetch = async (url) => {
      if (String(url) === 'https://registry.npmjs.org/@openai%2Fcodex/latest')
        return Response.json({ name: '@openai/codex', version: '0.179.0' })
      if (String(url) !== 'https://api.github.com/repos/mkuziuk/rillo/releases/latest')
        throw new Error('Unexpected request')
      if (++count === 1 && offline) throw new Error('offline')
      return Response.json({ tag_name: 'v' + current, draft: false, prerelease: false })
    }
  }, offlineFirst)
}

async function due(r: ReaderApp) {
  await r.page.evaluate(() => {
    localStorage.setItem('rillo.last-update-check', String(Date.now() - 86400000))
    window.dispatchEvent(new Event('online'))
  })
}

test('defaults to daily checks, keeps an opt-out across launches and can still check manually', async ({
  reader: r,
}) => {
  await releases(r, true)
  await r.size(800, 565)
  await r.button('Settings').click()
  await r.button('Check for Updates').click()
  const modal = r.page.getByRole('dialog', { name: 'Software Update' })
  await expect(modal).toContainText('Couldn’t reach GitHub')
  await expect(modal).toContainText('Codex CLI 0.179.0 is available')
  const auto = modal.getByRole('switch', { name: 'Check automatically' })
  await expect(auto).toBeChecked()
  await r.button('Try Again').click()
  await expect(modal).toContainText('Rillo is up to date')
  await auto.click()
  await expect(auto).not.toBeChecked()
  await r.button('Done').click()
  await expect(modal).toHaveCount(0)
  await expect.poll(async () => (await r.shelf()).settings.checkForUpdates).toBe(false)
  await r.restart()
  await releases(r)
  await due(r)
  await expect(r.page.locator('.shelf-update')).toBeVisible()
  expect(await r.page.evaluate(() => window.rillo.updateStatus())).toMatchObject({
    phase: 'idle',
    codex: { phase: 'idle' },
  })
  await r.app.evaluate(({ Menu }) => {
    const item = Menu.getApplicationMenu()
      ?.items.flatMap((i) => i.submenu?.items ?? [])
      .find((i) => i.label === 'Check for Updates…')
    if (!item) throw new Error('Missing update command')
    const select = item.click as unknown as () => void
    select()
  })
  await expect(r.page.locator('.software-update')).toContainText('Rillo is up to date')
  const toggle = r.page.getByRole('switch', { name: 'Check automatically' })
  await expect(toggle).not.toBeChecked()
  await toggle.click()
  await expect(toggle).toBeChecked()
  await r.button('Done').click()
  await expect.poll(async () => (await r.shelf()).settings.checkForUpdates).toBe(true)
})

test('cancels a stalled update check and ignores its late result', async ({ reader: r }) => {
  await r.app.evaluate(() => {
    globalThis.fetch = async (_url, options) =>
      new Promise((_, reject) => {
        options?.signal?.addEventListener('abort', () => reject(new Error('cancelled')), {
          once: true,
        })
      })
  })
  await r.button('Settings').click()
  await r.button('Check for Updates').click()
  await expect(r.page.locator('.software-update h3').first()).toHaveText('Checking for updates…')
  await r.button('Cancel').click()
  await expect(r.button('Check Again')).toBeVisible()
  expect(await r.page.evaluate(() => window.rillo.updateStatus())).toMatchObject({
    phase: 'idle',
    codex: { phase: 'idle' },
  })
})

test('announces a daily CLI update once, preserves the reminder and installs only on request', async ({
  reader: r,
}) => {
  await releases(r)
  await due(r)
  await expect(r.page.locator('.toast')).toContainText('Codex CLI 0.179.0 is available')
  const button = r.page.locator('.shelf-update')
  await expect(button).toHaveAccessibleName('Update · Codex CLI 0.179.0')
  await expect(r.page.getByRole('dialog')).toHaveCount(0)
  expect(await r.audit()).toEqual([])
  const first = await r.page.evaluate(() => localStorage.getItem('rillo.last-update-check'))
  await r.page.evaluate(() => window.dispatchEvent(new Event('online')))
  expect(await r.page.evaluate(() => localStorage.getItem('rillo.last-update-check'))).toEqual(
    first,
  )
  await r.restart()
  await releases(r)
  await r.size(800, 565)
  await r.page.locator('.shelf-update').click()
  const modal = r.page.locator('.software-update')
  await expect(modal).toContainText('Installed 0.178.0')
  await expect(modal).toContainText('Rillo is up to date')
  expect(
    await modal.evaluate(
      (el) => el.scrollWidth <= el.clientWidth && el.scrollHeight <= el.clientHeight,
    ),
  ).toBe(true)
  expect(await r.audit()).toEqual([])
  await r.button('Update Codex CLI').click()
  await expect(modal).toContainText('Codex CLI updated')
  await expect(modal).toContainText('Version 0.179.0 is ready for chat.')
  expect(await r.audit()).toEqual([{ type: 'update', args: ['update'] }])
  await r.button('Check Again').click()
  await expect(modal).toContainText('Codex CLI is up to date')
  await r.button('Done').click()
  await expect(r.page.locator('.shelf-update')).toHaveCount(0)
  await r.restart()
  await expect(r.page.locator('.shelf-update')).toHaveCount(0)
})

test('protects an active reply and reconnects the open conversation after a CLI update', async ({
  reader: r,
}) => {
  await releases(r)
  await r.pdf()
  await r.button('Ask Codex').click()
  await r.ask('Hold reply')
  await expect(r.button('Stop answer')).toBeVisible()
  await due(r)
  await r.page.locator('.reader-update').click()
  await r.button('Update Codex CLI').click()
  await expect(r.page.locator('.software-update')).toContainText('Finish the current reply')
  await r.button('Done').click()
  expect((await r.audit()).some((e) => e.type === 'update')).toBe(false)
  await r.button('Stop answer').click()
  await expect(r.page.locator('.chat-problem')).toContainText('Reply stopped')
  await r.page.locator('.reader-update').click()
  await r.button('Update Codex CLI').click()
  await expect(r.page.locator('.software-update')).toContainText('Codex CLI updated')
  await r.button('Done').click()
  await expect(r.page.locator('.reader-update')).toHaveCount(0)
  await r.ask('After updating')
  await expect(r.page.locator('.chat-answer').last()).toContainText('The answer is here')
})

test('combines app and CLI updates without covering the controls on a small screen', async ({
  reader: r,
}) => {
  await r.size(760, 540)
  const firstCover = r.page.locator('.book-card').first()
  const top = await firstCover.evaluate((el) => el.getBoundingClientRect().top)
  // Exercise the same notification event for both products. Real signed
  // releases are covered separately by the native upgrade tests.
  await r.app.evaluate(({ BrowserWindow, app }) => {
    BrowserWindow.getAllWindows()[0].webContents.send('rillo:update-status', {
      current: app.getVersion(),
      kind: 'mac',
      phase: 'available',
      latest: '2.0.0',
      codex: { phase: 'available', current: '0.178.0', latest: '0.179.0' },
    })
  })
  await expect(r.page.locator('.toast')).toHaveText(/Rillo and Codex CLI updates are available/)
  await expect(r.page.locator('.shelf-update')).toHaveText('2 updates')
  await expect(r.button('Settings')).toBeInViewport({ ratio: 1 })
  await expect(r.button('Favorites')).toBeInViewport({ ratio: 1 })
  await r.page.keyboard.press('/')
  await expect(r.label('Search library')).toBeFocused()
  expect(await firstCover.evaluate((el) => el.getBoundingClientRect().top)).toBe(top)
  await r.page.locator('.shelf-update').click()
  await expect(r.page.locator('.toast')).toHaveCount(0)
  await expect(r.button('Prepare Update')).toBeVisible()
  await expect(r.button('Update Codex CLI')).toBeVisible()
  await expect(r.button('Done')).toBeInViewport()
  await r.button('Done').click()
  await expect(r.page.locator('.shelf-update')).toBeVisible()
  await expect(r.page.locator('.toast')).toHaveCount(0)
})

test('keeps Linux installation and authorization retries inside Software Update', async ({
  reader: r,
}) => {
  await r.size(760, 540)
  const publish = (phase: string, detail?: string) =>
    r.app.evaluate(
      ({ BrowserWindow, app }, { phase, detail }) => {
        BrowserWindow.getAllWindows()[0].webContents.send('rillo:update-status', {
          current: app.getVersion(),
          kind: 'deb',
          phase,
          detail,
          latest: '2.0.0',
          size: 125 * 1048576,
          codex: { phase: 'available', current: '0.178.0', latest: '0.179.0' },
        })
      },
      { phase, detail },
    )
  await publish('available')
  await r.page.locator('.shelf-update').click()
  await expect(r.button('Prepare Update')).toBeInViewport()
  await publish('preparing')
  await expect(r.button('Cancel')).toBeInViewport()
  await publish('ready')
  await expect(r.button('Install and Restart')).toBeInViewport({ ratio: 1 })
  await expect(r.button('Show in Folder')).toHaveCount(0)
  await publish('installing')
  const modal = r.page.locator('.software-update')
  await expect(modal).toContainText('Approve the system prompt')
  await expect(r.button('Update Codex CLI')).toBeDisabled()
  await r.page.keyboard.press('Escape')
  await expect(modal).toBeVisible()
  await publish('ready', 'Installation canceled.')
  await expect(modal).toContainText('Installation canceled.')
  await expect(r.button('Install and Restart')).toBeEnabled()
  await r.button('Done').click()
  await expect(modal).toHaveCount(0)
})

test('starts a background check on a new profile and skips the registry without Codex', async ({
  reader: r,
}) => {
  await r.app.evaluate(({ app }) => {
    process.env.RILLO_CODEX = 'missing'
    const current = app.getVersion()
    globalThis.fetch = async (url) => {
      if (String(url) !== 'https://api.github.com/repos/mkuziuk/rillo/releases/latest')
        throw new Error('Unexpected request')
      return Response.json({ tag_name: 'v' + current, draft: false, prerelease: false })
    }
  })
  await r.page.evaluate(() => localStorage.removeItem('rillo.last-update-check'))
  await r.page.reload()
  await r.page.waitForSelector('.shelf-inner')
  await expect
    .poll(() => r.page.evaluate(() => window.rillo.updateStatus()), { timeout: 15000 })
    .toMatchObject({
      phase: 'current',
      codex: { phase: 'missing' },
    })
  await expect(r.page.locator('.toast')).toHaveCount(0)
  await expect(r.page.locator('.shelf-update')).toHaveCount(0)
  await r.button('Settings').click()
  await r.button('Check for Updates').click()
  await expect(r.page.locator('.software-update')).toContainText('Rillo is up to date')
  await expect(r.button('Installation guide')).toBeVisible()
  await expect(r.button('Update Codex CLI')).toHaveCount(0)
})
