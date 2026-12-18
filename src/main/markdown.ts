import { openAsBlob } from 'node:fs'
import { BlobReader, BlobWriter, ZipReader } from '@zip.js/zip.js'
import { lstat, readFile } from 'node:fs/promises'
import { dirname, join, relative, resolve, sep } from 'node:path'
import { decodeBytes } from '../shared/encoding'
import { markdownImages } from '../shared/markdown'
import { packFiles } from './packages'

export type ImportScope = { root?: string; usedImages: Set<string> } | { archive: string }

// Resolve only explicitly referenced pictures under the selected folder, or
// the document's own directory when the user selected an individual file.
// Never follow symbolic links, dotfiles, absolute paths or URL schemes.
async function imageInScope(src: string, base: string, root: string) {
  if (src.length > 4096) return
  let name: string
  try {
    name = decodeURIComponent(src.split(/[?#]/)[0]).trim()
  } catch {
    return
  }
  if (
    !name ||
    name.startsWith('/') ||
    /[:\\\0]/.test(name) ||
    !/\.(jpe?g|png|gif|webp|bmp|svg|avif|jfif)$/i.test(name)
  )
    return
  const path = resolve(base, name)
  const key = relative(root, path)
  const parts = key.split(sep)
  if (parts.length > 32 || parts.some((part) => !part || part.startsWith('.'))) return
  let current = root
  try {
    for (const part of parts) {
      current = join(current, part)
      const entry = await lstat(current)
      if (entry.isSymbolicLink()) return
      if (current === path && entry.isFile() && entry.size > 0 && entry.size <= 64 * 1024 * 1024)
        return { path, name: key, size: entry.size }
      if (!entry.isDirectory()) return
    }
  } catch {
    /* Missing images fall back to their alternative text. */
  }
}

export async function packMarkdown(
  original: string,
  copy: string,
  output: string,
  scope: ImportScope,
  signal?: AbortSignal,
) {
  if ('archive' in scope) {
    // Illustrated Markdown is already a private, uncompressed Folio
    // package. Replace the text and retain the original image locations.
    // No archive paths are extracted to disk or resolved on the host.
    const reader = new ZipReader(new BlobReader(await openAsBlob(scope.archive)), {
      useWebWorkers: false,
    })
    try {
      const entries = await reader.getEntries()
      const isText = (name: string) => /(^|\/)index\.md$/.test(name)
      if (entries.length > 5001 || entries.filter((e) => isText(e.filename)).length !== 1)
        throw new Error('Invalid illustrated Markdown book.')
      const files = entries.map((entry) => {
        const name = entry.filename
        if (isText(name)) return { name, path: copy }
        if (
          entry.directory ||
          entry.encrypted ||
          entry.uncompressedSize > 64 * 1024 * 1024 ||
          entry.compressionMethod !== 0 ||
          !/\.(jpe?g|png|gif|webp|bmp|svg|avif|jfif)$/i.test(name)
        )
          throw new Error('Invalid Markdown illustration.')
        return {
          name,
          load: () =>
            entry.getData(new BlobWriter(), { checkSignature: true, useWebWorkers: false, signal }),
        }
      })
      await packFiles(output, files, undefined, signal)
      return true
    } finally {
      await reader.close()
    }
  }
  // Prose, code and notes without images stay plain Markdown on disk.
  const text = decodeBytes(await readFile(copy, { signal }))
  const references = markdownImages(text)
  if (!references.size) return false
  const base = dirname(resolve(original)),
    root = scope.root ? resolve(scope.root) : base
  const resources = new Map<string, string>()
  let length = 0
  for (const src of references) {
    signal?.throwIfAborted()
    const file = await imageInScope(src, base, root)
    if (!file || resources.has(file.name)) continue
    length += file.size
    if (length > 800 * 1024 * 1024 || resources.size >= 5000)
      throw new Error('This Markdown document references too many local images.')
    resources.set(file.name, file.path)
  }
  if (!resources.size) return false
  // Keep the relative structure so chapter links and percent-encoded paths
  // continue to work after the original folder is moved or removed.
  // Store only the common part of the tree needed for relative references.
  // Importing the document alone, or choosing a larger folder containing it,
  // produces the same digest when all its illustrations are present.
  let common = base
  for (const path of resources.values()) {
    while (common !== root && relative(common, path).split(sep)[0] === '..')
      common = dirname(common)
  }
  const prefix = relative(common, base)
  const entries = [
    { name: join(prefix, 'index.md'), path: copy },
    ...[...resources.values()].map((path) => ({ name: relative(common, path), path })),
  ]
  await packFiles(output, entries, undefined, signal)
  for (const path of resources.values()) scope.usedImages.add(path)
  return true
}
