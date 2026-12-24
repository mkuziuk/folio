import { execFileSync } from 'node:child_process'
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { expect, it } from 'vitest'
import { upgradeBaseline } from './fixtures/updates/baseline.mjs'

it.each(['previous-to-checkout', 'published'])('uses a strictly earlier release for %s', (mode) => {
  expect(upgradeBaseline('1.11.4', mode)).toEqual({
    RILLO_BASE_VERSION: '1.11.3',
    BASE_COMMIT: '25a7849c7f8950e138ec7dc65a46bd06d9dcc6ae',
  })
  expect(upgradeBaseline('1.12.0', mode)).toEqual({
    RILLO_BASE_VERSION: '1.11.4',
    BASE_COMMIT: '0e19c95c55b50fac1a531b821c7513159dfcd3e6',
  })
  expect(upgradeBaseline('1.13.0', mode)).toEqual({
    RILLO_BASE_VERSION: '1.12.0',
    BASE_COMMIT: '7bdc97dc62b88ae263faabfb429c564a608d6a0e',
  })
  expect(() => upgradeBaseline('0.0.0', mode)).toThrow('No earlier release')
  expect(() => upgradeBaseline('1.11.5-rc.1', mode)).toThrow()
})

it('keeps the disposable candidate separate from published packages', () => {
  expect(upgradeBaseline('1.11.5', 'candidate')).toEqual({ RILLO_BASE_VERSION: '0.0.1' })
  expect(() => upgradeBaseline('1.11.5', 'unknown')).toThrow()
})

it('passes both pinned values to subsequent Actions steps before installation', () => {
  const cwd = mkdtempSync(join(tmpdir(), 'rillo-upgrade-'))
  const file = join(cwd, 'env')
  try {
    writeFileSync(join(cwd, 'package.json'), JSON.stringify({ version: '1.13.0' }))
    execFileSync(process.execPath, [resolve('tests/fixtures/updates/baseline.mjs')], {
      cwd,
      env: { ...process.env, RILLO_TEST_UPGRADE: 'previous-to-checkout', GITHUB_ENV: file },
    })
    expect(readFileSync(file, 'utf8').trim().split('\n')).toEqual([
      'RILLO_BASE_VERSION=1.12.0',
      'BASE_COMMIT=7bdc97dc62b88ae263faabfb429c564a608d6a0e',
    ])
  } finally {
    rmSync(cwd, { force: true, recursive: true })
  }
})
