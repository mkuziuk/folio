// Production settings, native windows and a real installation. Never run on
// a personal desktop. The separate hidden update-mac.mjs covers rollback.
import assert from 'node:assert/strict'
import { execFileSync, spawnSync } from 'node:child_process'
import { existsSync, readFileSync, readdirSync, realpathSync } from 'node:fs'
import { homedir, tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { setTimeout as pause } from 'node:timers/promises'
import { button, launch, prepare, seed, status, verify } from './reader.mjs'
import { connectSync, verifySync } from './sync-mac.mjs'

const { env } = process
assert.equal(env.RUNNER_ENVIRONMENT, 'github-hosted')
assert.equal(env.GITHUB_ACTIONS, 'true')
assert.equal(process.platform, 'darwin')
assert.equal(process.arch, 'arm64')
const home = homedir()
const profile = join(home, 'Library/Application Support/Rillo Reader')
assert(!existsSync(profile))
assert(['published', 'candidate', 'previous-to-checkout'].includes(env.RILLO_TEST_UPGRADE))
const checkout = env.RILLO_TEST_UPGRADE === 'previous-to-checkout'
const run = (binary, ...args) =>
  execFileSync(binary, args, { encoding: 'utf8', timeout: 90000 }).trim()
const candidates = ['/Applications', join(home, 'Applications')]
  .map((dir) => join(dir, 'Rillo.app'))
  .filter(existsSync)
assert.equal(candidates.length, 1)
const [installed] = candidates
const applications = dirname(installed)
const executable = () => {
  const name = run(
    '/usr/bin/plutil',
    '-extract',
    'CFBundleExecutable',
    'raw',
    join(installed, 'Contents/Info.plist'),
  )
  assert.equal(name, 'Rillo')
  return join(installed, 'Contents/MacOS', name)
}
const observer = join(env.RUNNER_TEMP, 'observe')
const version = () =>
  run(
    '/usr/bin/plutil',
    '-extract',
    'CFBundleShortVersionString',
    'raw',
    join(installed, 'Contents/Info.plist'),
  )
assert.match(env.RILLO_BASE_VERSION, /^\d+\.\d+\.\d+$/)
assert.equal(version(), env.RILLO_BASE_VERSION)
assert.equal(spawnSync('/usr/bin/pgrep', ['-x', 'Rillo']).status, 1)
run('swiftc', 'tests/fixtures/updates/observe-mac.swift', '-o', observer)
const { app, page, state } = await launch(executable(), home, true)
const old = app.process()
let closed = false
app.once('close', () => {
  closed = true
})
try {
  assert.equal(state.current, env.RILLO_BASE_VERSION)
  assert.equal(state.kind, 'mac')
  assert.equal(await app.evaluate(({ app }) => app.getPath('userData')), profile)
  const before = await seed(page)
  const connection = await connectSync({ app, page }, installed)
  let target
  if (checkout) {
    target = JSON.parse(readFileSync('package.json', 'utf8')).version
    assert.notEqual(target, state.current)
    await app.close()
    execFileSync('./scripts/install-mac.sh', ['--replace'], {
      stdio: 'inherit',
      timeout: 15 * 60 * 1000,
    })
    assert.equal(version(), target)
    assert.equal(executable(), join(installed, 'Contents/MacOS/Rillo'))
    run('/usr/bin/codesign', '--verify', '--deep', '--strict', installed)
    console.log('Verified source installation', installed, state.current, '->', target)
  } else {
    target = await automaticUpgrade()
  }
  const next = await launch(executable(), home, true)
  try {
    assert.equal(await next.app.evaluate(({ app }) => app.getPath('userData')), profile)
    await verifySync(next, installed, connection)
    await verify(next.page, before, target, 'mac')
    if (!checkout) {
      const again = await next.page.evaluate(() => window.rillo.updateApp('check'))
      assert.equal(again.phase, 'current', again.detail)
    }
  } finally {
    await next.app.close()
  }
} finally {
  if (!closed) await app.close()
}

async function automaticUpgrade() {
  const target = await prepare(page, 'mac')
  assert.notEqual(target, state.current)
  assert.equal(version(), state.current)
  await button(page, 'Install and Restart').click()
  for (let i = 0; i < 900 && !closed; i++) {
    await pause(100)
    const s = await status(page).catch(() => undefined)
    if (s?.phase === 'error') throw Error(s.detail)
  }
  assert(closed, 'The reader never exited after the handoff')
  // The Electron connection can close slightly before Node observes exit.
  for (let i = 0; i < 100 && old.exitCode === null; i++) await pause(100)
  assert.equal(old.exitCode, 0)
  const ready = () =>
    version() === target && !readdirSync(applications).some((n) => n.startsWith('.rillo-install-'))
  for (let i = 0; i < 200 && !ready(); i++) await pause(500)
  assert(ready(), 'The installed reader did not confirm startup')
  assert(!readdirSync(tmpdir()).some((n) => n.startsWith('Rillo-update-')))
  run('/usr/bin/codesign', '--verify', '--deep', '--strict', installed)
  const pid = Number(run(observer, installed))
  assert(pid > 1 && pid !== old.pid)
  assert(
    run('/usr/sbin/lsof', '-Fn', '-p', String(pid))
      .split('\n')
      .includes('n' + realpathSync(join(profile, 'Rillo.sqlite3'))),
  )
  // Inspect the actual first launch as well as the later Playwright run.
  // The library window can be ready before a native password dialog appears.
  await pause(2500)
  run(observer, '--quiet')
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
  return target
}
