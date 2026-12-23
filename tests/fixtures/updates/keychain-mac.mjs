// Exercise the real packaged Mac encryptor on an empty, disposable desktop.
// Personal machines use the offscreen suite with an in-memory provider.
import assert from 'node:assert/strict'
import { existsSync, mkdtempSync, readdirSync } from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'
import { setTimeout as pause } from 'node:timers/promises'
import { launch } from './reader.mjs'

const { env } = process
assert.equal(env.RUNNER_ENVIRONMENT, 'github-hosted')
assert.equal(env.GITHUB_ACTIONS, 'true')
assert.equal(process.platform, 'darwin')
const home = homedir()
const executable = join(home, 'Applications/Rillo.app/Contents/MacOS/Rillo')
const profile = join(home, 'Library/Application Support/Rillo Reader')
assert(!existsSync(profile))
const folder = mkdtempSync(join(env.RUNNER_TEMP, 'Quiet sync '))
const changes = join(folder, 'Rillo/changes')

const first = await launch(executable, home, true)
try {
  assert.equal((await first.page.evaluate(() => window.rillo.syncStatus())).phase, 'off')
  await first.app.evaluate(({ dialog }, folder) => {
    dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [folder] })
  }, folder)
  const saved = await first.page.evaluate(async () => {
    await window.rillo.syncAction({ type: 'folder' })
    return window.rillo.syncAction({ type: 'backedUp' })
  })
  assert.equal(saved.phase, 'ready')
  assert(!saved.sessionOnly && !saved.problem && saved.lastSync)
  assert(existsSync(join(profile, 'Library Sync')))
} finally {
  await first.app.close()
}

const next = await launch(executable, home, true)
try {
  const restored = await Promise.race([
    next.page.evaluate(() => window.rillo.syncStatus()),
    pause(8000, null, { ref: false }),
  ])
  assert(restored, 'An already authorized launch blocked on the Keychain')
  assert.equal(restored.interval, 'auto')
  assert(!restored.needsKeychain && !restored.problem)
  assert(['ready', 'syncing'].includes(restored.phase))
  const before = readdirSync(changes).length
  await next.page.evaluate(() =>
    window.rillo.update({
      type: 'folder',
      folder: { id: crypto.randomUUID(), name: 'Mathematics', color: 'gold' },
    }),
  )
  for (let i = 0; i < 40 && readdirSync(changes).length <= before; i++) await pause(500)
  assert(
    readdirSync(changes).length > before,
    'Reopened reader did not sync the edit automatically',
  )
  console.log('The authorized Mac reopened and uploaded an edit without manual sync.')
} finally {
  await next.app.close()
}
