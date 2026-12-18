// Installs and removes real packages. Only use fresh GitHub-hosted machines.
import assert from 'node:assert/strict'
import { execFileSync, spawn, spawnSync } from 'node:child_process'
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  statSync,
  writeFileSync,
} from 'node:fs'
import { once } from 'node:events'
import { basename, join, resolve } from 'node:path'
import { setTimeout as pause } from 'node:timers/promises'
import { button, launch, prepare, seed, status, verify } from './reader.mjs'

const { arch, platform, env } = process
assert.equal(env.RUNNER_ENVIRONMENT, 'github-hosted')
assert.equal(env.GITHUB_ACTIONS, 'true')
assert.equal(arch, process.argv[2])
assert(['win32', 'linux'].includes(platform))
const win = platform === 'win32'
const work = mkdtempSync(join(env.RUNNER_TEMP, 'Folio upgrades '))
const program = win ? 'Folio.exe' : 'Folio'
const installed = win ? join(env.LOCALAPPDATA, 'Programs', 'Folio') : '/opt/folio'
const base = win ? 'Folio-Windows-' + arch : 'Folio-Linux-' + arch
const setup = base + (win ? '-Setup.exe' : '.deb')
const archive = base + (win ? '.zip' : '.tar.gz')
const run = (binary, ...args) => execFileSync(binary, args, { stdio: 'inherit', timeout: 240000 })
const read = (file) => readFileSync(file, 'utf8')
// Prevent a hidden desktop dialog or a shell inheriting the automation
// pipes from leaving the runner without a useful diagnostic.
if (win) {
  setTimeout(() => {
    console.error('Timed out waiting for the Windows handoff')
    spawnSync(
      'pwsh',
      [
        '-NoProfile',
        '-Command',
        "Get-Process -Name 'Folio*','smartscreen','explorer','OpenWith' -ErrorAction SilentlyContinue | Select-Object Name,Id,MainWindowTitle | Format-Table",
      ],
      { stdio: 'inherit', timeout: 15000 },
    )
    const log = join(work, 'setup', 'handoff.json.log')
    if (existsSync(log)) console.log(read(log).slice(-2000))
    process.exit(1)
  }, 300000).unref()
}
const silent = (file) => run(file, '/VERYSILENT', '/SUPPRESSMSGBOXES', '/NORESTART', '/SP-')
const apt = (file) => run('sudo', 'apt-get', 'install', '-y', '--no-install-recommends', file)
const files = resolve('release/files')

function checkInstall(version) {
  if (win) {
    const exe = join(installed, program)
    assert(existsSync(join(installed, 'unins000.exe')))
    const result = execFileSync(
      'pwsh',
      [
        '-NoProfile',
        '-Command',
        '(Get-Item -LiteralPath $env:FOLIO_EXE).VersionInfo.ProductVersion',
      ],
      { env: { ...env, FOLIO_EXE: exe }, encoding: 'utf8' },
    )
    assert.equal(result.trim(), version)
  } else {
    assert.equal(
      execFileSync('dpkg-query', ['-W', '-f=${Version}', 'folio-reader'], { encoding: 'utf8' }),
      version,
    )
    checkSandbox(installed)
  }
}

function checkSandbox(folder) {
  const helper = statSync(join(folder, 'chrome-sandbox'))
  assert.equal(helper.mode & 0o7777, 0o4755)
  assert.equal(helper.uid, 0)
  assert.equal(helper.gid, 0)
}

const needsInstall =
  !win &&
  spawnSync('unshare', ['--user', '--map-root-user', '--pid', '--fork', 'true']).status !== 0
function unpack(file, label) {
  const destination = join(work, label)
  mkdirSync(destination)
  run(win ? 'tar.exe' : 'tar', '-xf', file, '-C', destination)
  const folder = join(destination, 'Folio')
  assert(existsSync(join(folder, 'INSTALL.txt')))
  if (!needsInstall) return folder
  run('sudo', join(folder, 'install.sh'))
  checkSandbox('/opt/folio-reader')
  return '/opt/folio-reader'
}

async function update(folder, kind) {
  const portable = kind === 'zip' || kind === 'tar'
  const home = join(work, kind)
  const { app, page, state } = await launch(join(folder, program), home, true)
  // Playwright releases its process dispatcher as soon as the reader quits.
  const child = app.process()
  let closed = false
  app.on('close', () => {
    closed = true
  })
  try {
    assert.equal(state.current, env.FOLIO_BASE_VERSION)
    assert.equal(state.kind, kind)
    const before = await seed(page)
    const version = await prepare(page, kind)
    const downloads = join(home, 'Downloads')
    const dirs = readdirSync(downloads)
    assert.equal(dirs.length, 1)
    const file = join(downloads, dirs[0], portable ? archive : setup)
    assert.deepEqual(readdirSync(join(downloads, dirs[0])), [basename(file)])
    if (win) assert.match(read(file + ':Zone.Identifier'), /ZoneId=3/)
    // Keep the native Windows security prompt out of unattended CI. At the
    // shell boundary, launch this exact marked file in Inno's silent mode.
    // Report success to Folio only when the installer process has started.
    const marker = join(home, 'handoff.json')
    await app.evaluate(
      ({ shell }, { marker, file }) => {
        const fs = process.getBuiltinModule('fs')
        const record = (action, path) => fs.writeFileSync(marker, JSON.stringify({ action, path }))
        const open = shell.openPath.bind(shell)
        const reveal = shell.showItemInFolder.bind(shell)
        shell.openPath = async (path) => {
          if (path !== file) throw new Error('Unexpected installer path')
          record('open', path)
          if (process.platform !== 'win32') return open(path)
          // The independent test host owns the installer handle so that
          // process exit and its code remain observable after Folio quits.
          for (let n = 0; n < 600; n++) {
            if (fs.existsSync(marker + '.started')) return ''
            await new Promise((resolve) => setTimeout(resolve, 100))
          }
          return 'Setup failed to launch.'
        }
        shell.showItemInFolder = (path) => {
          record('reveal', path)
          reveal(path)
        }
      },
      { marker, file },
    )
    const action = portable ? 'Show in Folder' : win ? 'Open Setup and Quit' : 'Open Installer'
    console.log('Requesting', action)
    await button(page, action).click({ timeout: 60000 })
    for (let n = 0; n < 300 && !existsSync(marker); n++) await pause(100)
    assert.deepEqual(JSON.parse(read(marker)), {
      action: portable ? 'reveal' : 'open',
      path: file,
    })
    console.log(action, file)
    if (kind === 'setup') {
      const installer = spawn(
        file,
        ['/LOG=' + marker + '.log', '/VERYSILENT', '/SUPPRESSMSGBOXES', '/NORESTART', '/SP-'],
        { stdio: 'ignore' },
      )
      await once(installer, 'spawn')
      const exit = once(installer, 'exit')
      console.log('Started Setup PID', installer.pid)
      writeFileSync(marker + '.started', String(installer.pid))
      if (!closed) await app.waitForEvent('close', { timeout: 60000 })
      for (let n = 0; n < 100 && child.exitCode === null; n++) await pause(100)
      assert.equal(child.exitCode, 0)
      console.log('Folio exited normally')
      const [code] = await exit
      if (code !== 0 && existsSync(marker + '.log')) console.log(read(marker + '.log').slice(-2000))
      assert.equal(code, 0, 'Setup did not complete successfully')
      console.log('Setup exited normally')
      assert.match(read(file + ':Zone.Identifier'), /ZoneId=3/)
    } else {
      for (let n = 0; n < 200 && (await status(page)).phase === 'installing'; n++) await pause(100)
      assert.equal((await status(page)).phase, 'ready')
      console.log('After handoff', (await status(page)).detail ?? 'ready')
      if (kind === 'deb') {
        for (let n = 0; n < 100 && !existsSync(env.FOLIO_TEST_OPEN); n++) await pause(100)
        assert.equal(read(env.FOLIO_TEST_OPEN).trim(), file, 'Wrong file received by desktop')
        console.log('Desktop received', file)
      }
      assert(!closed)
    }
    return { before, version, file }
  } finally {
    if (!closed) {
      console.log('Closing previous', kind, child.pid)
      await app.close()
    }
  }
}

async function confirm(folder, kind, { before, version }) {
  const { app, page } = await launch(join(folder, program), join(work, kind))
  try {
    await verify(page, before, version, kind)
  } finally {
    await app.close()
  }
}

assert(!existsSync(installed))
if (win) silent(join(files, setup))
else apt(join(files, setup))
checkInstall(env.FOLIO_BASE_VERSION)
const kind = win ? 'setup' : 'deb'
const result = await update(installed, kind)
if (!win) apt(result.file)
checkInstall(result.version)
await confirm(installed, kind, result)
console.log('Removing verified installed package')
if (win) silent(join(installed, 'unins000.exe'))
else run('sudo', 'apt-get', 'remove', '-y', 'folio-reader')
assert(!existsSync(join(installed, program)))

const format = win ? 'zip' : 'tar'
console.log('Testing portable archive', archive)
const old = unpack(join(files, archive), 'Previous')
const portable = await update(old, format)
if (needsInstall) run('sudo', join(old, 'uninstall.sh'))
const next = unpack(portable.file, 'New')
await confirm(next, format, portable)
if (needsInstall) run('sudo', join(next, 'uninstall.sh'))
console.log('Native and archive upgrades passed on', platform, arch)
