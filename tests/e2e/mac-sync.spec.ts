import { execFileSync, spawnSync } from 'node:child_process'
import { copyFile, mkdir, readFile, readdir, realpath, stat, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { test, expect } from './app'

test.use({ starterBooks: false })
test.skip(process.platform !== 'darwin', 'Mac sync profiles')

test('reopens a protected connection across signatures and uploads an edit automatically', async ({
  reader: r,
}) => {
  const helper = await r.app.evaluate(({ app }) =>
    app.isPackaged ? process.resourcesPath : app.getAppPath() + '/dist',
  )
  const tool = join(helper, 'native/sync-profile')
  const folder = r.path('Cloud Drive')
  const device = r.path('data', 'Library Sync.device')
  const legacy = r.path('data', 'Library Sync')
  const status = () => r.page.evaluate(() => window.rillo.syncStatus())
  await mkdir(folder)
  const destination = join(await realpath(folder), 'Rillo')
  await r.picker([folder])
  const setup = await r.page.evaluate(() => window.rillo.syncAction({ type: 'folder' }))
  expect(setup.phase).toBe('ready')
  const key = await r.page.evaluate(() => window.rillo.syncRecoveryKey())
  const saved = await r.page.evaluate(() => window.rillo.syncAction({ type: 'backedUp' }))
  expect(saved.lastSync).toBeTruthy()
  await r.app.close()
  await writeFile(legacy, 'older encrypted connection')
  if (saved.sessionOnly) {
    // Only a VM without a Secure Enclave may omit persistent storage.
    expect(spawnSync(tool, ['seal'], { input: 'test' }).status).toBe(69)
    await expect(stat(device)).rejects.toHaveProperty('code', 'ENOENT')
  } else {
    const encrypted = await readFile(device)
    expect(encrypted.includes(key) || encrypted.includes(destination)).toBe(false)
    expect((await stat(device)).mode & 0o777).toBe(0o600)
    // Sign a disposable helper independently. It must open the original
    // envelope and the installed reader must then accept its replacement.
    const other = r.path('next-build')
    await copyFile(tool, other)
    execFileSync('/usr/bin/codesign', ['-fs', '-', '-i', 'app.rillo.test-next', other], {
      stdio: 'pipe',
    })
    const transfer = (action: string, input: Buffer) => {
      const result = spawnSync(other, [action], { input, timeout: 8000 })
      expect(result.status).toBe(0)
      expect(result.stderr.length).toBe(0)
      return result.stdout
    }
    const updated = transfer('seal', transfer('open', encrypted))
    expect(updated.equals(encrypted) || updated.includes(key)).toBe(false)
    await writeFile(device, updated)
  }
  await r.start()
  await expect(r.page.getByRole('dialog')).toHaveCount(0)
  if (saved.sessionOnly) {
    expect((await status()).phase).toBe('off')
    await r.picker([folder])
    await r.page.evaluate(() => window.rillo.syncAction({ type: 'folder' }))
    await r.page.evaluate((key) => window.rillo.syncAction({ type: 'unlock', key }), key)
  }
  await expect.poll(status).toMatchObject({
    phase: 'ready',
    interval: 'auto',
    destination,
    sessionOnly: saved.sessionOnly,
  })
  expect((await r.page.evaluate(() => window.rillo.syncRecoveryKey())) === key).toBe(true)
  const changes = async () => (await readdir(join(folder, 'Rillo', 'changes'))).length
  const before = await changes()
  await r.page.evaluate(() =>
    window.rillo.update({
      type: 'folder',
      folder: { id: crypto.randomUUID(), name: 'Analysis', color: 'gold' },
    }),
  )
  await expect.poll(changes, { timeout: 25000 }).toBeGreaterThan(before)
  await r.page.evaluate(() => window.rillo.syncAction({ type: 'disconnect' }))
  await expect(stat(device)).rejects.toHaveProperty('code', 'ENOENT')
  expect(await readFile(legacy, 'utf8')).toBe('older encrypted connection')
})
