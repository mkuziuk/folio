// Run in packaged Electron. Plain Node does not virtualize app.asar and
// cannot reproduce a failure cleaning up an update before the reader quits.
import assert from 'node:assert/strict'
import { execFileSync, spawnSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import {
  copyFileSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  realpathSync,
  rmSync,
  writeFileSync,
} from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { setTimeout as pause } from 'node:timers/promises'
import { createPackage, extractAll, getRawHeader } from '@electron/asar'
import { build } from 'esbuild'
import { launch, seed, verify } from './updates/reader.mjs'

assert.equal(process.platform, 'darwin')
const input = resolve('release/.mac.noindex/Rillo.app')
// Foundation normalizes /private/var to /var when resolving a test home.
const work = mkdtempSync(join(tmpdir(), 'rillo-handoff-')).replace(/^\/private\/var\//, '/var/')
const home = join(work, 'Test Home')
const temp = join(home, 'tmp')
const apps = join(home, 'Applications')
const installed = join(apps, 'Rillo.app')
const binary = join(installed, 'Contents/MacOS/Rillo')
const info = join(installed, 'Contents/Info.plist')
const version = JSON.parse(readFileSync('package.json', 'utf8')).version
const previous = '0.0.1'
const asar = 'Contents/Resources/app.asar'
const library = join(home, 'data/Rillo.sqlite3')
const observer = join(work, 'observe')
const helper = join(work, 'helper')
const lib = join(work, 'handoff.cjs')
const run = (binary, ...args) =>
  execFileSync(binary, args, { encoding: 'utf8', timeout: 90000 }).trim()
const signing = (app) => run('/usr/bin/codesign', '--verify', '--deep', '--strict', app)
const installedVersion = () =>
  run('/usr/bin/plutil', '-extract', 'CFBundleShortVersionString', 'raw', info)

async function installPrevious() {
  // Both Launch Services and Electron must actually report the older version.
  run('/usr/bin/ditto', input, installed)
  const contents = join(work, 'contents')
  extractAll(join(input, asar), contents)
  const pkg = join(contents, 'package.json')
  writeFileSync(pkg, JSON.stringify({ ...JSON.parse(readFileSync(pkg)), version: previous }))
  await createPackage(contents, join(installed, asar))
  const hash = createHash('sha256')
    .update(getRawHeader(join(installed, asar)).headerString)
    .digest('hex')
  const integrity = { 'Resources/app.asar': { algorithm: 'SHA256', hash } }
  run(
    '/usr/bin/plutil',
    '-replace',
    'ElectronAsarIntegrity',
    '-json',
    JSON.stringify(integrity),
    info,
  )
  for (const key of ['CFBundleShortVersionString', 'CFBundleVersion'])
    run('/usr/bin/plutil', '-replace', key, '-string', previous, info)
  run('/usr/bin/plutil', '-insert', 'LSUIElement', '-bool', 'true', info)
  run('/usr/bin/codesign', '--force', '--sign', '-', installed)
  copyFileSync(join(installed, asar), join(work, 'original.asar'))
}

async function roundtrip(failStartup) {
  const stage = mkdtempSync(join(temp, 'Rillo-update-'))
  const replacement = join(stage, 'Rillo.app')
  run('/usr/bin/ditto', input, replacement)
  if (failStartup) {
    // A valid signed process can exit after Launch Services accepts it.
    // The helper must restore AND reopen the previous application.
    const stub = join(work, 'exit.swift')
    writeFileSync(
      stub,
      [
        'import Foundation',
        'let env = ProcessInfo.processInfo.environment',
        'guard env["RILLO_TEST_HIDDEN"] == "1", let home = env["HOME"] else { exit(9) }',
        'FileManager.default.createFile(atPath: home + "/failed-start", contents: nil)',
        'exit(42)',
      ].join('\n'),
    )
    run('/usr/bin/swiftc', stub, '-o', join(replacement, 'Contents/MacOS/Rillo'))
    run(
      '/usr/bin/plutil',
      '-insert',
      'LSUIElement',
      '-bool',
      'true',
      join(replacement, 'Contents/Info.plist'),
    )
    run('/usr/bin/codesign', '--force', '--sign', '-', replacement)
  }
  signing(replacement)
  writeFileSync(
    join(stage, 'install-rillo'),
    [
      '#!/bin/bash',
      'exec 2>> "$HOME/helper.log"',
      'set -eu',
      'export RILLO_INSTALL_USER_ONLY=1 RILLO_TEST_HIDDEN=1 CFFIXED_USER_HOME="$HOME"',
      '[[ "$3" = "$HOME/Applications/Rillo.app" && "$(dirname "$PWD")" = "$(cd "$HOME/tmp" && pwd -P)" ]]',
      'exec "$HOME/../helper" "$@"',
    ].join('\n') + '\n',
    { mode: 0o700 },
  )

  const { app, page, state } = await launch(binary, home)
  const oldPID = app.process().pid
  let before
  try {
    assert.equal(state.current, previous)
    before = await seed(page)
    const abandoned = mkdtempSync(join(temp, 'Rillo-update-'))
    copyFileSync(join(input, asar), join(abandoned, 'app.asar'))
    await app.evaluate(
      async (_, { lib, stage, installed, version, abandoned }) => {
        const { discardMacStage, handoffMac } = process.mainModule.require(lib)
        await discardMacStage(abandoned)
        await handoffMac(stage, installed, version)
      },
      { lib, stage, installed, version, abandoned },
    )
    assert.equal(installedVersion(), previous, 'The swap must wait for the old reader to quit')
    assert(!existsSync(abandoned))
    assert(!existsSync(stage))
  } finally {
    await app.close()
  }

  for (let i = 0; i < 700 && readdirSync(apps).some((n) => n.startsWith('.rillo-install-')); i++)
    await pause(100)
  assert.deepEqual(readdirSync(apps), ['Rillo.app'])
  const expected = failStartup ? previous : version
  assert.equal(installedVersion(), expected)
  if (failStartup) assert(existsSync(join(home, 'failed-start')))
  signing(installed)
  run(
    '/usr/bin/cmp',
    failStartup ? join(work, 'original.asar') : join(input, asar),
    join(installed, asar),
  )

  // The new process must be running with the same database open before
  // Playwright is allowed to start another instance to inspect the UI.
  const pid = Number(run(observer, installed))
  assert(pid > 1 && pid !== oldPID)
  const hasLibrary = () =>
    run('/usr/sbin/lsof', '-Fn', '-p', String(pid))
      .split('\n')
      .includes('n' + realpathSync(library))
  for (let i = 0; i < 60 && !hasLibrary(); i++) await pause(200)
  assert(hasLibrary())
  assert.equal(Number(run(observer, installed, '--quit')), pid)
  console.log(
    failStartup ? 'Rollback' : 'Replacement',
    'relaunched',
    oldPID,
    '->',
    pid,
    'with the test library',
  )
  // The actual replacement above ran unchanged via Launch Services with
  // activates=false. Playwright starts its *inspection* process directly,
  // so make only that disposable launch a background agent as well.
  if (!failStartup) {
    run('/usr/bin/plutil', '-insert', 'LSUIElement', '-bool', 'true', info)
    run('/usr/bin/codesign', '--force', '--sign', '-', installed)
  }
  const next = await launch(binary, home)
  try {
    await verify(next.page, before, expected, 'mac')
  } finally {
    await next.app.close()
  }
}

try {
  assert.equal(
    spawnSync('/usr/bin/pgrep', ['-x', 'Rillo']).status,
    1,
    'Expected Rillo to be closed',
  )
  mkdirSync(temp, { recursive: true })
  mkdirSync(apps)
  await installPrevious()
  run('/usr/bin/swiftc', 'scripts/install-mac.swift', '-o', helper)
  run('/usr/bin/swiftc', 'tests/fixtures/updates/observe-mac.swift', '-o', observer)
  await build({
    entryPoints: ['src/main/updates/mac.ts'],
    bundle: true,
    format: 'cjs',
    platform: 'node',
    outfile: lib,
  })
  await roundtrip(true)
  rmSync(join(home, 'data'), { recursive: true })
  await roundtrip(false)
} catch (error) {
  if (existsSync(join(home, 'helper.log')))
    console.log(readFileSync(join(home, 'helper.log'), 'utf8'))
  throw error
} finally {
  if (existsSync(observer)) {
    const exit = spawnSync(observer, [installed, '--quit'])
    assert([0, 2].includes(exit.status), 'The isolated reader did not quit')
  }
  rmSync(work, { recursive: true, force: true })
}
