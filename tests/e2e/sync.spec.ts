import { mkdir, rename, readdir } from 'node:fs/promises'
import { test, expect } from './app'

test.use({ starterBooks: false })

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
  // Hidden profiles have no OS keychain. No cloud data is written until the key is saved.
  await expect(r.button('Show Recovery Key')).toBeVisible()
  expect(await readdir(r.path('Koofr'))).toEqual([])
  await r.button('Show Recovery Key').click()
  const key = await r.page.locator('.sync-value code').innerText()
  expect(key.length).toBe(43)
  await r.button('I’ve Saved It').click()
  await expect(r.page.locator('.sync-value')).toHaveCount(0)
  expect(JSON.stringify(await r.page.evaluate(() => window.rillo.syncStatus())).includes(key)).toBe(
    false,
  )
  await expect(r.button('Sync Now')).toBeVisible()
  await expect(r.page.locator('.sync-account').getByRole('status')).toContainText('Saved to folder')
  await expect(r.label('Sync schedule').locator('option:checked')).toHaveText('Adaptive')
  await r.label('Sync schedule').selectOption('manual')
  await expect(r.label('Sync schedule')).toHaveValue('manual')
  await r.button('Pause Sync').click()
  await expect(r.page.locator('.sync-account').getByRole('status')).toHaveText('Sync paused')
  await r.button('Resume').click()
  await expect(r.button('Sync Now')).toBeVisible()
  expect(await readdir(r.path('Koofr', 'Rillo', 'changes'))).toHaveLength(1)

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
  await expect(r.button('Request Approval')).toBeVisible()
  await r.button('Use recovery key').click()
  await r.label('Recovery key').fill('incorrect')
  await r.button('Unlock Library').click()
  await expect(r.page.locator('.sync-dialog [role=alert]')).toBeVisible()
  expect((await r.shelf()).books).toHaveLength(0)
  await r.label('Recovery key').fill(key)
  await r.button('Unlock Library').click()
  await expect(r.button('Sync Now')).toBeVisible()
  await r.button('Close').click()
  expect((await r.shelf()).books.map((b) => b.id)).toEqual([book.id])
  expect((await r.shelf()).books[0].favorite).toBe(true)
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
  await r.button('I’ve Saved It').click()
  await expect(r.button('Sync Now')).toBeVisible()
  await r.button('Disconnect…').click()
  await r.button('Disconnect').click()
  await expect(r.button('Connect Koofr')).toBeVisible()
  expect(await readdir(r.path('Cloud Drive', 'Rillo'))).toContain('library.rillo')
})

test('keeps the shelf usable until the reader explicitly unlocks Mac sync', async ({
  reader: r,
}) => {
  test.skip(process.platform !== 'darwin', 'macOS Keychain')
  await r.page.evaluate(async () => {
    for (const name of ['Math', 'Physics', 'Papers']) {
      await window.rillo.update({
        type: 'folder',
        folder: { id: crypto.randomUUID(), name, color: 'gold' },
      })
    }
    await window.rillo.update({ type: 'settings', settings: { appScale: 150 } })
  })
  await r.restart()
  await r.size(760, 540)
  // Only replace the IPC responses in the disposable, offscreen test app.
  // Never involve the machine’s real login Keychain.
  await r.app.evaluate(({ ipcMain, BrowserWindow }) => {
    const view = BrowserWindow.getAllWindows()[0].webContents
    const locked = { phase: 'paused', interval: 'auto', needsKeychain: true }
    let attempts = 0
    ipcMain.removeHandler('rillo:syncStatus')
    ipcMain.removeHandler('rillo:syncAction')
    ipcMain.handle('rillo:syncStatus', () => locked)
    ipcMain.handle('rillo:syncAction', async (_, action) => {
      if (action.type !== 'authorizeKeychain') throw Error('Unexpected sync request')
      attempts++
      view.send('rillo:sync-status', { ...locked, message: 'Waiting for Keychain access…' })
      await new Promise<void>((resolve) => ipcMain.once('test:answer', () => resolve()))
      const state =
        attempts === 1
          ? { ...locked, problem: 'Sync is still locked.' }
          : { phase: 'ready', provider: 'folder', interval: 'auto' }
      view.send('rillo:sync-status', state)
      return state
    })
    view.send('rillo:sync-status', locked)
  })
  const notice = r.button('Sync paused. Open Library Sync')
  await expect(notice).toBeInViewport({ ratio: 1 })
  await expect(r.button('Settings')).toBeInViewport({ ratio: 1 })
  const folders = r.page.locator('.folder-tab')
  await expect(folders.nth(1)).toBeInViewport({ ratio: 0.9 })
  await folders.last().scrollIntoViewIfNeeded()
  await expect(folders.last()).toBeInViewport({ ratio: 0.9 })
  await expect(r.page.getByRole('dialog')).toHaveCount(0)
  await r.button('Settings').click()
  await expect(r.page.getByText('Sync paused · Keychain access needed')).toBeVisible()
  await r.button('Manage Sync').click()
  const unlock = r.button('Unlock Sync')
  await expect(unlock).toBeEnabled()
  await r.page.keyboard.press('Escape')
  await notice.click()
  await expect(unlock).toBeEnabled()
  for (let i = 0; i < 2; i++) {
    await unlock.click()
    await expect(unlock).toBeDisabled()
    await expect(r.button('Disconnect…')).toBeDisabled()
    await r.app.evaluate(({ ipcMain }) => ipcMain.emit('test:answer'))
    if (i === 0) {
      await expect(r.page.locator('.sync-dialog [role=alert]')).toHaveText('Sync is still locked.')
      await expect(unlock).toBeEnabled()
    }
  }
  await expect(r.button('Sync Now')).toBeVisible()
  await expect(notice).toHaveCount(0)
})
