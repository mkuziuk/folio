// Production windows and the real Mac account are for empty hosted runners only.
import assert from 'node:assert/strict'
import { execFileSync, spawnSync } from 'node:child_process'
import { existsSync, mkdtempSync, readFileSync, readdirSync } from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'
import { setTimeout as pause } from 'node:timers/promises'
import { launch } from './reader.mjs'

const { env } = process
assert.equal(env.RUNNER_ENVIRONMENT, 'github-hosted')
assert.equal(env.GITHUB_ACTIONS, 'true')
assert.equal(process.platform, 'darwin')
const home = homedir()
const profile = join(home, 'Library/Application Support/Rillo Reader')
const device = join(profile, 'Library Sync.device')
const legacy = join(profile, 'Library Sync')
const helper = (app) => join(app, 'Contents/Resources/native/sync-profile')

function verifyQuiet(hasOldItem) {
  execFileSync(join(env.RUNNER_TEMP, 'observe'), ['--quiet'], { timeout: 5000 })
  // Query existence only. A 1.11.4 baseline creates one item in this VM.
  for (const service of ['Rillo', 'Electron']) {
    const { status } = spawnSync(
      '/usr/bin/security',
      ['find-generic-password', '-s', service + ' Safe Storage'],
      { stdio: 'ignore', timeout: 5000 },
    )
    assert.equal(status, hasOldItem && service === 'Rillo' ? 0 : 44, service + ' Safe Storage')
  }
}

async function choose({ app, page }, folder) {
  await app.evaluate(({ dialog }, folder) => {
    dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [folder] })
  }, folder)
  return page.evaluate(() => window.rillo.syncAction({ type: 'folder' }))
}

function checkSaved(installed, state, file, key, folder) {
  assert.equal(state.phase, 'ready', state.problem)
  assert(state.lastSync && !state.problem)
  if (state.sessionOnly) {
    // A hosted Mac without a Secure Enclave must not save any credentials.
    assert.equal(spawnSync(helper(installed), ['seal'], { input: 'test' }).status, 69)
    assert(!existsSync(file))
    return
  }
  const encrypted = readFileSync(file)
  assert(encrypted.length && !encrypted.includes(folder) && !encrypted.includes(key))
  return encrypted
}

export async function connectSync(reader, installed) {
  const { page } = reader
  const old = !existsSync(helper(installed))
  const folder = mkdtempSync(join(env.RUNNER_TEMP, 'Library sync '))
  assert.equal((await page.evaluate(() => window.rillo.syncStatus())).phase, 'off')
  verifyQuiet(false)
  const setup = await choose(reader, folder)
  assert.equal(setup.phase, 'ready', setup.problem)
  const key = await page.evaluate(() => window.rillo.syncRecoveryKey())
  let state = await page.evaluate(() => window.rillo.syncAction({ type: 'backedUp' }))
  // Keep the 1.11.4 bytes stable during a long update download.
  if (old)
    state = await page.evaluate(() =>
      window.rillo.syncAction({ type: 'interval', value: 'manual' }),
    )
  const file = old ? legacy : device
  const bytes = checkSaved(installed, state, file, key, folder)
  verifyQuiet(old)
  return { old, folder, key, file, bytes, destination: state.destination }
}

export async function verifySync(reader, installed, prior) {
  const { page } = reader
  const { old, folder, key, file, bytes, destination } = prior
  assert(existsSync(helper(installed)))
  assert(!existsSync(join(installed, 'Contents/Resources/native/keychain.node')))
  let state = await Promise.race([
    page.evaluate(() => window.rillo.syncStatus()),
    pause(8000, null, { ref: false }),
  ])
  assert(state, 'Sync startup blocked on system authorization')
  await pause(500)
  verifyQuiet(old)
  assert.equal(await page.getByText(/Sync paused|Unlock Sync|Keychain/).count(), 0)
  if (old || !bytes) {
    assert.equal(state.phase, 'off')
    assert(!existsSync(device))
    if (old) assert(readFileSync(file).equals(bytes))
    assert.equal((await choose(reader, folder)).phase, 'locked')
    state = await page.evaluate((key) => window.rillo.syncAction({ type: 'unlock', key }), key)
    console.log(
      old
        ? 'Reconnected the original folder with the test recovery key.'
        : 'Verified session-only sync on a virtual Mac.',
    )
  }
  assert(['ready', 'syncing'].includes(state.phase), state.problem)
  assert.equal(state.interval, 'auto')
  assert.equal(state.destination, destination)
  assert((await page.evaluate(() => window.rillo.syncRecoveryKey())) === key)
  const changes = () => readdirSync(join(folder, 'Rillo/changes')).length
  const before = changes()
  await page.evaluate(() =>
    window.rillo.update({
      type: 'folder',
      folder: { id: crypto.randomUUID(), name: 'Mathematics', color: 'gold' },
    }),
  )
  for (let i = 0; i < 60 && changes() <= before; i++) await pause(500)
  assert(changes() > before, 'Reopened reader did not sync the edit automatically')
  for (let i = 0; i < 40; i++) {
    state = await page.evaluate(() => window.rillo.syncStatus())
    if (state.phase !== 'syncing') break
    await pause(250)
  }
  checkSaved(installed, state, device, key, folder)
  verifyQuiet(old)
  await page.evaluate(() => window.rillo.syncAction({ type: 'disconnect' }))
  assert(!existsSync(device))
  if (old) assert(readFileSync(file).equals(bytes))
  verifyQuiet(old)
  console.log('Uploaded an edit automatically without a password prompt or new Keychain item.')
}

if (import.meta.main) {
  const installed = join(home, 'Applications/Rillo.app')
  const executable = join(installed, 'Contents/MacOS/Rillo')
  assert(!existsSync(profile))
  assert(existsSync(helper(installed)))
  const first = await launch(executable, home, true)
  let prior
  try {
    prior = await connectSync(first, installed)
  } finally {
    await first.app.close()
  }
  const next = await launch(executable, home, true)
  try {
    await verifySync(next, installed, prior)
  } finally {
    await next.app.close()
  }
}
