import { afterEach, describe, expect, it, vi } from 'vitest'
import { createHash } from 'node:crypto'
import { mkdtemp, readdir, readFile, rm, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import {
  candidate,
  fileName,
  isNewer,
  updateKind,
  verifyRelease,
  type Release,
} from '../src/main/updates/release'
import { checkRelease, download, verifyFile } from '../src/main/updates/network'
import { Updates } from '../src/main/updates/controller'
import { installedMac } from '../src/main/updates/mac'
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

describe('stable Folio updates', () => {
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
  it('selects the installed format and architecture for all ten official artifacts', () => {
    for (const arch of ['x64', 'arm64']) {
      expect(fileName(updateKind('darwin', false), arch)).toBe('Folio-macOS-' + arch + '.dmg')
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
  it('only updates an installed Mac bundle', () => {
    if (process.platform === 'win32') return
    const binary = '/Folio.app/Contents/MacOS/Folio'
    for (const path of ['/Applications', '/Users/me/Applications'])
      expect(installedMac(path + binary, '/Users/me')).toBe(path + '/Folio.app')
    for (const path of ['/Volumes/Folio', '/Users/me/Downloads', '/tmp', '/Applications/Sub'])
      expect(installedMac(path + binary, '/Users/me')).toBeUndefined()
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
    expect((await checkRelease('1.2.1', 'mac', 'arm64', signal))?.commit).toBe(commit)
    expect(fetcher.mock.calls.map((c) => c[0])).toEqual([
      'https://api.github.com/repos/mkuziuk/folio/releases/latest',
      'https://api.github.com/repos/mkuziuk/folio/attestations/sha256:' + release.hash,
    ])
    fetcher.mockResolvedValueOnce(
      new Response(null, { status: 302, headers: { location: 'https://example.org/not-github' } }),
    )
    await expect(checkRelease('1.2.1', 'mac', 'arm64', signal)).rejects.toThrow(/unexpected/)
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
    const path = await download(file, dir, signal, progress)
    expect(await readFile(path)).toEqual(bytes)
    expect(progress).toHaveBeenCalledWith(expect.anything(), 100)
    await verifyFile(path, file)
    await writeFile(path, Buffer.alloc(bytes.length))
    await expect(verifyFile(path, file)).rejects.toThrow(/checksum/)
    await expect(
      download({ ...file, hash: '0'.repeat(64) }, dir, signal, progress),
    ).rejects.toThrow(/signed release/)
    await expect(download({ ...file, size: 1 }, dir, signal, progress)).rejects.toThrow(/larger/)
    expect(await readdir(dir)).toHaveLength(1)
  })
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
