import { HttpRangeReader, Reader } from '@zip.js/zip.js'
import { sourceURL, type FileInfo } from '../../shared/model'

// zip.js requests headers and payloads separately. Reuse adjacent reads so
// opening a book costs one local request per region, not several per chapter.
// The cache belongs to one open file and never survives an edit or a reopen.
const blockSize = 64 * 1024
const cacheBlocks = 64

export class EpubRanges extends Reader<Reader<unknown>> {
  private cache = new Map<number, Promise<Uint8Array>>()

  constructor(private file: Reader<unknown>) {
    super(file)
    this.size = file.size
  }

  private async read(start: number, size: number) {
    const bytes = await this.file.readUint8Array(start, size)
    if (bytes.length !== size) throw new Error('Incomplete ZIP file range.')
    return bytes
  }

  private block(start: number) {
    let pending = this.cache.get(start)
    if (pending) this.cache.delete(start)
    else {
      pending = this.read(start, Math.min(blockSize, this.size - start))
      pending.catch(() => {
        if (this.cache.get(start) === pending) this.cache.delete(start)
      })
      if (this.cache.size === cacheBlocks) this.cache.delete(this.cache.keys().next().value!)
    }
    this.cache.set(start, pending)
    return pending
  }

  async readUint8Array(offset: number, length: number) {
    if (!Number.isSafeInteger(offset) || offset < 0 || !Number.isSafeInteger(length) || length < 0)
      throw new Error('Invalid ZIP file range.')
    const size = Math.min(length, this.size - offset)
    if (size <= 0) return new Uint8Array()
    if (size > blockSize) return this.read(offset, size)
    const within = offset % blockSize
    const start = offset - within
    const first = await this.block(start)
    if (within + size <= first.length) return first.slice(within, within + size)
    const remaining = within + size - first.length
    const second = await this.block(start + blockSize)
    const bytes = new Uint8Array(size)
    bytes.set(first.subarray(within))
    bytes.set(second.subarray(0, remaining), size - remaining)
    return bytes
  }
}

export async function epubRanges(info: FileInfo, metadata: boolean, signal?: AbortSignal) {
  if (info.format !== 'calibre' && !['epub', 'kepub', 'ibooks'].includes(info.extension)) return
  // Metadata needs only the container, navigation and cover. For reading,
  // keep small books in memory to avoid extra IPC and disk round trips.
  if ((info.contentSize ?? info.size) <= (metadata ? 2 : 32) * 1024 * 1024) return
  const file = new HttpRangeReader(new URL(sourceURL(info.id), location.href), {
    fetch: (url, init) => fetch(url, { ...init, signal }),
  })
  await file.init?.()
  const ranges = new EpubRanges(file)
  const header = await ranges.readUint8Array(0, 2)
  // Preserve the usual format detection for files with the wrong extension.
  if (header[0] === 80 && header[1] === 75) return ranges
}
