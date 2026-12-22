import { describe, expect, it, vi } from 'vitest'
import { AccessDenied, WebDAV, endpoint, listing, marker } from '../src/main/sync/remote'
import { createLibrary, inspect, testConnection } from '../src/main/sync/engine'
import { Vault } from '../src/main/sync/vault'
import { Objects } from '../src/main/sync/objects'
import type { SyncLogin } from '../src/shared/sync'

const koofr: SyncLogin = {
  provider: 'koofr',
  username: 'reader@example.org',
  password: 'for testing only',
}
const root = 'https://app.koofr.net/dav/Koofr/Rillo/'
const custom = (address: string): SyncLogin => ({ ...koofr, provider: 'webdav', address })
const signal = new AbortController().signal
const status = (n: number) => new Response(null, { status: n })
const row = (href: string, quota?: number, result = '200 OK') =>
  '<d:response><d:href>' +
  href +
  '</d:href><d:propstat><d:prop><d:resourcetype/>' +
  (quota === undefined ? '' : '<d:quota-available-bytes>' + quota + '</d:quota-available-bytes>') +
  '</d:prop><d:status>HTTP/1.1 ' +
  result +
  '</d:status></d:propstat></d:response>'
const xml = (rows: string) =>
  Buffer.from(
    '<?xml version="1.0" encoding="utf-8"?><d:multistatus xmlns:d="DAV:">' +
      rows +
      '</d:multistatus>',
  )

describe('WebDAV transfers', () => {
  it('uses the fixed Koofr endpoint, authorizes only the selected host, and round-trips encrypted files', async () => {
    const files = new Map<string, Buffer>()
    const collections = new Set<string>()
    const methods = new Set<string>()
    let available = 10_000_000_000
    const fetchDAV: typeof fetch = async (url, options) => {
      const headers = new Headers(options!.headers)
      expect(headers.get('Authorization')).toBe(
        'Basic ' + Buffer.from(koofr.username + ':' + koofr.password).toString('base64'),
      )
      expect(options!.redirect).toBe('manual')
      expect(String(url).startsWith(root)).toBe(true)
      const path = String(url).slice(root.length)
      methods.add(options!.method!)
      switch (options!.method) {
        case 'MKCOL':
          if (collections.has(path)) return status(405)
          collections.add(path)
          return status(201)
        case 'PUT':
          expect(headers.get('If-None-Match')).toBe('*')
          if (files.has(path)) return status(412)
          files.set(path, Buffer.from(options!.body as Uint8Array))
          return status(201)
        case 'DELETE':
          files.delete(path)
          return status(204)
        case 'GET':
          return files.has(path)
            ? new Response(new Uint8Array(files.get(path)!))
            : new Response('missing'.repeat(1000), { status: 404 })
        case 'PROPFIND': {
          expect(headers.get('Depth')).toBe(path ? '1' : '0')
          expect(headers.get('Content-Type')).toContain('application/xml')
          expect(collections.has(path)).toBe(true)
          const children = [...files.keys()]
            .filter((name) => name.startsWith(path))
            .map((name) => row(root + name))
            .join('')
          const body = xml(row(root + path, available) + (path ? children : ''))
          return new Response(new Uint8Array(body), { status: 207 })
        }
        default:
          throw new Error('Unexpected request')
      }
    }
    const remote = new WebDAV({ ...koofr, address: 'https://another.invalid/' }, signal, fetchDAV)
    expect(await inspect(remote)).toBeNull()
    const vault = new Vault()
    await createLibrary(remote, vault)
    await testConnection(remote, vault)
    expect(await inspect(remote)).toEqual(vault.header)
    expect(await remote.put(marker, Buffer.from('replace'))).toBe(false)
    expect(await remote.available()).toBe(available)
    const source = Buffer.from('A note on the Euler–Lagrange equation.')
    const objects = () => new Objects(remote, vault, () => {})
    const file = await objects().putBuffer(source)
    expect(await remote.list('objects')).toEqual(file.parts)
    expect(await objects().getBuffer(file, 1000)).toEqual(source)
    expect(await objects().putBuffer(source)).toEqual(file)
    const object = 'objects/' + file.parts[0]
    expect(files.get(object)!.includes(source)).toBe(false)
    files.set(object, Buffer.from('partial'))
    await expect(objects().putBuffer(source)).rejects.toThrow('damaged')
    available = 1
    await expect(objects().putBuffer(Buffer.from('new file'))).rejects.toThrow('cloud space')
    expect([...methods].sort()).toEqual(['DELETE', 'GET', 'MKCOL', 'PROPFIND', 'PUT'])
    expect([...files.keys()].sort()).toEqual([marker, object])
  })

  it('allows HTTPS custom folders and parses only direct children, with optional quota support', () => {
    const base = endpoint(custom('https://drive.example.com/My Books'))
    expect(base).toBe('https://drive.example.com/My%20Books/')
    const a = 'a'.repeat(64),
      b = 'b'.repeat(64),
      c = 'c'.repeat(64)
    const rows =
      row('/My%20Books', 0, '404 Not Found') +
      row(base + a) +
      row(a) +
      row('/My%20Books/' + b) +
      row('https://other.invalid/My%20Books/' + c) +
      row('/My%20Books/sub/' + c) +
      row('/My%20Books/' + c + '.tmp')
    expect(listing(xml(rows), base)).toEqual({ names: [a, b], quota: undefined })
    expect(listing(xml(row(base, 0)), base).quota).toBe(0)
    expect(listing(xml(row(base, -1)), base).quota).toBeUndefined()
    expect(() => listing(xml(row('/other/folder')), base)).toThrow('WebDAV')
    expect(() => listing(Buffer.from('<html>login</html>'), base)).toThrow('WebDAV')
    expect(() => listing(Buffer.from('<!DOCTYPE root><root/>'), base)).toThrow('WebDAV')
    for (const address of [
      'http://drive.invalid',
      'file:///tmp',
      'https://user:pass@drive.invalid',
      'https://drive.invalid?key=value',
      'https://drive.invalid#hash',
    ]) {
      expect(() => endpoint(custom(address))).toThrow('HTTPS')
    }
  })

  it('fails closed on redirect, authentication, rate limiting, storage and length errors', async () => {
    const request = vi.fn<typeof fetch>()
    const remote = new WebDAV(koofr, signal, request)
    request.mockResolvedValueOnce(
      new Response(null, { status: 302, headers: { Location: 'https://another.invalid/' } }),
    )
    await expect(inspect(remote)).rejects.toThrow('credentials')
    expect(request).toHaveBeenCalledOnce()
    for (const code of [401, 403]) {
      request.mockResolvedValueOnce(status(code))
      await expect(inspect(remote)).rejects.toBeInstanceOf(AccessDenied)
    }
    request.mockResolvedValueOnce(status(429))
    await expect(inspect(remote)).rejects.toThrow('limiting')
    request.mockResolvedValueOnce(status(507))
    await expect(remote.put(marker, Buffer.alloc(1))).rejects.toThrow('full')
    request.mockResolvedValueOnce(new Response('x'.repeat(1025)))
    await expect(inspect(remote)).rejects.toThrow('too large')
    request.mockResolvedValueOnce(new Response('x', { headers: { 'Content-Length': '1025' } }))
    await expect(inspect(remote)).rejects.toThrow('too large')
    request.mockClear()
    await expect(remote.read('../private', 100)).rejects.toThrow('Invalid')
    await expect(remote.put('objects/invalid', Buffer.alloc(1))).rejects.toThrow('Invalid')
    await expect(remote.remove('Rillo')).rejects.toThrow('Invalid')
    const cancelled = new WebDAV(koofr, AbortSignal.abort(), request)
    await expect(inspect(cancelled)).rejects.toMatchObject({ name: 'AbortError' })
    expect(request).not.toHaveBeenCalled()
  })
})
