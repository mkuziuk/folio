import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { FolderGrant } from '../src/main/referenceFolder'

// These different file IDs become identical when represented as JS numbers.
// Keep actual file contents, size and timestamps intact to isolate the ID check.
const ids = vi.hoisted(() => ({}))
vi.mock('node:fs/promises', async (original) => {
  const fs = await original()
  function withID(stat, id) {
    stat.ino = typeof stat.ino === 'bigint' ? id : Number(id)
    return stat
  }
  return {
    ...fs,
    async lstat(...args) {
      const stat = await fs.lstat(...args)
      return withID(stat, stat.isDirectory() ? ids.root : ids.file)
    },
    async open(...args) {
      const handle = await fs.open(...args)
      const stat = handle.stat.bind(handle)
      handle.stat = async (...options) => withID(await stat(...options), ids.file)
      return handle
    },
  }
})

let root
beforeEach(async () => {
  ids.file = 2n ** 54n
  ids.root = 2n ** 55n
  root = await mkdtemp(join(tmpdir(), 'rillo-file-id-'))
})
afterEach(async () => {
  if (root) await rm(root, { recursive: true, force: true, maxRetries: 5 })
})

it('rejects adjacent large file IDs even when timestamps match', async () => {
  await writeFile(join(root, 'notes.txt'), 'original')
  const grant = await FolderGrant.create(root, 'book', 'chat')
  const [{ id }] = (await grant.find('notes')).files
  expect((await grant.read(id)).name).toBe('notes.txt')
  ids.file++
  await expect(grant.read(id)).rejects.toThrow('unavailable')
})

it('keeps large folder IDs exact across JSON storage and rejects ambiguous legacy IDs', async () => {
  const grant = await FolderGrant.create(root, 'book', 'chat')
  const saved = JSON.parse(JSON.stringify(grant.savedChoice()))
  expect(saved.ino).toBe(String(ids.root))
  await FolderGrant.restore(saved, 'book', 'chat')
  await expect(
    FolderGrant.restore({ ...saved, ino: Number(ids.root) }, 'book', 'chat'),
  ).rejects.toThrow('unavailable')
  ids.root++
  await expect(grant.find('notes')).rejects.toThrow('unavailable')
  await expect(FolderGrant.restore(saved, 'book', 'chat')).rejects.toThrow('unavailable')
})

it('restores existing numeric folder IDs that fit exactly', async () => {
  ids.root = 42n
  const grant = await FolderGrant.create(root, 'book', 'chat')
  const saved = grant.savedChoice()
  expect(saved.ino).toBe(42)
  await FolderGrant.restore(saved, 'book', 'chat')
})
