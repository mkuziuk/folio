import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { link, mkdir, mkdtemp, rename, rm, symlink, truncate, writeFile } from 'node:fs/promises'
import { join, parse } from 'node:path'
import { tmpdir } from 'node:os'
import { FolderGrant } from '../src/main/referenceFolder'
import { consultReference } from '../src/renderer/chat/reference'
import type { ReferenceSource, ReferenceTool } from '../src/shared/model'

describe('temporary reference folder', () => {
  let scratch: string
  let root: string
  beforeEach(async () => {
    scratch = await mkdtemp(join(tmpdir(), 'rillo-references-'))
    root = join(scratch, 'CU')
    await mkdir(root)
  })
  afterEach(async () => {
    await rm(scratch, { recursive: true, force: true, maxRetries: 5 })
  })

  it('finds Unicode names, grants access only to the same book and chat and revokes existing IDs', async () => {
    await mkdir(join(root, 'Стохастика'))
    const text = '# Винеровский процесс\nНезависимые приращения.'
    await writeFile(join(root, 'Стохастика', 'ЛЕКЦИЯ №3.md'), text)
    await writeFile(join(root, 'Лимиты.txt'), 'Пределы')
    const grant = await FolderGrant.create(root, 'book', 'chat')
    expect(grant.info).toEqual({ name: 'CU', chatId: 'chat', id: expect.any(String) })
    expect(grant.matches('book', grant.info)).toBe(true)
    expect(grant.matches('book', { ...grant.info, chatId: 'other' })).toBe(false)
    expect(grant.matches('other', grant.info)).toBe(false)
    const result = await grant.find('стох Лекци')
    expect(result.files.map((file) => file.name)).toEqual(['Стохастика/ЛЕКЦИЯ №3.md'])
    expect(JSON.stringify(result)).not.toContain(scratch)
    expect(JSON.stringify(result)).not.toContain('приращения')
    const { id } = result.files[0]
    expect(new TextDecoder().decode((await grant.read(id)).bytes)).toBe(text)
    const pending = grant.read(id)
    grant.revoke()
    await expect(pending).rejects.toThrow('unavailable')
    expect(grant.matches('book', grant.info)).toBe(false)
    await expect(grant.read(id)).rejects.toThrow('unavailable')
    await expect(grant.find('')).rejects.toThrow('unavailable')
  })

  it('skips hidden files and directories, links, unsupported formats, oversized and special files', async () => {
    await mkdir(join(root, '.hidden'))
    await mkdir(join(root, 'node_modules'))
    await mkdir(join(scratch, 'other'))
    const secret = join(scratch, 'other', 'secret.txt')
    await writeFile(secret, 'Private')
    await symlink(join(scratch, 'other'), join(root, 'alias'), 'junction')
    if (process.platform !== 'win32') await symlink(secret, join(root, 'linked.md'))
    await link(secret, join(root, 'hardlink.txt'))
    for (const name of [
      '.env.md',
      '.hidden/key.md',
      'node_modules/README.md',
      'run.js',
      'image.png',
      'big.txt',
      'big.pdf',
      'ok.MARKDOWN',
    ]) {
      await writeFile(join(root, name), 'sample')
    }
    await truncate(join(root, 'big.txt'), 2 * 1024 * 1024 + 1)
    await truncate(join(root, 'big.pdf'), 32 * 1024 * 1024 + 1)
    const grant = await FolderGrant.create(root, 'book', 'chat')
    expect((await grant.find('')).files.map((f) => f.name)).toEqual(['ok.MARKDOWN'])
    await expect(grant.find('../other')).rejects.toThrow('unavailable')
    await expect(grant.find(secret)).rejects.toThrow('unavailable')
    for (const id of ['../other/secret.txt', secret, 'ok.MARKDOWN', 'alias/secret.txt'])
      await expect(grant.read(id)).rejects.toThrow('unavailable')
    for (const path of [join(root, 'alias'), join(root, '.hidden'), parse(root).root, 'relative']) {
      await expect(FolderGrant.create(path, 'book', 'chat')).rejects.toThrow('specific')
    }
  })

  it('limits name listings and accepts only known IDs from an unchanged catalog', async () => {
    await Promise.all(
      Array.from({ length: 22 }, (_, i) =>
        writeFile(join(root, 'lecture-' + i + '.md'), 'content'),
      ),
    )
    const grant = await FolderGrant.create(root, 'book', 'chat')
    const first = await grant.find('lecture')
    expect(first.files).toHaveLength(20)
    expect(first.nextOffset).toBe(20)
    const second = await grant.find('lecture', first.nextOffset)
    expect(second.files).toHaveLength(2)
    expect(second.nextOffset).toBeUndefined()
    expect(new Set([...first.files, ...second.files].map((f) => f.id)).size).toBe(22)
    await link(join(root, first.files[0].name), join(scratch, 'new-link.md'))
    await expect(grant.read(first.files[0].id)).rejects.toThrow('unavailable')
  })

  it('rejects a replaced parent directory even when the file is unchanged', async () => {
    const directory = join(root, 'lectures')
    const moved = join(scratch, 'moved')
    await mkdir(directory)
    await writeFile(join(directory, 'lecture.txt'), 'Before')
    const grant = await FolderGrant.create(root, 'book', 'chat')
    const [{ id }] = (await grant.find('lecture')).files
    await rename(directory, moved)
    await symlink(moved, directory, 'junction')
    await expect(grant.read(id)).rejects.toThrow('unavailable')
    await expect(grant.read(id)).rejects.not.toThrow(scratch)
  })

  it('refuses changed file identities, wrong grants and replaced roots', async () => {
    const path = join(root, 'notes.txt')
    await writeFile(path, 'original')
    const grant = await FolderGrant.create(root, 'book', 'chat')
    const [{ id }] = (await grant.find('notes')).files
    const next = await FolderGrant.create(root, 'book', 'chat')
    await next.find('notes')
    await expect(next.read(id)).rejects.toThrow('unavailable')
    await rename(path, join(root, 'old.txt'))
    await writeFile(path, 'modified')
    await expect(grant.read(id)).rejects.toThrow('unavailable')
    await rename(root, join(scratch, 'old'))
    await mkdir(root)
    await expect(grant.find('notes')).rejects.toThrow('unavailable')
  })
})

describe('folder file excerpts', () => {
  const file = {
    name: 'Лекция.md',
    bytes: new TextEncoder().encode(
      'A'.repeat(4500) + 'Условия: независимые приращения. Ещё одно.',
    ),
  }
  const sources: ReferenceSource[] = []
  function read(action: ReferenceTool['action'], signal = new AbortController().signal) {
    return consultReference({ name: 'reference', action, file, folderId: 'id' }, signal, (s) =>
      sources.push(s),
    )
  }
  it('searches and reads Russian text in numbered sections without leaking other sections', async () => {
    for (const result of [
      await read({ name: 'search_reference', query: 'ЕЩЕ', first: 1 }),
      await read({ name: 'read_reference', first: 2, last: 2 }),
    ]) {
      expect(result.error).toBeFalsy()
      expect(result.text).toContain('независимые приращения')
      expect(result.text).not.toContain('AAAA')
      expect(JSON.parse(result.text)).toMatchObject({
        filename: 'Лекция.md',
        unit: 'text section',
        total: 2,
        excerpts: [{ number: 2 }],
      })
    }
    expect(sources.at(-1)).toEqual({ name: 'Лекция.md', pages: [2] })
  })
  it('fails closed on cancellation, invalid sections and image requests on text', async () => {
    expect((await read({ name: 'view_reference', page: 1 })).error).toBe(true)
    expect((await read({ name: 'read_reference', first: 3, last: 3 })).error).toBe(true)
    expect(
      (await read({ name: 'read_reference', first: 2, last: 2 }, AbortSignal.abort())).error,
    ).toBe(true)
  })
})
