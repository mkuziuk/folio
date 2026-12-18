import type { Clip } from '../../shared/model'
import { extensionOf } from '../../shared/model'
import { loadImage, resizeImage } from '../books/media'
import { sectionLength } from './reference'
import { maxClips } from './context'

const textTypes = [
  'txt',
  'text',
  'md',
  'mdown',
  'markdown',
  'tex',
  'csv',
  'tsv',
  'json',
  'log',
  'rst',
  'yaml',
  'yml',
  'xml',
  'html',
  'htm',
]
const imageTypes = ['png', 'jpg', 'jpeg', 'webp', 'bmp', 'gif', 'avif']
export const fileTypes = ['pdf', 'docx', ...imageTypes, ...textTypes]
  .map((ext) => '.' + ext)
  .join(',')
const mb = 1024 * 1024

// Files are private to the composer until Send. Only pass a basename, never a
// path or a handle that could be used to read a neighboring file.
async function attachment(file: File, signal: AbortSignal): Promise<Clip> {
  const name =
    file.name
      .split(/[\\/]/)
      .at(-1)
      ?.replace(/[\p{Cc}\p{Cf}]/gu, '')
      .trim()
      .slice(-240) || 'Screenshot.png'
  const base = { label: name, page: 0, kind: 'file' as const }
  const ext = extensionOf(name)
  if (!file.size || file.size > 32 * mb) throw new Error('Choose a nonempty file up to 32 MB.')
  if (imageTypes.includes(ext) || /^image\/(png|jpe?g|webp|gif|bmp|avif)$/i.test(file.type)) {
    const source = await loadImage(file)
    signal.throwIfAborted()
    return { ...base, text: '', image: resizeImage(source, 2400, 0.96) }
  }
  if (ext === 'pdf') {
    const { pdfSource } = await import('../books/pdf')
    const bytes = new Uint8Array(await file.arrayBuffer())
    signal.throwIfAborted()
    const pdf = await pdfSource({ name, bytes: bytes.slice() }, undefined, true, signal)
    try {
      const first = await pdf.text(1)
      return {
        ...base,
        text: first.slice(0, 8000),
        document: { kind: 'pdf', pages: pdf.pages, bytes },
      }
    } finally {
      pdf.dispose()
    }
  }
  let text: string
  if (ext === 'docx') {
    const { default: mammoth } = await import('mammoth/mammoth.browser')
    text = (await mammoth.extractRawText({ arrayBuffer: await file.arrayBuffer() })).value
  } else if (textTypes.includes(ext) || file.type === 'text/plain') {
    text = new TextDecoder('utf-8', { fatal: true }).decode(await file.arrayBuffer())
  } else throw new Error('Choose an image, PDF, DOCX, Markdown or plain text document.')
  signal.throwIfAborted()
  if (!text.trim() || text.includes('\0')) throw new Error('No readable text in this document.')
  const bytes = new TextEncoder().encode(text)
  if (bytes.length > 32 * mb) throw new Error('This document contains over 32 MB of text.')
  return {
    ...base,
    text: text.slice(0, 16000),
    document: { kind: 'text', pages: Math.ceil(text.length / sectionLength), bytes },
  }
}

export async function attachFiles(files: File[], existing: Clip[], signal: AbortSignal) {
  if (!files.length) throw new Error('Drop individual files here, or use Connect folder.')
  if (files.length + existing.length > maxClips)
    throw new Error('Attach up to eight references at once.')
  let size = existing.reduce(
    (sum, c) => sum + (c.document?.bytes?.byteLength ?? c.image?.length ?? 0),
    0,
  )
  if (files.reduce((sum, f) => sum + f.size, size) > 64 * mb)
    throw new Error('Choose up to 64 MB of files at once.')
  const clips: Clip[] = []
  for (const file of files) {
    signal.throwIfAborted()
    try {
      const clip = await attachment(file, signal)
      size += clip.document?.bytes?.length ?? clip.image?.length ?? 0
      if (size > 64 * mb) throw new Error('Choose up to 64 MB of files at once.')
      clips.push(clip)
    } catch (e) {
      signal.throwIfAborted()
      const reason = e instanceof Error ? e.message : 'Check that this file is readable.'
      throw new Error('Couldn’t attach ' + file.name + '. ' + reason)
    }
  }
  signal.throwIfAborted()
  return clips
}
