// Installs and removes real packages. Only use fresh GitHub-hosted machines.
import assert from 'node:assert/strict'
import { execFileSync, spawnSync } from 'node:child_process'
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  statSync,
  writeFileSync,
} from 'node:fs'
import { createHash } from 'node:crypto'
import { basename, join, resolve } from 'node:path'
import { setTimeout as pause } from 'node:timers/promises'
import { button, launch, prepare, seed, status, verify } from './reader.mjs'
import { importProfile } from '../../../scripts/import-profile.mjs'

const { arch, platform, env } = process
assert.equal(env.RUNNER_ENVIRONMENT, 'github-hosted')
assert.equal(env.GITHUB_ACTIONS, 'true')
assert.equal(arch, process.argv[2])
assert(['win32', 'linux'].includes(platform))
const win = platform === 'win32'
const step = win ? process.argv[3] : 'all'
if (win) assert(['baseline', 'handoff', 'install', 'verify', 'archive'].includes(step))
const work = win
  ? join(env.RUNNER_TEMP, 'Rillo upgrades ' + env.GITHUB_RUN_ID)
  : mkdtempSync(join(env.RUNNER_TEMP, 'Rillo upgrades '))
const receipt = join(work, 'download.json')
const hash = (file) => createHash('sha256').update(readFileSync(file)).digest('hex')
const previous = env.RILLO_BASE_VERSION === '1.11.2'
const priorName = previous ? 'Folio' : 'Rillo'
const executable = (name) => (win ? name + '.exe' : name)
const installation = (name) =>
  win ? join(env.LOCALAPPDATA, 'Programs', name) : '/opt/' + name.toLowerCase()
const program = executable('Rillo')
const installed = installation('Rillo')
const baseline = installation(priorName)
const base = win ? 'Rillo-Windows-' + arch : 'Rillo-Linux-' + arch
const setup = base + (win ? '-Setup.exe' : '.deb')
const archive = base + (win ? '.zip' : '.tar.gz')
const run = (binary, ...args) => execFileSync(binary, args, { stdio: 'inherit', timeout: 240000 })
const read = (file) => readFileSync(file, 'utf8')
// Prevent a hidden desktop dialog or a shell inheriting the automation
// pipes from leaving the runner without a useful diagnostic.
if (win) {
  setTimeout(() => {
    console.error('Timed out waiting for Windows step', step)
    spawnSync(
      'pwsh',
      [
        '-NoProfile',
        '-Command',
        "Get-Process -Name 'Rillo*','smartscreen','explorer','OpenWith' -ErrorAction SilentlyContinue | Select-Object Name,Id,MainWindowTitle | Format-Table",
      ],
      { stdio: 'inherit', timeout: 15000 },
    )
    process.exit(1)
  }, 300000).unref()
}
const silent = (file, ...extra) =>
  run(file, '/VERYSILENT', '/SUPPRESSMSGBOXES', '/NORESTART', '/SP-', ...extra)
const apt = (file) => run('sudo', 'apt-get', 'install', '-y', '--no-install-recommends', file)
const files = resolve('release/files')
const localUpgrade = env.RILLO_TEST_LOCAL_UPGRADE === 'true'
const rehearse = !win && env.RILLO_TEST_REHEARSE_LINUX === 'true'
if (rehearse) assert(localUpgrade && env.RILLO_BASE_VERSION === '0.0.1')
const usePackages = (localUpgrade && !rehearse) || previous
const priorFile = (name) => join(files, name.replace(/^Rillo-/, priorName + '-'))
const nextPackages = resolve('release/next')

function checkInstall(version, name = 'Rillo') {
  const folder = installation(name)
  if (win) {
    const exe = join(folder, executable(name))
    assert(existsSync(join(folder, 'unins000.exe')))
    const result = execFileSync(
      'pwsh',
      [
        '-NoProfile',
        '-Command',
        '(Get-Item -LiteralPath $env:RILLO_EXE).VersionInfo.ProductVersion',
      ],
      { env: { ...env, RILLO_EXE: exe }, encoding: 'utf8' },
    )
    assert.equal(result.trim(), version)
  } else {
    assert.equal(
      execFileSync('dpkg-query', ['-W', '-f=${Version}', name.toLowerCase() + '-reader'], {
        encoding: 'utf8',
      }),
      version,
    )
    checkSandbox(folder)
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
function unpack(file, label, name, system) {
  const destination = join(work, label)
  mkdirSync(destination)
  run(win ? 'tar.exe' : 'tar', '-xf', file, '-C', destination)
  const folder = join(destination, name)
  assert(existsSync(join(folder, 'INSTALL.txt')))
  if (!system) return folder
  run('sudo', join(folder, 'install.sh'))
  const path = '/opt/' + name.toLowerCase() + '-reader'
  checkSandbox(path)
  return path
}

async function update(folder, kind, key = kind) {
  const portable = kind === 'zip' || kind === 'tar'
  const home = join(work, key)
  const { app, page, state } = await launch(join(folder, executable(priorName)), home, true)
  // Playwright releases its process dispatcher as soon as the reader quits.
  const child = app.process()
  let closed = false
  app.on('close', () => {
    closed = true
  })
  try {
    assert.equal(state.current, env.RILLO_BASE_VERSION)
    assert.equal(state.kind, kind)
    const before = await seed(page)
    if (usePackages) {
      // Use this job's build or the independently verified release packages.
      const version = JSON.parse(read('package.json')).version
      assert.notEqual(version, state.current)
      const file = join(nextPackages, portable ? archive : setup)
      assert(statSync(file).isFile())
      console.log('Package migration', kind, state.current, '->', version)
      return { before, version, file }
    }
    if (!win) {
      const { updateLinux } = await import('./linux.mjs')
      const version = await updateLinux({
        app,
        page,
        kind,
        folder,
        home,
        name: portable ? archive : setup,
        local: rehearse ? nextPackages : undefined,
      })
      return { before, version }
    }
    const version = await prepare(page, kind)
    const downloads = join(home, 'Downloads')
    const dirs = readdirSync(downloads)
    assert.equal(dirs.length, 1)
    const file = join(downloads, dirs[0], portable ? archive : setup)
    assert.deepEqual(readdirSync(join(downloads, dirs[0])), [basename(file)])
    assert.match(read(file + ':Zone.Identifier'), /ZoneId=3/)
    // Windows normally shows an interactive prompt. On an unattended runner,
    // capture the request at the shell boundary. Perform the actual install
    // from a separate step, after the reader has released its files.
    const marker = join(home, 'handoff.json')
    await app.evaluate(
      ({ shell }, { marker, file }) => {
        const fs = process.getBuiltinModule('fs')
        const record = (action, path) => fs.writeFileSync(marker, JSON.stringify({ action, path }))
        const reveal = shell.showItemInFolder.bind(shell)
        shell.openPath = async (path) => {
          if (path !== file) throw new Error('Unexpected installer path')
          record('open', path)
          // The test host must accept this exact handoff before Rillo quits.
          for (let n = 0; n < 600; n++) {
            if (fs.existsSync(marker + '.accepted')) return ''
            await new Promise((resolve) => setTimeout(resolve, 100))
          }
          return 'Setup handoff timed out.'
        }
        shell.showItemInFolder = (path) => {
          record('reveal', path)
          reveal(path)
        }
      },
      { marker, file },
    )
    const action = portable ? 'Show in Folder' : 'Open Setup and Quit'
    console.log('Requesting', action)
    await button(page, action).click({ timeout: 60000 })
    for (let n = 0; n < 300 && !existsSync(marker); n++) await pause(100)
    assert.deepEqual(JSON.parse(read(marker)), {
      action: portable ? 'reveal' : 'open',
      path: file,
    })
    console.log(action, file)
    if (kind === 'setup') {
      writeFileSync(marker + '.accepted', file)
      if (!closed) await app.waitForEvent('close', { timeout: 60000 })
      for (let n = 0; n < 100 && child.exitCode === null; n++) await pause(100)
      assert.equal(child.exitCode, 0)
      console.log('Rillo exited normally')
      assert.match(read(file + ':Zone.Identifier'), /ZoneId=3/)
    } else {
      for (let n = 0; n < 200 && (await status(page)).phase === 'installing'; n++) await pause(100)
      assert.equal((await status(page)).phase, 'ready')
      console.log('After handoff', (await status(page)).detail ?? 'ready')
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

async function confirm(folder, kind, { before, version }, key = kind) {
  if (previous) assert(await importProfile(join(work, key)))
  const { app, page } = await launch(join(folder, program), join(work, key))
  try {
    await verify(page, before, version, kind)
    if (localUpgrade) {
      const digest = hash(join(folder, 'resources', 'app.asar'))
      const expected = rehearse
        ? join(nextPackages, 'app.asar')
        : resolve('release/Rillo/resources/app.asar')
      assert.equal(digest, hash(expected))
      console.log('Verified installed application archive', kind, version, digest)
      return
    }
    const again = await page.evaluate(() => window.rillo.updateApp('check'))
    assert.equal(again.phase, 'current', again.detail)
    console.log('The upgraded reader confirmed it is current', kind, again.current)
  } finally {
    await app.close()
  }
}

const kind = win ? 'setup' : 'deb'
if (!win || step === 'baseline') {
  assert(!existsSync(installed) && !existsSync(baseline))
  if (win) {
    mkdirSync(work)
    silent(priorFile(setup))
  } else apt(priorFile(setup))
  checkInstall(env.RILLO_BASE_VERSION, priorName)
}

let result
if (!win || step === 'handoff') {
  result = await update(baseline, kind)
  if (win)
    writeFileSync(receipt, JSON.stringify({ ...result, sha256: hash(result.file) }), { flag: 'wx' })
}
if (win && (step === 'install' || step === 'verify')) result = JSON.parse(read(receipt))
if (previous && (!win || step === 'install')) {
  if (win) silent(join(baseline, 'unins000.exe'))
  else run('sudo', 'apt-get', 'remove', '-y', priorName.toLowerCase() + '-reader')
}
if (!win && usePackages) apt(result.file)
if (win && step === 'install') {
  const { file, sha256 } = result
  assert.equal(hash(file), sha256)
  if (usePackages) assert.equal(file, join(nextPackages, setup))
  else {
    const folder = join(work, 'setup', 'Downloads')
    const entries = readdirSync(folder)
    assert.equal(entries.length, 1)
    assert.equal(file, join(folder, entries[0], setup))
    assert.match(read(file + ':Zone.Identifier'), /ZoneId=3/)
  }
  // An unattended install must never enlist Restart Manager to close
  // other programs on the runner. Rillo already exited in the previous step.
  const log = join(work, 'install.log')
  try {
    silent(file, '/NOCLOSEAPPLICATIONS', '/NORESTARTAPPLICATIONS', '/LOG=' + log)
  } catch (error) {
    if (existsSync(log)) console.error(read(log).slice(-2000))
    throw error
  }
  if (!usePackages) {
    assert.match(read(file + ':Zone.Identifier'), /ZoneId=3/)
    console.log('Setup exited normally with the Internet zone marker intact')
  }
}
if (!win || step === 'verify') {
  checkInstall(result.version)
  await confirm(installed, kind, result)
  console.log('Removing verified installed package')
  if (win) silent(join(installed, 'unins000.exe'))
  else run('sudo', 'apt-get', 'remove', '-y', 'rillo-reader')
  assert(!existsSync(join(installed, program)))
}

if (!win || step === 'archive') {
  const format = win ? 'zip' : 'tar'
  // Always cover system archive replacement. Also exercise the unprivileged
  // portable layout on runners that allow Chromium's user namespaces.
  const layouts = !win && !usePackages && !needsInstall ? [false, true] : [needsInstall]
  for (const system of layouts) {
    const key = system ? 'system' : format
    console.log('Testing archive', archive, key)
    const old = unpack(priorFile(archive), 'Previous-' + key, priorName, system)
    const portable = await update(old, format, key)
    let next = old
    if (win || usePackages) {
      if (system) run('sudo', join(old, 'uninstall.sh'))
      next = unpack(portable.file, 'New-' + key, 'Rillo', system)
    }
    if (system) checkSandbox(next)
    await confirm(next, format, portable, key)
    if (system) run('sudo', join(next, 'uninstall.sh'))
  }
  console.log('Native and archive upgrades passed on', platform, arch)
}
