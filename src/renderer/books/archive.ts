import {
  BlobReader,
  BlobWriter,
  configure,
  TextWriter,
  Uint8ArrayReader,
  Uint8ArrayWriter,
  ZipReader,
  type FileEntry,
} from '@zip.js/zip.js'
import { Inflate, inflateSync } from 'fflate'
import { rasterSize } from './illustrationSize'
import type { EpubRanges } from './epubRanges'
configure({ useWebWorkers: false, useCompressionStream: true })
const maxSize = 200 * 1024 * 1024
export function validateEntries(entries: Array<{ size: number }>, sourceSize: number) {
  if (entries.length > 50000) throw new Error('This archive has too many entries.')
  const total = entries.reduce((sum, e) => sum + e.size, 0)
  if (entries.some((e) => e.size > maxSize) || total > Math.max(1_000_000_000, sourceSize * 120))
    throw new Error('This archive is too large to unpack safely.')
}
export function imageType(path: string) {
  const ext = path.split('.').at(-1)?.toLowerCase().split(/[?#]/)[0]
  if (
    !ext ||
    !['jpg', 'jpeg', 'png', 'gif', 'bmp', 'webp', 'avif', 'svg', 'jfif', 'ico'].includes(ext)
  )
    return ''
  return 'image/' + (ext === 'svg' ? 'svg+xml' : ext === 'jpg' || ext === 'jfif' ? 'jpeg' : ext)
}
export function hasImagePath(path: string) {
  return !/(^|\/)__MACOSX\/|(^|\/)\./.test(path) && !!imageType(path)
}
export async function unzip(file: Blob | EpubRanges, readingEbook = false) {
  // A reflowable EPUB reads hundreds of small files in spine order. Avoid
  // separate Blob requests for every ZIP header and text chapter. Keep
  // image-heavy archives on the streaming path to bound peak memory.
  const source = !(file instanceof Blob)
    ? file
    : readingEbook && file.size <= 32 * 1024 * 1024
      ? new Uint8ArrayReader(new Uint8Array(await file.arrayBuffer()))
      : new BlobReader(file)
  const zip = new ZipReader(source)
  const entries = (await zip.getEntries()).filter((e): e is FileEntry => !e.directory)
  validateEntries(
    entries.map((e) => ({ size: e.uncompressedSize })),
    file.size,
  )
  const files = new Map(entries.map((e) => [e.filename, e]))
  const lookup = (path: string) => {
    const raw = files.get(path)
    if (raw) return raw
    try {
      return files.get(decodeURI(path)) ?? files.get(decodeURIComponent(path))
    } catch {
      return
    }
  }
  // Setting up a pipeline of streams for each tiny XHTML or SVG file can
  // take longer than decoding the file. Let zip.js validate the local header,
  // method, extent and overlap before inflating into a bounded buffer.
  const small = (entry: FileEntry) =>
    readingEbook &&
    !entry.encrypted &&
    (entry.compressionMethod === 0 || entry.compressionMethod === 8) &&
    entry.compressedSize <= 128 * 1024 &&
    entry.uncompressedSize <= 512 * 1024
  async function compressed(entry: FileEntry, length: number) {
    await entry.getData(new Uint8ArrayWriter(), { checkOverlappingEntryOnly: true })
    return source.readUint8Array(entry.localDirectory!.dataOffset, length)
  }
  async function bytes(entry: FileEntry) {
    const data = await compressed(entry, entry.compressedSize)
    const result =
      entry.compressionMethod === 0
        ? data
        : inflateSync(data, {
            // The extra byte lets us detect output longer than the advertised size.
            out: new Uint8Array(entry.uncompressedSize + 1),
          })
    if (result.length !== entry.uncompressedSize) throw new Error('Invalid ZIP file entry size.')
    return result
  }
  // Many textbooks omit width and height even on thousands of tiny
  // equations. Read a bounded prefix to avoid creating a Blob and decoding
  // each one. The browser handles any header we don't recognize.
  async function pictureSize(name: string) {
    const entry = lookup(name)
    if (
      !entry ||
      entry.encrypted ||
      entry.compressedSize < 5 ||
      !['image/png', 'image/jpeg', 'image/gif'].includes(imageType(name)) ||
      (entry.compressionMethod !== 0 && entry.compressionMethod !== 8)
    )
      return
    if (small(entry) && entry.compressedSize <= 4096) return rasterSize(await bytes(entry))
    const prefix = await compressed(entry, Math.min(entry.compressedSize, 2048))
    if (entry.compressionMethod === 0) return rasterSize(prefix)
    // DEFLATE may start with a stored block for already-compressed photos.
    // The stream decoder waits for that entire block before emitting bytes.
    if ((prefix[0] & 6) === 0) {
      const header = new DataView(prefix.buffer, prefix.byteOffset, prefix.length)
      const length = header.getUint16(1, true)
      if (length + header.getUint16(3, true) !== 0xffff) return
      return rasterSize(prefix.subarray(5, 5 + length))
    }
    let size: ReturnType<typeof rasterSize>
    new Inflate((chunk) => {
      size = rasterSize(chunk)
    }).push(prefix, false)
    return size
  }
  const decoder = new TextDecoder()
  const loader = {
    entries,
    loadText: (name: string) => {
      const entry = lookup(name)
      if (!entry) return null
      if (small(entry)) return bytes(entry).then((data) => decoder.decode(data))
      return entry.getData(new TextWriter())
    },
    loadBlob: (name: string, type = imageType(name)) => {
      const entry = lookup(name)
      if (!entry) return null
      // A stored picture needs no inflater. Fetch its payload in one range
      // rather than streaming it through several independent local requests.
      const stored =
        readingEbook &&
        !entry.encrypted &&
        entry.compressionMethod === 0 &&
        entry.compressedSize === entry.uncompressedSize &&
        entry.compressedSize <= 4 * 1024 * 1024
      if (stored || small(entry))
        return bytes(entry).then((data) => new Blob([data.slice()], { type }))
      return entry.getData(new BlobWriter(type))
    },
    getSize: (name: string) => lookup(name)?.uncompressedSize ?? 0,
  }
  return {
    loader,
    files,
    pictureSize,
    close: () => {
      void zip.close()
    },
  }
}
export type ZipContents = Awaited<ReturnType<typeof unzip>>
