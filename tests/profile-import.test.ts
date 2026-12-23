import { execFileSync } from 'node:child_process'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { afterEach, beforeEach, expect, test } from 'vitest'

let root: string
let source: string
let target: string
const migrate = () => execFileSync(process.execPath, ['scripts/import-profile.mjs', root])

beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), 'Rillo import '))
  source = join(root, 'Folio Reader')
  target = join(root, 'Rillo Reader')
  mkdirSync(join(source, 'Books'), { recursive: true })
  const db = new DatabaseSync(join(source, 'Folio.sqlite3'))
  db.exec('CREATE TABLE library (id INTEGER PRIMARY KEY); INSERT INTO library VALUES (1)')
  db.close()
})
afterEach(() => rmSync(root, { force: true, recursive: true }))

test('ordinary readers transfer their library without reading browser state', () => {
  writeFileSync(join(source, 'Local State'), 'unreadable')
  migrate()
  expect(existsSync(join(target, 'Rillo.sqlite3'))).toBe(true)
  expect(existsSync(join(target, 'Local State'))).toBe(false)
})

test('a configured Windows transfer copies only the protected key alongside the sync file', () => {
  const os_crypt = { encrypted_key: 'protected-test-value' }
  const original = JSON.stringify({ os_crypt: { ...os_crypt, other: 1 }, unrelated: true })
  writeFileSync(join(source, 'Local State'), original)
  writeFileSync(join(source, 'Library Sync'), 'encrypted-profile')
  migrate()
  const state = join(target, 'Local State')
  if (process.platform === 'win32') {
    expect(JSON.parse(readFileSync(state, 'utf8'))).toEqual({ os_crypt })
  } else expect(existsSync(state)).toBe(false)
  expect(readFileSync(join(source, 'Local State'), 'utf8')).toBe(original)
  expect(readFileSync(join(target, 'Library Sync'), 'utf8')).toBe('encrypted-profile')
  writeFileSync(state, 'newer-state')
  migrate()
  expect(readFileSync(state, 'utf8')).toBe('newer-state')
})
