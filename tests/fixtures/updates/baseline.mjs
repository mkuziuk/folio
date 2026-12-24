import assert from 'node:assert/strict'
import { appendFileSync, readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'

// Pin published tag commits. A checkout of the latest release still needs
// the preceding version to exercise a real upgrade.
const releases = {
  '1.11.3': '25a7849c7f8950e138ec7dc65a46bd06d9dcc6ae',
  '1.11.4': '0e19c95c55b50fac1a531b821c7513159dfcd3e6',
  '1.12.0': '7bdc97dc62b88ae263faabfb429c564a608d6a0e',
}

export function upgradeBaseline(target, mode) {
  if (mode === 'candidate') return { RILLO_BASE_VERSION: '0.0.1' }
  assert(mode === 'previous-to-checkout' || mode === 'published')
  assert.match(target, /^(?:0|[1-9]\d*)(?:\.(?:0|[1-9]\d*)){2}$/)
  const { compare } = new Intl.Collator('en', { numeric: true })
  const version = Object.keys(releases)
    .sort(compare)
    .findLast((v) => compare(v, target) < 0)
  assert(version, 'No earlier release is pinned for ' + target)
  return { RILLO_BASE_VERSION: version, BASE_COMMIT: releases[version] }
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const { version } = JSON.parse(readFileSync('package.json', 'utf8'))
  const baseline = upgradeBaseline(version, process.env.RILLO_TEST_UPGRADE)
  console.log('Testing upgrade from', baseline.RILLO_BASE_VERSION, 'to', version)
  for (const [name, value] of Object.entries(baseline))
    appendFileSync(process.env.GITHUB_ENV, name + '=' + value + '\n')
}
