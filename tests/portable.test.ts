import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import fs from 'node:fs'
import { mkdir, mkdtemp, readFile, readdir, rm, stat, symlink, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { installPortable } from '../src/main/updates/portable'
import type { Release } from '../src/main/updates/release'

describe.skipIf(!process.getuid?.())('portable Linux updates', () => {
  let base: string, app: string, next: string, archive: string, executable: string
  async function bundle(folder: string, version: string) {
    await mkdir(join(folder, 'resources'), { recursive: true })
    const checksum = createHash('sha256').update(version).digest('hex')
    const files = ['Rillo', 'chrome-sandbox', 'resources/app.asar', 'INSTALL.txt', version + '.txt']
    for (const name of files) await writeFile(join(folder, name), version, { mode: 0o755 })
    await writeFile(
      join(folder, 'install.sh'),
      files.map((name) => checksum + '  ' + name + '\n').join(''),
    )
  }
  async function pack(): Promise<Release> {
    execFileSync('/usr/bin/tar', ['-czf', archive, '-C', join(base, 'build'), 'Rillo'], {
      env: { PATH: '/usr/bin:/bin', COPYFILE_DISABLE: '1' },
    })
    const data = await readFile(archive)
    return {
      name: 'Rillo-Linux-x64.tar.gz',
      size: data.length,
      hash: createHash('sha256').update(data).digest('hex'),
      version: '1.11.3',
      commit: 'a'.repeat(40),
    }
  }
  beforeEach(async () => {
    base = await mkdtemp(join(tmpdir(), 'Rillo portable '))
    app = join(base, 'apps', 'Rillo')
    executable = join(app, 'Rillo')
    next = join(base, 'build', 'Rillo')
    archive = join(base, 'download.tar.gz')
    await bundle(app, 'old')
    await bundle(next, 'new')
  })
  afterEach(async () => {
    vi.restoreAllMocks()
    await rm(base, { recursive: true, force: true })
  })

  it('updates in place, retires old package files and keeps adjacent and nested personal files', async () => {
    const personal = join(app, 'my books', 'algebra.pdf')
    await mkdir(join(app, 'my books'))
    await writeFile(personal, 'algebra')
    await writeFile(join(app, 'resources', 'note'), 'note')
    await installPortable(archive, executable, await pack())
    expect(await readFile(executable, 'utf8')).toBe('new')
    expect(await readFile(join(app, 'resources/app.asar'), 'utf8')).toBe('new')
    expect(await readFile(personal, 'utf8')).toBe('algebra')
    expect(await readFile(join(app, 'resources', 'note'), 'utf8')).toBe('note')
    expect(await readdir(app)).not.toContain('old.txt')
    expect(await readdir(join(base, 'apps'))).toEqual(['Rillo'])
    expect((await stat(join(app, 'chrome-sandbox'))).mode & 0o6000).toBe(0)
  })

  it('accepts a versioned folder but never swaps a general downloads folder', async () => {
    const versioned = join(base, 'apps', 'Rillo 1.11.3')
    const broad = join(base, 'apps', 'Downloads')
    await fs.promises.rename(app, broad)
    const release = await pack()
    await expect(installPortable(archive, join(broad, 'Rillo'), release)).rejects.toThrow(
      /extracted/,
    )
    await fs.promises.rename(broad, versioned)
    await installPortable(archive, join(versioned, 'Rillo'), release)
    expect(await readFile(join(versioned, 'Rillo'), 'utf8')).toBe('new')
  })

  it('leaves the app untouched on invalid bytes, unexpected entries or user file collisions', async () => {
    const release = await pack()
    await expect(
      installPortable(archive, executable, { ...release, hash: '0'.repeat(64) }),
    ).rejects.toThrow(/checksum/)
    await writeFile(join(app, 'new.txt'), 'mine')
    await expect(installPortable(archive, executable, release)).rejects.toThrow()
    expect(await readFile(join(app, 'new.txt'), 'utf8')).toBe('mine')
    await symlink(executable, join(next, 'external-link'))
    await expect(installPortable(archive, executable, await pack())).rejects.toThrow(/links/)
    expect(await readFile(executable, 'utf8')).toBe('old')
    expect(await readdir(join(base, 'apps'))).toEqual(['Rillo'])
  })

  it('includes files added during extraction in the new folder', async () => {
    const rename = fs.promises.rename
    vi.spyOn(fs.promises, 'rename').mockImplementation(async (source, dest) => {
      if (source === app) await writeFile(join(app, 'latest.md'), 'late note')
      return rename(source, dest)
    })
    await installPortable(archive, executable, await pack())
    expect(await readFile(join(app, 'latest.md'), 'utf8')).toBe('late note')
  })

  it('puts back the original folder if the second rename fails', async () => {
    const rename = fs.promises.rename
    vi.spyOn(fs.promises, 'rename').mockImplementation(async (source, dest) => {
      if (dest === app && String(source).endsWith('/Rillo')) throw Error('swap failed')
      return rename(source, dest)
    })
    await expect(installPortable(archive, executable, await pack())).rejects.toThrow(/replace/)
    expect(await readFile(executable, 'utf8')).toBe('old')
    expect(await readdir(join(base, 'apps'))).toEqual(['Rillo'])
  })

  it('retains the backup if a new destination blocks both installation and rollback', async () => {
    const rename = fs.promises.rename
    vi.spyOn(fs.promises, 'rename').mockImplementation(async (source, dest) => {
      await rename(source, dest)
      if (source === app) {
        await mkdir(app)
        await writeFile(join(app, 'other'), 'do not overwrite')
      }
    })
    await expect(installPortable(archive, executable, await pack())).rejects.toThrow(
      /previous version/,
    )
    const stage = (await readdir(join(base, 'apps'))).find((name) =>
      name.startsWith('.rillo-update-'),
    )!
    expect(await readFile(join(base, 'apps', stage, 'previous', 'Rillo'), 'utf8')).toBe('old')
    expect(await readFile(join(app, 'other'), 'utf8')).toBe('do not overwrite')
  })
})
