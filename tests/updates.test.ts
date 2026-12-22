import { afterEach, describe, expect, it, vi } from 'vitest'
import { createHash } from 'node:crypto'
import { mkdtemp, readdir, readFile, rm, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import {
  candidate,
  fileName,
  isNewer,
  releaseProject,
  updateKind,
  verifyRelease,
  type Release,
} from '../src/main/updates/release'
import * as network from '../src/main/updates/network'
import { Updates } from '../src/main/updates/controller'
import { installedMac } from '../src/main/updates/mac'
import { hasDebInstaller } from '../src/main/updates/linux'
import bundle from './fixtures/updates/v1.2.2.json'

const proof = { attestations: [{ bundle }] }
const release = {
  version: '1.2.2',
  name: 'Folio-macOS-arm64.dmg',
  hash: '578ba0a3bcc552b896ab8c1fcb08f966f2a8c3e999267e6a393b1aa8fd179a9b',
  size: 162529086,
}
const asset = { name: release.name, size: release.size, digest: 'sha256:' + release.hash }
const latest = { tag_name: 'v1.2.2', draft: false, prerelease: false, assets: [asset] }
const commit = '434768d78a8471d3125c63d1539b993fa4f12803'
const signal = new AbortController().signal
const temp: string[] = []
async function folder() {
  const path = await mkdtemp(join(tmpdir(), 'folio-update-test-'))
  temp.push(path)
  return path
}
afterEach(async () => {
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
  await Promise.all(temp.splice(0).map((path) => rm(path, { recursive: true, force: true })))
})

describe('stable Rillo updates', () => {
  it('pins the signed repository at the release that preceded the rename', () => {
    expect(releaseProject('1.9.1')).toBe('https://github.com/mkuziuk/folio')
    expect(releaseProject('1.9.2')).toBe('https://github.com/mkuziuk/rillo')
    expect(releaseProject('1.10.0')).toBe('https://github.com/mkuziuk/rillo')
    expect(releaseProject('2.0.0')).toBe('https://github.com/mkuziuk/rillo')
    expect(() => releaseProject('1.9.1-preview')).toThrow()
  })
  it('orders numeric components and excludes invalid tags, drafts and previews', () => {
    expect(isNewer('1.10.0', '1.9.9')).toBe(true)
    for (const v of [
      '1.2.2',
      '1.1.99',
      '1.9.0-beta.1',
      '2.0',
      '2.01.3',
      '2.1.0/other',
      '2.1.0\n',
      'v9.1.1',
    ])
      expect(isNewer(v, '1.2.2')).toBe(false)
    expect(candidate(latest, '1.2.2', 'mac', 'arm64')).toBeNull()
    expect(candidate(latest, '1.3.0', 'mac', 'arm64')).toBeNull()
    for (const bad of [
      { draft: true },
      { prerelease: true },
      { tag_name: '2.0.0' },
      { assets: [] },
      { assets: [asset, asset] },
      { assets: [{ ...asset, size: -1 }] },
      { assets: [{ ...asset, digest: 'sha256:' }] },
    ]) {
      expect(() => candidate({ ...latest, ...bad }, '1.2.1', 'mac', 'arm64')).toThrow()
    }
    expect(candidate(latest, '1.2.1', 'mac', 'arm64')).toEqual(release)
  })
  it('restricts Mac updates to Apple silicon and supports both Windows and Linux architectures', () => {
    expect(fileName(updateKind('darwin', false), 'arm64')).toBe('Folio-macOS-arm64.dmg')
    expect(() => candidate(latest, '1.2.1', 'mac', 'x64')).toThrow(/Apple silicon/)
    for (const arch of ['x64', 'arm64']) {
      expect(fileName(updateKind('win32', false), arch)).toBe(
        'Folio-Windows-' + arch + '-Setup.exe',
      )
      expect(fileName(updateKind('win32', true), arch)).toBe('Folio-Windows-' + arch + '.zip')
      expect(fileName(updateKind('linux', false), arch)).toBe('Folio-Linux-' + arch + '.deb')
      expect(fileName(updateKind('linux', true), arch)).toBe('Folio-Linux-' + arch + '.tar.gz')
    }
    expect(() => fileName('mac', 'arm')).toThrow()
    expect(() => updateKind('freebsd', false)).toThrow()
  })
  it('checks for a DEB handler before asking the desktop to open the package', async () => {
    const file = '/home/me/Downloads/Folio 1.3.0/Folio-Linux-x64.deb'
    const type = 'application/vnd.debian.binary-package'
    const query = vi.fn().mockResolvedValueOnce(type).mockResolvedValueOnce('gdebi.desktop')
    expect(await hasDebInstaller(file, query)).toBe(true)
    expect(query.mock.calls).toEqual([
      ['filetype', file],
      ['default', type],
    ])
    query.mockResolvedValueOnce('application/x-deb').mockResolvedValueOnce('')
    expect(await hasDebInstaller(file, query)).toBe(false)
    query.mockResolvedValueOnce('application/octet-stream')
    expect(await hasDebInstaller(file, query)).toBe(false)
    query.mockRejectedValueOnce(new Error('xdg-mime unavailable'))
    expect(await hasDebInstaller(file, query)).toBe(false)
  })
  it('only updates an installed Mac bundle', () => {
    if (process.platform === 'win32') return
    for (const [bundle, binary] of [
      ['Rillo', 'Rillo'],
      ['Folio', 'Folio'],
      ['Folio', 'Rillo'],
    ]) {
      const suffix = '/' + bundle + '.app/Contents/MacOS/' + binary
      for (const path of ['/Applications', '/Users/me/Applications'])
        expect(installedMac(path + suffix, '/Users/me')).toBe(path + '/' + bundle + '.app')
      for (const path of ['/Volumes/Rillo', '/Users/me/Downloads', '/tmp', '/Applications/Sub'])
        expect(installedMac(path + suffix, '/Users/me')).toBeUndefined()
    }
    expect(installedMac('/Applications/Rillo.app/Contents/MacOS/Other')).toBeUndefined()
  })
  it('checks the real public Sigstore record and fails closed on tampering, replay or missing evidence', () => {
    expect(verifyRelease(release, proof).commit).toBe(commit)
    expect(verifyRelease(release, { attestations: [{ bundle: null }, { bundle }] }).commit).toBe(
      commit,
    )
    for (const change of [
      { name: 'different.exe' },
      { version: '1.3.0' },
      { hash: '0'.repeat(64) },
    ]) {
      expect(() => verifyRelease({ ...release, ...change }, proof)).toThrow(/signature/)
    }
    const tampered = structuredClone(proof)
    const env = tampered.attestations[0].bundle.dsseEnvelope
    env.payload = Buffer.from(
      Buffer.from(env.payload, 'base64').toString().replaceAll(commit, 'a'.repeat(40)),
    ).toString('base64')
    expect(() => verifyRelease(release, tampered)).toThrow(/signature/)
    expect(() => verifyRelease(release, {})).toThrow(/signature/)
    const unlogged = structuredClone(proof)
    unlogged.attestations[0].bundle.verificationMaterial.tlogEntries = []
    expect(() => verifyRelease(release, unlogged)).toThrow(/signature/)
  })
  it('restricts requests to GitHub and never follows an external redirect', async () => {
    const fetcher = vi
      .fn()
      .mockResolvedValueOnce(Response.json(latest))
      .mockResolvedValueOnce(Response.json(proof))
    vi.stubGlobal('fetch', fetcher)
    expect((await network.checkRelease('1.2.1', 'mac', 'arm64', signal))?.commit).toBe(commit)
    expect(fetcher.mock.calls.map((c) => c[0])).toEqual([
      'https://api.github.com/repos/mkuziuk/rillo/releases/latest',
      'https://api.github.com/repos/mkuziuk/rillo/attestations/sha256:' + release.hash,
    ])
    fetcher.mockResolvedValueOnce(
      new Response(null, { status: 302, headers: { location: 'https://example.org/not-github' } }),
    )
    await expect(network.checkRelease('1.2.1', 'mac', 'arm64', signal)).rejects.toThrow(
      /unexpected/,
    )
    expect(fetcher).toHaveBeenCalledTimes(3)
  })
  it('streams to a new folder, verifies bytes and refuses a modified download', async () => {
    const dir = await folder()
    const bytes = Buffer.from('test payload')
    const file: Release = {
      ...release,
      commit,
      name: 'Folio-Linux-arm64.deb',
      size: bytes.length,
      hash: createHash('sha256').update(bytes).digest('hex'),
    }
    vi.stubGlobal(
      'fetch',
      vi.fn().mockImplementation(() => Promise.resolve(new Response(bytes))),
    )
    const progress = vi.fn()
    const path = await network.download(file, dir, signal, progress)
    expect(await readFile(path)).toEqual(bytes)
    expect(progress).toHaveBeenCalledWith(expect.anything(), 100)
    await network.verifyFile(path, file)
    await writeFile(path, Buffer.alloc(bytes.length))
    await expect(network.verifyFile(path, file)).rejects.toThrow(/checksum/)
    await expect(
      network.download({ ...file, hash: '0'.repeat(64) }, dir, signal, progress),
    ).rejects.toThrow(/signed release/)
    await expect(network.download({ ...file, size: 1 }, dir, signal, progress)).rejects.toThrow(
      /larger/,
    )
    expect(await readdir(dir)).toHaveLength(1)
  })
  it.each(['setup', 'deb', 'zip', 'tar'] as const)(
    'hands off a verified %s only after the user acts and the reader is idle',
    async (kind) => {
      const downloads = await folder()
      const bytes = Buffer.from('small test installer')
      const name = fileName(kind, 'x64')
      vi.spyOn(network, 'checkRelease').mockResolvedValue({
        ...release,
        commit,
        name,
        size: bytes.length,
        hash: createHash('sha256').update(bytes).digest('hex'),
      })
      const fetcher = vi.fn(async () => new Response(new Uint8Array(bytes)))
      vi.stubGlobal('fetch', fetcher)
      const open = vi.fn(async (_file: string) => '')
      const reveal = vi.fn()
      const quit = vi.fn()
      let busy = true
      const controller = new Updates({
        current: '1.2.1',
        kind,
        arch: 'x64',
        open,
        reveal,
        quit,
        status: vi.fn(),
        busy: () => busy,
        downloads: () => downloads,
      })
      expect((await controller.run('check')).phase).toBe('available')
      expect(fetcher).not.toHaveBeenCalled()
      expect((await controller.run('prepare')).phase).toBe('ready')
      const [folderName] = await readdir(downloads)
      const changed = join(downloads, folderName, name)
      busy = false
      await writeFile(changed, Buffer.alloc(bytes.length))
      expect((await controller.run('install')).phase).toBe('error')
      expect(open).not.toHaveBeenCalled()
      expect(reveal).not.toHaveBeenCalled()
      expect(quit).not.toHaveBeenCalled()
      busy = true
      await controller.run('check')
      expect((await controller.run('prepare')).phase).toBe('ready')
      const file = join(
        downloads,
        (await readdir(downloads)).find((p) => p !== folderName)!,
        name,
      )
      expect(await readFile(file)).toEqual(bytes)
      if (process.platform === 'win32') {
        expect(await readFile(file + ':Zone.Identifier', 'utf8')).toContain('ZoneId=3')
      }
      expect((await controller.run('install')).detail).toContain('Finish')
      expect(open).not.toHaveBeenCalled()
      expect(reveal).not.toHaveBeenCalled()
      expect(quit).not.toHaveBeenCalled()
      busy = false
      if (kind === 'setup' || kind === 'deb') {
        open.mockResolvedValueOnce('No default installer')
        const fallback = await controller.run('install')
        expect(fallback.phase).toBe('ready')
        if (kind === 'deb') {
          expect(fallback.detail).toContain('sudo apt install ./' + name)
          expect(reveal).not.toHaveBeenCalled()
          await controller.run('reveal')
        }
        expect(reveal).toHaveBeenCalledWith(file)
        expect(quit).not.toHaveBeenCalled()
        await controller.run('install')
        expect(open).toHaveBeenLastCalledWith(file)
        expect(quit).toHaveBeenCalledTimes(kind === 'setup' ? 1 : 0)
      } else {
        await controller.run('install')
        expect(reveal).toHaveBeenCalledWith(file)
        expect(open).not.toHaveBeenCalled()
        expect(quit).not.toHaveBeenCalled()
      }
    },
  )
  it('does not perform concurrent checks, and allows cancellation and retries', async () => {
    const fetcher = vi
      .fn()
      .mockImplementationOnce(
        (_url, { signal }) =>
          new Promise((_, reject) => signal.addEventListener('abort', () => reject(signal.reason))),
      )
    vi.stubGlobal('fetch', fetcher)
    const quit = vi.fn(),
      open = vi.fn(),
      status = vi.fn()
    const controller = new Updates({
      current: '1.2.1',
      kind: 'mac',
      arch: 'arm64',
      open,
      quit,
      status,
      busy: () => false,
      downloads: () => '',
      reveal: vi.fn(),
    })
    const pending = controller.run('check')
    await controller.run('check')
    expect(fetcher).toHaveBeenCalledTimes(1)
    await controller.run('cancel')
    expect((await pending).phase).toBe('idle')
    fetcher.mockResolvedValueOnce(new Response(null, { status: 403 }))
    expect((await controller.run('check')).detail).toContain('limiting')
    fetcher.mockResolvedValueOnce(Response.json(latest)).mockResolvedValueOnce(Response.json(proof))
    expect((await controller.run('check')).phase).toBe('available')
    expect((await controller.run('install')).phase).toBe('available')
    expect((await controller.run('prepare')).phase).toBe('error')
    expect(open).not.toHaveBeenCalled()
    expect(quit).not.toHaveBeenCalled()
  })
})
