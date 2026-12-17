import {
  BlobReader,
  BlobWriter,
  configure,
  TextWriter,
  ZipReader,
  type FileEntry,
} from '@zip.js/zip.js'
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
export async function unzip(file: Blob) {
  const zip = new ZipReader(new BlobReader(file))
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
  const loader = {
    entries,
    loadText: (name: string) => lookup(name)?.getData(new TextWriter()) ?? null,
    loadBlob: (name: string, type?: string) =>
      lookup(name)?.getData(new BlobWriter(type ?? imageType(name))) ?? null,
    getSize: (name: string) => lookup(name)?.uncompressedSize ?? 0,
  }
  return {
    loader,
    files,
    close: () => {
      void zip.close()
    },
  }
}
export type ZipContents = Awaited<ReturnType<typeof unzip>>
