// Only run on a disposable Linux desktop inside the GitHub-hosted X server.
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { spawnSync } from 'node:child_process'
import {
  copyFileSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  readlinkSync,
  statSync,
} from 'node:fs'
import { join } from 'node:path'
import { setTimeout as pause } from 'node:timers/promises'
import { extractFile } from '@electron/asar'
import { build } from 'esbuild'
import { button, prepare, status } from './reader.mjs'

const read = (file) => readFileSync(file, 'utf8')
const hash = (file) => createHash('sha256').update(readFileSync(file)).digest('hex')

function link(path) {
  try {
    return readlinkSync(path)
  } catch (error) {
    // The old process exits and the new one opens its files during observation.
    if (error.code !== 'ENOENT' && error.code !== 'ESRCH') throw error
  }
}

// The replacement has no Playwright connection. Locate the owner of this
// disposable profile, then verify both its executable and live database.
async function observeLinuxRestart(profile, folder, previousPID, version) {
  const executable = join(folder, 'Rillo')
  const database = join(profile, 'Rillo.sqlite3')
  const owner = () => {
    for (const id of readdirSync('/proc')) {
      if (!/^\d+$/.test(id) || Number(id) === previousPID) continue
      try {
        if (link('/proc/' + id + '/exe') !== executable) continue
        const fd = '/proc/' + id + '/fd'
        if (readdirSync(fd).some((entry) => link(join(fd, entry)) === database)) return Number(id)
      } catch (error) {
        if (!['ENOENT', 'ESRCH', 'EACCES', 'EPERM'].includes(error.code)) throw error
      }
    }
  }
  let pid
  for (let i = 0; i < 300 && !pid; i++) {
    await pause(100)
    pid = owner()
  }
  if (!pid) {
    console.error('Profile', profile, readdirSync(profile))
    const log = join(profile, 'restart.log')
    if (existsSync(log)) console.error(read(log).slice(-2000))
  }
  assert(pid, 'The replacement reader did not open the original library')
  const pkg = extractFile(join(folder, 'resources/app.asar'), 'package.json')
  assert.equal(JSON.parse(pkg.toString()).version, version)
  assert.equal(owner(), pid)
  console.log(
    'Confirmed automatic restart of',
    executable,
    previousPID,
    '->',
    pid,
    'version',
    version,
  )
  // Stop only this verified test process, then reopen under Playwright to
  // check every saved byte and the new updater's current-version response.
  process.kill(pid, 'SIGTERM')
  for (let i = 0; i < 150 && link('/proc/' + pid + '/exe') === executable; i++) await pause(100)
  assert.notEqual(link('/proc/' + pid + '/exe'), executable)
}

// Before publication, test the checkout's native install and relaunch with
// this job's own builds. No network or changes to release verification here.
async function rehearse(app, home, file, release) {
  const lib = join(home, 'linux.cjs')
  await build({
    entryPoints: ['src/main/updates/linux.ts'],
    bundle: true,
    format: 'cjs',
    platform: 'node',
    outfile: lib,
  })
  console.log('Rehearsing local Linux installation and restart', release.name, release.version)
  await app.evaluate(
    async (_, { lib, file, release }) => {
      const { installLinux, relaunchLinux } = process.mainModule.require(lib)
      await installLinux(file, process.execPath, release)
      await relaunchLinux(process.execPath, [])
    },
    { lib, file, release },
  )
  console.log('Scheduled restart with the installed application')
}

export async function updateLinux({ app, page, kind, folder, home, name, local, reference }) {
  assert.equal(process.env.RUNNER_ENVIRONMENT, 'github-hosted')
  assert.equal(process.env.GITHUB_ACTIONS, 'true')
  assert.equal(process.platform, 'linux')
  const profile = join(home, 'Rillo Reader')
  const updates = join(profile, 'Updates')
  const version = local ? JSON.parse(read('package.json')).version : await prepare(page, kind)
  assert.notEqual(version, process.env.RILLO_BASE_VERSION)
  let release
  if (local) {
    const source = join(local, name)
    release = {
      version,
      name,
      hash: hash(source),
      size: statSync(source).size,
      commit: process.env.GITHUB_SHA,
    }
    mkdirSync(updates, { recursive: true })
    const stage = mkdtempSync(join(updates, 'Rillo ' + version + '-'))
    copyFileSync(source, join(stage, name))
  }
  assert.deepEqual(readdirSync(join(home, 'Downloads')), [])
  const entries = readdirSync(updates)
  assert.equal(entries.length, 1)
  const stage = join(updates, entries[0])
  assert.deepEqual(readdirSync(stage), [name])
  const file = join(stage, name)
  if (local) assert.equal(hash(file), release.hash)
  if (reference) assert.equal(hash(file), hash(reference))
  const child = app.process()
  // Linux can carry the test harness's extra pipes into the replacement.
  // Release our ends only after the original process has actually exited.
  // Otherwise Playwright waits for the new reader to quit before returning
  // from close(), while this test is trying to observe it running.
  child.once('exit', () => {
    for (const stream of child.stdio) stream?.destroy()
  })
  const helper =
    folder === '/opt/rillo'
      ? '/opt/rillo/update-deb.sh'
      : folder === '/opt/rillo-reader'
        ? '/opt/rillo-reader/update.py'
        : undefined
  const expected = helper ? ['--disable-internal-agent', helper, file, hash(file)] : null
  if (folder === '/opt/rillo') expected.push(version)
  const marker = join(profile, 'authorized.json')
  const timeout = setTimeout(() => {
    console.error('Timeout installing', name, 'in', folder, 'from PID', child.pid)
    const log = join(profile, 'restart.log')
    if (existsSync(log)) console.error(read(log).slice(-2000))
    spawnSync('ps', ['-eo', 'pid,ppid,stat,etime,comm', '--sort=pid'], { stdio: 'inherit' })
    process.exit(1)
  }, 100000)
  timeout.unref()
  // There is no interactive PolicyKit agent on Xvfb. Exercise cancellation
  // in the public UI before accepting exactly one expected installation.
  // The actual installed helper still stages, verifies and installs the file.
  await app.evaluate(
    (_, { expected, marker, cancel, log }) => {
      const cp = process.getBuiltinModule('child_process')
      const fs = process.getBuiltinModule('fs')
      const execFile = cp.execFile
      const spawn = cp.spawn
      cp.spawn = (command, args, options) => {
        if (command !== '/bin/sh' || args[2] !== 'rillo-restart')
          return spawn(command, args, options)
        const fd = fs.openSync(log, 'w')
        try {
          return spawn(command, args, { ...options, stdio: ['ignore', 'ignore', fd] })
        } finally {
          fs.closeSync(fd)
        }
      }
      cp.execFile = (command, args, ...rest) => {
        if (command !== '/usr/bin/pkexec') return execFile(command, args, ...rest)
        if (!expected || JSON.stringify(args) !== JSON.stringify(expected))
          throw Error('Unexpected request for installation privileges')
        if (cancel) {
          cancel = false
          return execFile('/bin/sh', ['-c', 'exit 126'], ...rest)
        }
        fs.writeFileSync(marker, JSON.stringify(args), { flag: 'wx' })
        return execFile('/usr/bin/sudo', ['-n', '--', ...expected.slice(1)], ...rest)
      }
    },
    { expected, marker, cancel: !local && !!expected, log: join(profile, 'restart.log') },
  )
  let closing
  if (local) {
    await rehearse(app, home, file, release)
    closing = app.close()
  } else {
    if (expected) {
      await button(page, 'Install and Restart').click()
      await page.getByText('Installation canceled.', { exact: false }).waitFor()
      assert.equal((await status(page)).phase, 'ready')
      assert.equal(hash(file), expected[3])
      assert(!existsSync(marker))
      console.log('Canceled authorization and retained the verified download.')
    }
    await button(page, 'Install and Restart').click()
  }
  for (let i = 0; i < 1200 && child.exitCode === null; i++) {
    await pause(100)
    if (!local && !page.isClosed()) {
      const current = await status(page).catch(() => undefined)
      if (current?.phase === 'error' || (current?.phase === 'ready' && current.detail))
        throw Error(current.detail)
    }
  }
  assert.equal(child.exitCode, 0, 'Previous Linux reader did not exit normally')
  if (expected) assert.deepEqual(JSON.parse(read(marker)), expected)
  else assert(!existsSync(marker))
  if (!local) assert(!existsSync(file), 'Left a completed update in the library')
  await observeLinuxRestart(profile, folder, child.pid, version)
  await closing
  clearTimeout(timeout)
  return version
}
