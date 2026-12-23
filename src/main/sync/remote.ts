import { randomUUID } from 'node:crypto'
import { constants } from 'node:fs'
import { copyFile, lstat, open, mkdir, link, readdir, rm } from 'node:fs/promises'
import { join } from 'node:path'
import { DOMParser } from '@xmldom/xmldom'
import type { SyncLogin } from '../../shared/sync'
import { isObjectId } from './vault'

export type Destination = SyncLogin | { provider: 'folder'; directory: string }
export const koofrAddress = 'https://app.koofr.net/dav/Koofr/'
export const marker = 'library.rillo'
export const missing =
  'The shared library is missing. Reconnect the original folder. Your local library is safe.'
const tooLarge = 'This sync response is too large. Check the selected folder and try again.'
const invalid = 'This doesn’t look like a WebDAV folder. Check the server address.'

export interface Remote {
  signal: AbortSignal
  create(directory: '' | 'changes' | 'objects'): Promise<boolean>
  read(path: string, limit: number): Promise<Buffer | null>
  put(path: string, bytes: Buffer): Promise<boolean>
  list(directory: 'changes' | 'objects'): Promise<string[]>
  remove(path: string): Promise<void>
  available(): Promise<number | undefined>
}

// A cloud-backed folder can block a filesystem call long after cancellation.
// Stop waiting for the result so local choices (manual schedule, disconnect,
// cancel pairing) can be saved before quit. Providers still receive the same signal
// for cleanup. A late reply cannot advance the interrupted sync.
export function interruptible(remote: Remote): Remote {
  const { signal } = remote
  async function wait<T>(start: () => Promise<T>) {
    signal.throwIfAborted()
    const interrupted = Promise.withResolvers<never>()
    const cancel = () => interrupted.reject(signal.reason)
    signal.addEventListener('abort', cancel, { once: true })
    try {
      return await Promise.race([start(), interrupted.promise])
    } finally {
      signal.removeEventListener('abort', cancel)
    }
  }
  return {
    signal,
    create: (folder) => wait(() => remote.create(folder)),
    read: (path, limit) => wait(() => remote.read(path, limit)),
    put: (path, bytes) => wait(() => remote.put(path, bytes)),
    list: (folder) => wait(() => remote.list(folder)),
    remove: (path) => wait(() => remote.remove(path)),
    available: () => wait(() => remote.available()),
  }
}

export function endpoint(login: SyncLogin) {
  let url: URL
  try {
    url = new URL(login.provider === 'koofr' ? koofrAddress : (login.address ?? ''))
  } catch {
    throw new Error('Enter the full HTTPS address of your WebDAV folder.')
  }
  if (
    url.protocol !== 'https:' ||
    url.username ||
    url.password ||
    url.href.includes('?') ||
    url.href.includes('#')
  )
    throw new Error('Use an HTTPS folder address without a password, query or fragment.')
  if (!url.pathname.endsWith('/')) url.pathname += '/'
  return url.href
}

function pathParts(path: string) {
  if (
    path !== marker &&
    !/^(?:changes|objects)\/[a-f0-9]{64}$/.test(path) &&
    !/^(?:request|approval)-[A-F0-9]{16}$/.test(path) &&
    !/^test-[a-f0-9-]{36}$/.test(path)
  )
    throw new Error('Invalid sync file name.')
  return path.split('/')
}

function temporary(path: string) {
  pathParts(path)
  if (path === marker || path.includes('/'))
    throw new Error('Only temporary sync files can be removed.')
}

async function folderOnly(path: string) {
  const stat = await lstat(path)
  if (!stat.isDirectory() || stat.isSymbolicLink())
    throw new Error('Choose a regular folder for library sync.')
}

function isMissing(e: unknown) {
  return (e as NodeJS.ErrnoException).code === 'ENOENT'
}

// A folder picker grants access to a parent, never to filenames from the
// remote catalog. Files are immutable. Publish only after closing the writer.
export class FolderRemote implements Remote {
  private root: string
  constructor(
    private parent: string,
    readonly signal: AbortSignal,
  ) {
    this.root = join(parent, 'Rillo')
  }

  async create(directory: string) {
    this.signal.throwIfAborted()
    await folderOnly(this.parent)
    if (directory) await folderOnly(this.root)
    const dir = join(this.root, directory)
    try {
      await mkdir(dir, { mode: 0o700 })
      return true
    } catch (e) {
      if ((e as NodeJS.ErrnoException).code !== 'EEXIST') throw e
      await folderOnly(dir)
      return false
    }
  }

  private async target(path: string) {
    this.signal.throwIfAborted()
    const parts = pathParts(path)
    await folderOnly(this.root)
    if (parts.length > 1) await folderOnly(join(this.root, parts[0]))
    return join(this.root, ...parts)
  }

  async read(path: string, limit: number) {
    try {
      const file = await this.target(path)
      const info = await lstat(file)
      if (!info.isFile() || info.isSymbolicLink() || info.size > limit)
        throw new Error('Unexpected file in the sync folder.')
      const handle = await open(file, 'r')
      try {
        const actual = await handle.stat()
        if (
          !actual.isFile() ||
          actual.size > limit ||
          actual.ino !== info.ino ||
          actual.dev !== info.dev
        )
          throw new Error('The sync folder changed. Try again.')
        const data = Buffer.alloc(actual.size)
        let offset = 0
        while (offset < data.length) {
          this.signal.throwIfAborted()
          const { bytesRead } = await handle.read(data, offset, data.length - offset)
          if (!bytesRead) throw new Error('The sync file hasn’t finished downloading.')
          offset += bytesRead
        }
        return data
      } finally {
        await handle.close()
      }
    } catch (e) {
      if (isMissing(e)) return null
      throw e
    }
  }

  async put(path: string, bytes: Buffer) {
    const file = await this.target(path)
    const tmp = file + '.' + randomUUID() + '.tmp'
    const handle = await open(tmp, 'wx', 0o600)
    try {
      try {
        await handle.writeFile(bytes, { signal: this.signal })
        await handle.sync()
      } finally {
        await handle.close()
      }
      this.signal.throwIfAborted()
      try {
        await link(tmp, file)
      } catch (e) {
        const code = (e as NodeJS.ErrnoException).code
        if (!code || !['EPERM', 'ENOTSUP', 'EOPNOTSUPP', 'ENOSYS', 'EXDEV'].includes(code)) throw e
        // Some cloud providers and exFAT volumes cannot link. An exclusive
        // copy still prevents overwrite. Readers authenticate every block.
        await copyFile(tmp, file, constants.COPYFILE_EXCL)
      }
      return true
    } catch (e) {
      if ((e as NodeJS.ErrnoException).code === 'EEXIST') return false
      throw e
    } finally {
      await rm(tmp, { force: true })
    }
  }

  async list(directory: string) {
    this.signal.throwIfAborted()
    await folderOnly(this.root)
    const dir = join(this.root, directory)
    await folderOnly(dir)
    return (await readdir(dir)).filter((name) => isObjectId(name))
  }

  async remove(path: string) {
    temporary(path)
    await rm(await this.target(path), { force: true })
  }

  async available() {
    return undefined
  }
}

async function limited(response: Response, max: number) {
  const parts: Uint8Array[] = []
  let size = 0
  if (Number(response.headers.get('content-length')) > max) {
    await response.body?.cancel()
    throw new Error(tooLarge)
  }
  if (response.body)
    for await (const part of response.body) {
      size += part.length
      if (size > max) throw new Error(tooLarge)
      parts.push(part)
    }
  return Buffer.concat(parts)
}

export class AccessDenied extends Error {}

function davError(status: number) {
  if (status === 401 || status === 403)
    return new AccessDenied(
      'Access denied. Check your account and app password, and make sure the folder is writable.',
    )
  if (status === 429) return new Error('The server is limiting requests. Wait before trying again.')
  if (status === 507) return new Error('Cloud storage is full. Free up space, then sync again.')
  if (status >= 300 && status < 400)
    return new Error('Use the final WebDAV folder URL. Rillo won’t forward credentials.')
  if (status === 404 || status === 409)
    return new Error('The WebDAV folder is missing. Check the address.')
  return new Error('The WebDAV server returned HTTP ' + status + '. Try again later.')
}

// Never follow hrefs from an untrusted DAV server. Only use literal
// content IDs in immediate children of the requested collection.
export function listing(bytes: Buffer, url: string) {
  const xml = bytes.toString()
  if (/<!DOCTYPE|<!ENTITY/i.test(xml)) throw new Error(invalid)
  const doc = new DOMParser({
    onError: () => {
      throw new Error(invalid)
    },
  }).parseFromString(xml, 'application/xml')
  if (
    doc.documentElement?.localName !== 'multistatus' ||
    doc.documentElement.namespaceURI !== 'DAV:'
  )
    throw new Error(invalid)
  const base = new URL(url)
  const prefix = decodeURIComponent(base.pathname)
  const names = new Set<string>()
  let quota: number | undefined
  let found = false
  for (const row of Array.from(doc.getElementsByTagNameNS('DAV:', 'response'))) {
    const href = row.getElementsByTagNameNS('DAV:', 'href')[0]?.textContent
    if (!href) continue
    const location = new URL(href, base)
    if (location.origin !== base.origin) continue
    const path = decodeURIComponent(location.pathname)
    if (path === prefix || path + '/' === prefix) {
      found = true
      for (const props of Array.from(row.getElementsByTagNameNS('DAV:', 'propstat'))) {
        const status = props.getElementsByTagNameNS('DAV:', 'status')[0]?.textContent
        if (status && !/\s2\d\d\b/.test(status)) continue
        const value = props.getElementsByTagNameNS('DAV:', 'quota-available-bytes')[0]?.textContent
        if (value && /^\d+$/.test(value.trim())) quota = Number(value)
      }
    } else if (path.startsWith(prefix) && isObjectId(path.slice(prefix.length))) {
      names.add(path.slice(prefix.length))
    }
  }
  if (!found) throw new Error(invalid)
  return { names: [...names], quota }
}

export class WebDAV implements Remote {
  private root: string
  private auth: string

  constructor(
    login: SyncLogin,
    readonly signal: AbortSignal,
    private request = fetch,
  ) {
    if (!login.username.trim() || login.username.includes(':') || !login.password)
      throw new Error('Enter your account and app password.')
    this.root = endpoint(login) + 'Rillo/'
    this.auth =
      'Basic ' + Buffer.from(login.username.trim() + ':' + login.password).toString('base64')
  }

  private async send(
    method: string,
    path: string,
    allowed: number[],
    limit = 0,
    body?: Buffer,
    extra?: Record<string, string>,
  ) {
    this.signal.throwIfAborted()
    const headers = { Authorization: this.auth, 'User-Agent': 'Rillo-Reader', ...extra }
    const response = await this.request(this.root + path, {
      method,
      headers,
      body: body && new Uint8Array(body),
      redirect: 'manual',
      credentials: 'omit',
      signal: AbortSignal.any([
        this.signal,
        AbortSignal.timeout(method === 'GET' || method === 'PUT' ? 120000 : 30000),
      ]),
    })
    if (!allowed.includes(response.status) || !limit || response.status === 404) {
      await response.body?.cancel()
      if (!allowed.includes(response.status)) throw davError(response.status)
      return { status: response.status, data: Buffer.alloc(0) }
    }
    return { status: response.status, data: await limited(response, limit) }
  }

  async create(directory: string) {
    const { status } = await this.send('MKCOL', directory ? directory + '/' : '', [201, 405])
    return status === 201
  }

  async read(path: string, limit: number) {
    pathParts(path)
    const { status, data } = await this.send('GET', path, [200, 404], limit)
    return status === 404 ? null : data
  }

  async put(path: string, bytes: Buffer) {
    pathParts(path)
    const { status } = await this.send('PUT', path, [200, 201, 204, 412], 0, bytes, {
      'Content-Type': 'application/octet-stream',
      'If-None-Match': '*',
    })
    return status !== 412
  }

  private async properties(path: string, depth: string) {
    const property = depth === '0' ? '<D:quota-available-bytes/>' : '<D:resourcetype/>'
    const body = Buffer.from(
      '<D:propfind xmlns:D="DAV:"><D:prop>' + property + '</D:prop></D:propfind>',
    )
    const result = await this.send('PROPFIND', path, [207], 16 * 1024 * 1024, body, {
      Depth: depth,
      'Content-Type': 'application/xml; charset=utf-8',
    })
    return listing(result.data, this.root + path)
  }

  async available() {
    return (await this.properties('', '0')).quota
  }

  async list(directory: string) {
    return (await this.properties(directory + '/', '1')).names
  }

  async remove(path: string) {
    temporary(path)
    await this.send('DELETE', path, [200, 204, 404])
  }
}

export function connect(destination: Destination, signal: AbortSignal): Remote {
  return destination.provider === 'folder'
    ? new FolderRemote(destination.directory, signal)
    : new WebDAV(destination, signal)
}
