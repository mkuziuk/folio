import { randomUUID } from 'node:crypto'
import { openAsBlob } from 'node:fs'
import { open, rm } from 'node:fs/promises'
import { join } from 'node:path'
import { BlobReader, ZipReader, type FileEntry } from '@zip.js/zip.js'
import { errorMessage, identify, type ImportResult } from '../shared/model'

// A ZIP can be a single book (a comic, HTML document or EPUB), or a delivery
// envelope containing several independent books. Only unpack the latter here.
export async function unpackCollection(
  path: string,
  staging: string,
  stage: (file: string, name: string) => Promise<ImportResult>,
  signal?: AbortSignal,
): Promise<ImportResult[] | null> {
  const blob = await openAsBlob(path)
  const reader = new ZipReader(new BlobReader(blob), { useWebWorkers: false })
  try {
    const all = await reader.getEntries()
    if (all.length > 50_000) throw new Error('This archive has too many entries.')
    const files = all.filter(
      (entry): entry is FileEntry =>
        !entry.directory && !/(^|[\\/])(?:__MACOSX[\\/]|\.)/.test(entry.filename),
    )
    if (files.some((e) => e.filename === 'META-INF/container.xml')) return null
    const independent = files.filter((entry) => {
      const kind = identify(entry.filename)
      return kind && !['image', 'html', 'text', 'markdown', 'zip'].includes(kind)
    })
    if (
      !independent.length ||
      (independent.length === 1 && /\.fb2$/i.test(independent[0].filename))
    )
      return null
    const others = files.filter(
      (e) =>
        /\.(txt|md|markdown|text|html|xhtml|htm)$/i.test(e.filename) &&
        !/(^|[\\/])(readme|license|description|notes|info|credits)\./i.test(e.filename),
    )
    const books = [...independent, ...others]
    if (
      books.length > 1000 ||
      books.some((e) => e.uncompressedSize > 512 * 1024 * 1024) ||
      books.reduce((n, e) => n + e.uncompressedSize, 0) > 1024 * 1024 * 1024
    )
      throw new Error(
        'This ZIP collection is too large. Unzip it first, then drop the folder into Folio.',
      )
    const items: ImportResult[] = []
    for (const entry of books) {
      if (signal?.aborted) break
      // Never use an archive member's path on disk, even for nested names.
      const name = entry.filename.split(/[\\/]/).at(-1)!.replaceAll('\0', '')
      const temp = join(staging, randomUUID())
      try {
        if (entry.encrypted)
          throw new Error('Unzip this password-protected archive before importing it.')
        const handle = await open(temp, 'wx', 0o600)
        try {
          let count = 0
          const stream = new WritableStream<Uint8Array>({
            async write(chunk) {
              count += chunk.byteLength
              if (count > entry.uncompressedSize)
                throw new Error('The ZIP entry is larger than declared.')
              await handle.writeFile(chunk)
            },
          })
          await entry.getData(stream, { checkSignature: true, useWebWorkers: false, signal })
          if (count !== entry.uncompressedSize) throw new Error('The ZIP entry is incomplete.')
        } finally {
          await handle.close()
        }
        items.push(await stage(temp, name))
      } catch (e) {
        items.push({ name, error: errorMessage(e) })
      } finally {
        await rm(temp, { force: true })
      }
    }
    return items
  } finally {
    await reader.close()
  }
}
