import { test, expect } from './app'

test('checks from Settings, handles an offline check and remembers automatic checks only when enabled', async ({
  reader: r,
}) => {
  await r.app.evaluate(({ app }) => {
    const current = app.getVersion()
    let count = 0
    globalThis.fetch = async (url) => {
      if (String(url) !== 'https://api.github.com/repos/mkuziuk/folio/releases/latest')
        throw new Error('Unexpected request')
      if (++count === 1) throw new Error('offline')
      return Response.json({ tag_name: 'v' + current, draft: false, prerelease: false })
    }
  })
  await r.size(800, 565)
  await r.button('Settings').click()
  await r.button('Check for Updates').click()
  const modal = r.page.getByRole('dialog', { name: 'Software Update' })
  await expect(modal).toContainText('Couldn’t reach GitHub')
  const auto = modal.getByRole('switch', { name: 'Check automatically' })
  await expect(auto).not.toBeChecked()
  await r.button('Try Again').click()
  await expect(modal).toContainText('Folio is up to date')
  await auto.click()
  await expect(auto).toBeChecked()
  await r.button('Done').click()
  await expect(modal).toHaveCount(0)
  await expect.poll(async () => (await r.shelf()).settings.checkForUpdates).toBe(true)
  await r.app.evaluate(({ Menu }) => {
    const item = Menu.getApplicationMenu()
      ?.items.flatMap((i) => i.submenu?.items ?? [])
      .find((i) => i.label === 'Check for Updates…')
    if (!item) throw new Error('Missing update command')
    const select = item.click as unknown as () => void
    select()
  })
  await expect(modal).toContainText('Folio is up to date')
  await expect(auto).toBeChecked()
  await auto.click()
  await expect(auto).not.toBeChecked()
  await r.button('Done').click()
  await expect.poll(async () => (await r.shelf()).settings.checkForUpdates).toBe(false)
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
  await expect(r.page.locator('.software-update h3')).toHaveText('Checking for updates…')
  await r.button('Cancel').click()
  await expect(r.button('Check Again')).toBeVisible()
  expect(await r.page.evaluate(() => window.folio.updateStatus())).toMatchObject({ phase: 'idle' })
})
