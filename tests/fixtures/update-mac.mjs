// Exercise the real Electron-to-Swift handoff in an isolated home. The helper
// must see the old executable until its parent exits. Never launch a GUI here.
import { execFileSync } from 'node:child_process'
import { mkdtempSync, mkdirSync, existsSync, rmSync, writeFileSync, readFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { setTimeout as pause } from 'node:timers/promises'
import assert from 'node:assert/strict'
import { build } from 'esbuild'

if (process.platform !== 'darwin') throw new Error('Mac fixture only.')
const input = resolve('release/.mac.noindex/Folio.app')
const work = mkdtempSync(join(tmpdir(), 'folio-handoff-'))
const home = join(work, 'Temporary Home')
const installed = join(home, 'Applications/Folio.app')
const stage = join(work, 'Ready')
const run = (exe, ...args) => execFileSync(exe, args, { encoding: 'utf8' }).trim()
const info = join(installed, 'Contents/Info.plist')
const version = JSON.parse(readFileSync('package.json', 'utf8')).version
const installedVersion = () =>
  run('/usr/bin/plutil', '-extract', 'CFBundleShortVersionString', 'raw', info)
try {
  mkdirSync(join(home, 'Applications'), { recursive: true })
  mkdirSync(stage)
  run('/usr/bin/ditto', input, installed)
  run('/usr/bin/plutil', '-replace', 'CFBundleShortVersionString', '-string', '0.0.1', info)
  run('/usr/bin/codesign', '--force', '--sign', '-', installed)
  run('/usr/bin/ditto', input, join(stage, 'Folio.app'))
  run('/usr/bin/swiftc', 'scripts/install-mac.swift', '-o', join(stage, 'test-helper'))
  writeFileSync(
    join(stage, 'install-folio'),
    [
      '#!/bin/bash',
      'set -eu',
      'export FOLIO_INSTALL_USER_ONLY=1 FOLIO_TEST_HIDDEN=1 CFFIXED_USER_HOME="$HOME"',
      '[[ "$3" = "$HOME/Applications/Folio.app" ]]',
      'exec "$PWD/test-helper" "$@"',
    ].join('\n') + '\n',
    { mode: 0o700 },
  )
  const lib = join(work, 'update.cjs')
  await build({
    entryPoints: ['src/main/updates/mac.ts'],
    bundle: true,
    format: 'cjs',
    platform: 'node',
    outfile: lib,
  })
  const simulate = join(work, 'simulate.cjs')
  writeFileSync(
    simulate,
    [
      'const { handoffMac } = require("./update.cjs")',
      'const [dir,bundle,version]=process.argv.slice(2)',
      'handoffMac(dir,bundle,version).then(()=>{',
      '  const v=require("node:child_process").execFileSync("/usr/bin/plutil",["-extract","CFBundleShortVersionString","raw",bundle+"/Contents/Info.plist"],{encoding:"utf8"}).trim()',
      '  require("node:assert/strict").equal(v,"0.0.1")',
      '}).catch(err=>{console.error(err); process.exitCode=1})',
    ].join('\n'),
  )
  execFileSync(process.execPath, [simulate, stage, installed, version], {
    env: { ...process.env, HOME: home, CFFIXED_USER_HOME: home },
    timeout: 90000,
    stdio: 'inherit',
  })
  for (let n = 0; n < 150 && installedVersion() !== version; n++) await pause(100)
  assert.equal(installedVersion(), version)
  assert.equal(existsSync(stage), false)
  run('/usr/bin/codesign', '--verify', '--deep', '--strict', installed)
  run(
    '/usr/bin/cmp',
    join(input, 'Contents/Resources/app.asar'),
    join(installed, 'Contents/Resources/app.asar'),
  )
  console.log('Update handoff passed. Old app preserved until exit, new app matches the package.')
} finally {
  rmSync(work, { force: true, recursive: true })
}
