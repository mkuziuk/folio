import { randomUUID } from 'node:crypto'
import { openAsBlob } from 'node:fs'
import { lstat, open, readdir, rm } from 'node:fs/promises'
import { basename, join, sep } from 'node:path'
import { BlobReader, TextReader, ZipWriter } from '@zip.js/zip.js'
import type { ImportResult } from '../shared/model'

type Stage = (path: string, name: string) => Promise<ImportResult>

// On macOS an EPUB can be a package (a directory Finder displays as a book).
// Keep the directory untouched. Store a portable EPUB with the mimetype first.
// Stable ordering and timestamps make importing the same package idempotent.
export async function packEpub(dir: string, staging: string, stage: Stage, signal?: AbortSignal) {
  const files: string[] = []
  const visit = async (sub: string, depth: number): Promise<void> => {
    if (depth > 32) throw new Error('The EPUB has too many nested folders.')
    const list = await readdir(join(dir, sub), { withFileTypes: true })
    for (const entry of list) {
      signal?.throwIfAborted()
      if (entry.isSymbolicLink() || entry.name.startsWith('.') || entry.name === '__MACOSX')
        continue
      const rel = sub ? sub + '/' + entry.name : entry.name
      if (entry.isDirectory()) await visit(rel, depth + 1)
      if (!entry.isFile() || rel === 'mimetype') continue
      if (files.length >= 50_000) throw new Error('This EPUB has too many files.')
      files.push(rel)
    }
  }
  await visit('', 0)
  if (!files.includes('META-INF/container.xml'))
    throw new Error('This EPUB folder is missing its container metadata.')
  const temp = join(staging, randomUUID())
  try {
    await packFiles(
      temp,
      files.sort().map((name) => ({ name, path: join(dir, name) })),
      'application/epub+zip',
      signal,
    )
    const name = basename(dir)
    return await stage(temp, /\.(epub|ibooks|kepub)$/i.test(name) ? name : name + '.epub')
  } finally {
    await rm(temp, { force: true })
  }
}

export async function packFiles(
  target: string,
  entries: Array<{ name: string; path: string } | { name: string; load: () => Promise<Blob> }>,
  mime?: string,
  signal?: AbortSignal,
) {
  const options = {
    level: 0,
    useWebWorkers: false,
    lastModDate: new Date(2000, 0, 1),
    extendedTimestamp: false,
    dataDescriptor: false,
  }
  const out = await open(target, 'wx', 0o600)
  try {
    const writer = new ZipWriter(
      new WritableStream<Uint8Array>({ write: (chunk) => out.writeFile(chunk) }),
      options,
    )
    if (mime) await writer.add('mimetype', new TextReader(mime))
    for (const entry of entries) {
      signal?.throwIfAborted()
      if ('path' in entry && !(await lstat(entry.path)).isFile())
        throw new Error('A book resource changed while it was being copied.')
      const blob = 'path' in entry ? await openAsBlob(entry.path) : await entry.load()
      await writer.add(entry.name.split(sep).join('/'), new BlobReader(blob), {
        dataDescriptor: true,
        signal,
      })
    }
    await writer.close()
  } finally {
    await out.close()
  }
}
