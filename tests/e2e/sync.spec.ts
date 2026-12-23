import { mkdir, readFile, readdir, rename, writeFile } from 'node:fs/promises'
import { test, expect, type ReaderApp } from './app'

test.use({ starterBooks: false })

async function confirmBackup(r: ReaderApp) {
  await r.button('I’ve Saved It').click()
  await expect(r.page.locator('.sync-value')).toHaveCount(0)
  await expect
    .poll(() => r.page.evaluate(() => window.rillo.syncStatus()))
    .toMatchObject({
      phase: 'ready',
      needsBackup: false,
    })
  await expect(r.button('Sync Now')).toBeEnabled()
}

test('sets up a detected folder and restores an offline library on a second computer', async ({
  reader: r,
}) => {
  await mkdir(r.path('Koofr'))
  await r.import(await r.newDocument('A convergent series', 'Series.txt'))
  const {
    books: [book],
  } = await r.shelf()
  await r.open(book.title)
  await r.button('Ask Codex').click()
  await r.allowSpoilers()
  await r.button('Full access').click()
  await expect(r.button('Full access')).toHaveAttribute('aria-pressed', 'true')
  await r.ask('First seminar')
  await r.ask('Just the graph')
  await expect(r.page.frameLocator('iframe[title="Graph only"]').locator('circle')).toBeVisible()
  await r.label('Question for Codex').fill('Follow up on the proof')
  await r.button('New chat').click()
  await r.ask('Second seminar')
  await r.button('Back to library').click()
  const sent = (await r.audit()).length
  await r.button('Settings').click()
  await r.button('Set Up Sync').click()
  await expect(r.button('Use Koofr Folder')).toBeVisible()
  await r.button('Use Koofr Folder').click()
  await expect(r.button('Show Recovery Key')).toBeVisible()
  // Session-only connections must wait for a backup before writing to the folder.
  const setup = await r.page.evaluate(() => window.rillo.syncStatus())
  if (setup.sessionOnly) {
    expect(await readdir(r.path('Koofr'))).toEqual([])
    await expect(r.page.getByText('This connection lasts until you quit Rillo.')).toBeVisible()
  } else {
    await expect(r.page.locator('.sync-account').getByRole('status')).toContainText(
      'Saved to folder',
    )
  }
  await r.button('Show Recovery Key').click()
  const key = await r.page.locator('.sync-value code').innerText()
  expect(key.length).toBe(43)
  await confirmBackup(r)
  expect(JSON.stringify(await r.page.evaluate(() => window.rillo.syncStatus())).includes(key)).toBe(
    false,
  )
  await expect(r.page.locator('.sync-account').getByRole('status')).toContainText('Saved to folder')
  await expect(r.label('Sync schedule').locator('option:checked')).toHaveText('Adaptive')
  await r.label('Sync schedule').selectOption('manual')
  await expect(r.label('Sync schedule')).toHaveValue('manual')
  await expect(r.page.getByRole('button', { name: /Pause|Resume|Unlock Sync/ })).toHaveCount(0)
  await r.page.evaluate(
    (id) => window.rillo.update({ type: 'edit', ids: [id], changes: { author: 'A. Reader' } }),
    book.id,
  )
  const changes = () => readdir(r.path('Koofr', 'Rillo', 'changes'))
  expect(await changes()).toHaveLength(1)
  await r.button('Sync Now').click()
  await expect.poll(changes).toHaveLength(2)
  await expect(r.button('Sync Now')).toBeEnabled()
  await expect(r.label('Sync schedule')).toHaveValue('manual')

  await r.label('Sync schedule').selectOption({ label: 'Adaptive' })
  await expect(r.label('Sync schedule')).toHaveValue('auto')
  await r.page.evaluate(
    (id) => window.rillo.update({ type: 'edit', ids: [id], changes: { favorite: true } }),
    book.id,
  )
  await r.app.close()
  await rename(r.path('data'), r.path('offline'))
  await r.start()
  expect((await r.shelf()).books).toHaveLength(0)
  await r.button('Settings').click()
  await r.button('Set Up Sync').click()
  await r.button('Use Koofr Folder').click()
  await r.button('Request Approval').click()
  await expect(r.button('Check Approval')).toBeEnabled({ timeout: 30000 })
  await expect(
    r.page.getByText(
      setup.sessionOnly
        ? 'Keep Rillo open until this computer is approved.'
        : 'Valid for 24 hours. Rillo checks automatically.',
    ),
  ).toBeVisible()
  await r.button('Use recovery key').click()
  await r.label('Recovery key').fill('incorrect')
  await r.button('Unlock Library').click()
  await expect(r.page.locator('.sync-dialog [role=alert]')).toBeVisible()
  expect((await r.shelf()).books).toHaveLength(0)
  await r.label('Recovery key').fill(key)
  await r.button('Unlock Library').click()
  await expect(r.button('Sync Now')).toBeEnabled()
  await r.button('Close').click()
  expect((await r.shelf()).books.map((b) => b.id)).toEqual([book.id])
  expect((await r.shelf()).books[0]).toMatchObject({ author: 'A. Reader', favorite: true })
  await r.open(book.title)
  await expect(r.page.locator('.flow-host').first()).toContainText('A convergent series')
  await expect(r.page.locator('.chat-question')).toContainText('Second seminar')
  await expect(r.button('Full access')).toHaveAttribute('aria-pressed', 'false')
  await r.button('Chat history').click()
  await expect(r.page.locator('.history-entry')).toHaveCount(2)
  await r.page.locator('.history-entry button.grow').filter({ hasText: 'First seminar' }).click()
  await expect(r.label('Question for Codex')).toHaveValue('Follow up on the proof')
  await expect(r.button('Full access')).toHaveAttribute('aria-pressed', 'false')
  await expect(r.button('Book access')).toHaveText('No spoilers')
  await expect(r.page.frameLocator('iframe[title="Graph only"]').locator('circle')).toBeVisible()
  expect(await r.audit()).toHaveLength(sent)
})

test('keeps app passwords private, handles login errors and offers a custom folder', async ({
  reader: r,
}) => {
  await r.app.evaluate(() => {
    globalThis.fetch = async (url, options) => {
      if (
        String(url) !== 'https://app.koofr.net/dav/Koofr/Rillo/library.rillo' ||
        options?.redirect !== 'manual' ||
        !new Headers(options.headers).get('Authorization')?.startsWith('Basic ')
      )
        throw new Error('Unexpected request')
      return new Response(null, { status: 401 })
    }
  })
  await r.size(800, 565)
  await r.button('Settings').click()
  await r.button('Set Up Sync').click()
  await expect(r.button('Connect Koofr')).toBeInViewport()
  await r.label('Koofr email').fill('reader@example.com')
  await expect(r.label('App password')).toHaveAttribute('type', 'password')
  await r.label('App password').fill('temporary-app-password')
  await r.button('Connect Koofr').click()
  await expect(r.page.locator('.sync-dialog [role=alert]')).toContainText('Access denied')
  expect(JSON.stringify(await r.page.evaluate(() => window.rillo.syncStatus(true)))).not.toContain(
    'temporary-app-password',
  )
  await r.button('Other options').click()
  await r.menu('Custom WebDAV').click()
  await expect(r.label('App password')).toHaveValue('')
  await expect(r.label('WebDAV folder URL')).toBeVisible()
  const folder = r.path('Cloud Drive')
  await mkdir(folder)
  await r.picker([folder])
  await r.button('Other options').click()
  await r.menu('Choose a synced folder…').click()
  await r.button('Show Recovery Key').click()
  await confirmBackup(r)
  // Hold a progress update on screen independently of the local folder's speed.
  const ready = await r.page.evaluate(() => window.rillo.syncStatus())
  const show = (status: typeof ready) =>
    r.app.evaluate(({ BrowserWindow }, next) => {
      BrowserWindow.getAllWindows()[0].webContents.send('rillo:sync-status', next)
    }, status)
  await show({ ...ready, phase: 'syncing', message: 'Uploading books…' })
  await expect(r.page.locator('.sync-account').getByRole('status')).toHaveText('Uploading books…')
  await expect(r.button('Sync Now')).toBeDisabled()
  await expect(r.page.getByRole('button', { name: /Pause|Resume|Unlock Sync/ })).toHaveCount(0)
  await show(ready)
  await expect(r.button('Sync Now')).toBeEnabled()
  await r.button('Disconnect…').click()
  await r.button('Disconnect').click()
  await expect(r.button('Connect Koofr')).toBeVisible()
  expect(await readdir(r.path('Cloud Drive', 'Rillo'))).toContain('library.rillo')
})

test('keeps the shelf quiet and the old Mac connection intact on reopen', async ({ reader: r }) => {
  test.skip(process.platform !== 'darwin', 'Mac sync profiles')
  await r.page.evaluate(async () => {
    for (const name of ['Math', 'Physics', 'Papers']) {
      await window.rillo.update({
        type: 'folder',
        folder: { id: crypto.randomUUID(), name, color: 'gold' },
      })
    }
    await window.rillo.update({ type: 'settings', settings: { appScale: 150 } })
  })
  await r.app.close()
  const file = r.path('data', 'Library Sync')
  const legacy = Buffer.from('opaque old connection')
  await writeFile(file, legacy)
  await r.start()
  await r.size(760, 540)
  expect((await r.page.evaluate(() => window.rillo.syncStatus())).phase).toBe('off')
  await expect(r.page.getByRole('dialog')).toHaveCount(0)
  await expect(r.page.locator('.toast')).toHaveCount(0)
  await expect(r.page.locator('.shelf-sidebar').getByText(/sync/i)).toHaveCount(0)
  await expect(r.button('Settings')).toBeInViewport({ ratio: 1 })
  const folders = r.page.locator('.folder-tab')
  await expect(folders.nth(1)).toBeInViewport({ ratio: 0.9 })
  await folders.last().scrollIntoViewIfNeeded()
  await expect(folders.last()).toBeInViewport({ ratio: 0.9 })
  await r.button('Settings').click()
  await r.button('Set Up Sync').click()
  await expect(r.button('Connect Koofr')).toBeEnabled()
  await expect(r.page.getByText(/Keychain|Sync paused|Unlock Sync/i)).toHaveCount(0)
  await r.button('Close').click()
  expect(await readFile(file)).toEqual(legacy)
})
