// Production settings, native windows and a real installation. Never run on
// a personal desktop. The separate hidden update-mac.mjs covers rollback.
import assert from 'node:assert/strict'
import { execFileSync, spawnSync } from 'node:child_process'
import { existsSync, readdirSync, realpathSync } from 'node:fs'
import { homedir, tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { setTimeout as pause } from 'node:timers/promises'
import { button, launch, prepare, seed, status, verify } from './reader.mjs'

const { env } = process
assert.equal(env.RUNNER_ENVIRONMENT, 'github-hosted')
assert.equal(env.GITHUB_ACTIONS, 'true')
assert.equal(process.platform, 'darwin')
assert.equal(process.arch, process.argv[2])
const home = homedir()
const profile = join(home, 'Library/Application Support/Folio Reader')
assert(!existsSync(profile))
const run = (binary, ...args) =>
  execFileSync(binary, args, { encoding: 'utf8', timeout: 90000 }).trim()
const candidates = ['/Applications/Folio.app', join(home, 'Applications/Folio.app')].filter(
  existsSync,
)
assert.equal(candidates.length, 1)
const [installed] = candidates
const applications = dirname(installed)
const executable = join(installed, 'Contents/MacOS/Folio')
const observer = join(env.RUNNER_TEMP, 'observe')
const version = () =>
  run(
    '/usr/bin/plutil',
    '-extract',
    'CFBundleShortVersionString',
    'raw',
    join(installed, 'Contents/Info.plist'),
  )
assert(['1.3.0', '1.4.1'].includes(env.FOLIO_BASE_VERSION))
assert.equal(version(), env.FOLIO_BASE_VERSION)
assert.equal(spawnSync('/usr/bin/pgrep', ['-x', 'Folio']).status, 1)
run('swiftc', 'tests/fixtures/updates/observe-mac.swift', '-o', observer)
const { app, page, state } = await launch(executable, home, true)
const old = app.process()
let closed = false
app.once('close', () => {
  closed = true
})
try {
  assert.equal(state.current, env.FOLIO_BASE_VERSION)
  assert.equal(state.kind, 'mac')
  assert.equal(await app.evaluate(({ app }) => app.getPath('userData')), profile)
  const before = await seed(page)
  const target = await prepare(page, 'mac')
  assert.notEqual(target, state.current)
  assert.equal(version(), state.current)
  await button(page, 'Install and Restart').click()
  for (let i = 0; i < 900 && !closed; i++) {
    await pause(100)
    const s = await status(page).catch(() => undefined)
    if (s?.phase === 'error') throw Error(s.detail)
  }
  assert(closed, 'Folio never exited after the handoff')
  // The Electron connection can close slightly before Node observes exit.
  for (let i = 0; i < 100 && old.exitCode === null; i++) await pause(100)
  assert.equal(old.exitCode, 0)
  const ready = () =>
    version() === target && !readdirSync(applications).some((n) => n.startsWith('.folio-install-'))
  for (let i = 0; i < 200 && !ready(); i++) await pause(500)
  assert(ready(), 'The installed reader did not confirm startup')
  assert(!readdirSync(tmpdir()).some((n) => n.startsWith('Folio-update-')))
  run('/usr/bin/codesign', '--verify', '--deep', '--strict', installed)
  const pid = Number(run(observer, installed))
  assert(pid > 1 && pid !== old.pid)
  assert(
    run('/usr/sbin/lsof', '-Fn', '-p', String(pid))
      .split('\n')
      .includes('n' + realpathSync(join(profile, 'Folio.sqlite3'))),
  )
  console.log(
    'Confirmed automatic restart of',
    installed,
    old.pid,
    '->',
    pid,
    'running',
    target,
    'with the same database open',
  )
  assert.equal(Number(run(observer, installed, '--quit')), pid)
  const next = await launch(executable, home, true)
  try {
    await verify(next.page, before, target, 'mac')
    const again = await next.page.evaluate(() => window.folio.updateApp('check'))
    assert.equal(again.phase, 'current', again.detail)
  } finally {
    await next.app.close()
  }
} finally {
  if (!closed) await app.close()
}
