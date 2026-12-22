import { createHash } from 'node:crypto'
import { copyFile, link, lstat, mkdir, open, rm, type FileHandle } from 'node:fs/promises'
import { join } from 'node:path'
import type { Asset } from './journal'
import type { Remote } from './remote'
import { digest, isObjectId, Vault } from './vault'

export const blockSize = 4 * 1024 * 1024
export type Report = (message: string) => void

// Bounded reads allow a large textbook to fit on a small computer. No
// plaintext temporary file is ever placed inside the synchronized folder.
export class Objects {
  private present = new Set<string>()
  private verified = new Set<string>()
  private remaining?: number
  private sent = 0
  private received = 0
  constructor(
    private remote: Remote,
    private vault: Vault,
    private report: Report,
    private downloads?: string,
  ) {}

  async clearDownloads() {
    if (this.downloads) await rm(this.downloads, { recursive: true, force: true }).catch(() => {})
  }

  async upload(bytes: Uint8Array) {
    const id = this.vault.name(bytes)
    if (this.verified.has(id)) return id
    if (this.remaining === undefined) {
      this.remaining = (await this.remote.available()) ?? Infinity
      for (const name of await this.remote.list('objects')) this.present.add(name)
    }
    let existing = this.present.has(id)
    if (!existing) {
      const sealed = this.vault.seal(bytes)
      if (sealed.length > this.remaining)
        throw new Error(
          'There isn’t enough cloud space for this library. Free up space and try again.',
        )
      existing = !(await this.remote.put('objects/' + id, sealed))
      if (!existing) {
        this.remaining -= sealed.length
        this.sent += bytes.length
        this.report('Uploading · ' + Math.ceil(this.sent / 1e6) + ' MB')
      }
    }
    // A previous connection may have failed halfway through a PUT. A
    // listing alone is insufficient proof that a retry can reuse a block.
    if (existing) {
      const sealed = await this.remote.read('objects/' + id, bytes.length + 28)
      if (!sealed) throw new Error('A sync file hasn’t finished uploading.')
      this.vault.open(id, sealed)
    }
    this.verified.add(id)
    return id
  }

  async putBuffer(data: Uint8Array): Promise<Asset> {
    const parts: string[] = []
    for (let i = 0; i < data.length; i += blockSize)
      parts.push(await this.upload(data.subarray(i, i + blockSize)))
    return { bytes: data.length, parts }
  }

  async putFile(path: string, expected?: string): Promise<Asset> {
    const info = await lstat(path)
    if (!info.isFile() || !info.size) throw new Error('A book file is missing or unreadable.')
    const file = await open(path, 'r')
    const parts: string[] = []
    const hash = createHash('sha256')
    try {
      const data = Buffer.allocUnsafe(Math.min(info.size, blockSize))
      let offset = 0
      while (offset < info.size) {
        this.remote.signal.throwIfAborted()
        const length = Math.min(info.size - offset, blockSize)
        let filled = 0
        while (filled < length) {
          const { bytesRead } = await file.read(data, filled, length - filled)
          if (!bytesRead) throw new Error('A book changed during sync. Try again.')
          filled += bytesRead
        }
        const bytes = data.subarray(0, filled)
        hash.update(bytes)
        parts.push(await this.upload(bytes))
        offset += filled
      }
      if (expected && hash.digest('hex') !== expected)
        throw new Error(
          'A book no longer matches the imported file. Check the original before syncing.',
        )
      return { bytes: info.size, parts }
    } finally {
      await file.close()
    }
  }

  private async *chunks(asset: Asset, file?: FileHandle) {
    if (
      !Number.isSafeInteger(asset.bytes) ||
      asset.bytes <= 0 ||
      !Array.isArray(asset.parts) ||
      asset.parts.length !== Math.ceil(asset.bytes / blockSize)
    )
      throw new Error('Invalid sync file size.')
    const info = await file?.stat()
    let cached = info?.size ?? 0
    let remaining = asset.bytes
    for (const id of asset.parts) {
      this.remote.signal.throwIfAborted()
      if (!isObjectId(id)) throw new Error('Invalid sync object.')
      const offset = asset.bytes - remaining
      const length = Math.min(blockSize, remaining)
      // Partial downloads live only in the local profile. Recheck each
      // block against its authenticated name before trusting it on resume.
      if (file && cached >= offset + length && cached <= asset.bytes) {
        const bytes = Buffer.allocUnsafe(length)
        const result = await file.read(bytes, 0, length, offset)
        if (result.bytesRead === length && this.vault.name(bytes) === id) {
          remaining -= length
          yield bytes
          continue
        }
      }
      if (file && cached > offset) {
        if (info!.nlink > 1) throw new Error('A staged book changed during sync. Try again.')
        await file.truncate(offset)
        cached = offset
      }
      const data = await this.remote.read('objects/' + id, blockSize + 28)
      if (!data)
        throw new Error('Waiting for a book or attachment to finish uploading. Try again shortly.')
      const chunk = this.vault.open(id, data)
      if (chunk.length !== length) throw new Error('A file is incomplete.')
      if (file) await file.writeFile(chunk)
      remaining -= chunk.length
      this.received += chunk.length
      this.report('Downloading · ' + Math.ceil(this.received / 1e6) + ' MB')
      yield chunk
    }
  }

  async getBuffer(asset: Asset, max: number) {
    if (asset.bytes > max) throw new Error('The synced item is too large.')
    const parts: Buffer[] = []
    for await (const chunk of this.chunks(asset)) parts.push(chunk)
    return Buffer.concat(parts)
  }

  async getFile(path: string, asset: Asset, expected?: string) {
    const hash = createHash('sha256')
    let source = path
    if (this.downloads) {
      await mkdir(this.downloads, { mode: 0o700, recursive: true })
      source = join(this.downloads, digest(JSON.stringify(asset)))
      const info = await lstat(source).catch((e) => {
        if (e.code !== 'ENOENT') throw e
        return undefined
      })
      if (info && !info.isFile()) throw new Error('Unexpected file in the local download folder.')
      if (info && info.nlink > 1 && info.size !== asset.bytes) await rm(source)
    }
    const file = await open(source, this.downloads ? 'a+' : 'wx+', 0o600)
    try {
      for await (const chunk of this.chunks(asset, file)) hash.update(chunk)
      if (expected && hash.digest('hex') !== expected)
        throw new Error(
          'The downloaded file doesn’t match its original. The local copy wasn’t replaced.',
        )
      await file.sync()
    } finally {
      await file.close()
    }
    if (source !== path) {
      try {
        await link(source, path)
      } catch {
        await copyFile(source, path)
      }
    }
  }
}
