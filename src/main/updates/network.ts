import { createHash } from 'node:crypto'
import { createReadStream, createWriteStream } from 'node:fs'
import { lstat, mkdir, mkdtemp, rename, rm, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { Readable } from 'node:stream'
import { pipeline } from 'node:stream/promises'
import type { UpdateKind } from '../../shared/updates'
import { api, candidate, project, UpdateError, verifyRelease, type Release } from './release'

const assetHosts = new Set([
  'github.com',
  'release-assets.githubusercontent.com',
  'objects.githubusercontent.com',
])
type Report = (message: string, percent?: number) => void

async function request(url: string, signal: AbortSignal, asset: boolean) {
  // Ignore all URLs supplied by the release body. Resolve only the fixed GitHub
  // endpoints and GitHub's HTTPS asset redirects. Never forward credentials.
  for (let hop = 0; hop < 4; hop++) {
    const target = new URL(url)
    if (
      target.protocol !== 'https:' ||
      target.username ||
      target.password ||
      target.port ||
      !(asset ? assetHosts.has(target.hostname) : target.hostname === 'api.github.com')
    )
      break
    const response = await fetch(url, {
      signal,
      redirect: 'manual',
      credentials: 'omit',
      headers: {
        'User-Agent': 'Rillo-Reader',
        Accept: asset ? 'application/octet-stream' : 'application/vnd.github+json',
      },
    })
    if (response.status === 200 && response.body) return response
    await response.body?.cancel()
    if ([301, 302, 303, 307, 308].includes(response.status) && response.headers.has('location')) {
      url = new URL(response.headers.get('location')!, url).href
      continue
    }
    if (response.status === 403 || response.status === 429)
      throw new UpdateError('GitHub is limiting update checks. Please try again later.')
    throw new UpdateError('The release is temporarily unavailable. Try again later.')
  }
  throw new UpdateError('Rillo refused an unexpected update address.')
}

async function metadata(path: string, signal: AbortSignal): Promise<unknown> {
  const response = await request(
    api + path,
    AbortSignal.any([signal, AbortSignal.timeout(20000)]),
    false,
  )
  return readMetadata(response)
}

export async function readMetadata(response: Response): Promise<unknown> {
  const chunks: Uint8Array[] = []
  let length = 0
  for await (const chunk of response.body!) {
    length += chunk.byteLength
    if (length > 2 * 1024 * 1024) throw new UpdateError('Unexpected update metadata.')
    chunks.push(chunk)
  }
  return JSON.parse(Buffer.concat(chunks).toString('utf8'))
}

export async function checkRelease(
  current: string,
  kind: UpdateKind,
  arch: string,
  signal: AbortSignal,
) {
  const found = candidate(await metadata('/releases/latest', signal), current, kind, arch)
  if (!found) return null
  return verifyRelease(found, await metadata('/attestations/sha256:' + found.hash, signal))
}

export async function verifyFile(path: string, release: Release) {
  const info = await lstat(path)
  if (!info.isFile() || info.size !== release.size)
    throw new UpdateError('The update file has changed. Download it again.')
  const digest = createHash('sha256')
  for await (const data of createReadStream(path)) digest.update(data)
  if (digest.digest('hex') !== release.hash)
    throw new UpdateError('The update checksum did not match. Download it again.')
}

export async function download(
  release: Release,
  downloads: string,
  signal: AbortSignal,
  report: Report,
) {
  await mkdir(downloads, { recursive: true })
  const folder = await mkdtemp(join(downloads, 'Rillo ' + release.version + '-'))
  const file = join(folder, release.name)
  const partial = file + '.part'
  const url = project + '/releases/download/v' + release.version + '/' + release.name
  try {
    const response = await request(
      url,
      AbortSignal.any([signal, AbortSignal.timeout(15 * 60 * 1000)]),
      true,
    )
    const hash = createHash('sha256')
    let received = 0,
      last = -1
    async function* chunks() {
      for await (const chunk of response.body!) {
        received += chunk.byteLength
        if (received > release.size)
          throw new UpdateError('The update is larger than expected. Download stopped.')
        hash.update(chunk)
        const percent = Math.floor((received * 100) / release.size)
        if (percent !== last) report('Downloading Rillo ' + release.version, percent)
        last = percent
        yield chunk
      }
    }
    await pipeline(
      Readable.from(chunks()),
      createWriteStream(partial, { flags: 'wx', mode: 0o600 }),
      {
        signal,
      },
    )
    if (received !== release.size || hash.digest('hex') !== release.hash)
      throw new UpdateError('The download did not match the signed release. Nothing was installed.')
    // Preserve the operating system's normal checks for internet downloads.
    if (process.platform === 'win32')
      await writeFile(
        partial + ':Zone.Identifier',
        '[ZoneTransfer]\r\nZoneId=3\r\nHostUrl=' + url + '\r\n',
      )
    signal.throwIfAborted()
    await rename(partial, file)
    return file
  } catch (error) {
    await rm(folder, { recursive: true, force: true }).catch(() => {})
    throw error
  }
}
