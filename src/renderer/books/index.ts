import { errorMessage, titleFromName } from '../../shared/model'
import type { Book, FileInfo, Meta } from '../../shared/model'
import type { BookSource, FixedSource, PasswordRequest } from './types'
import { fetchBook, fixedImage } from './media'
import { unzip, type ZipContents } from './archive'
import { epubRanges } from './epubRanges'
import { prefetchPictures } from './epubPictures'
import {
  ebookMetadata,
  flowSource,
  makeEbook,
  plainDocument,
  simpleDocument,
  simpleMetadata,
} from './flow'
import { isPalmDoc, palmText, tcrText } from './text'
import { zippedDocument } from './collections'
import { plateEdition } from './plates'
import { archiveSource, cbzSource, djvuSource, pictureSource } from './images'

type Parsed =
  | { kind: 'fixed'; fixed: FixedSource }
  | { kind: 'ebook'; ebook: Awaited<ReturnType<typeof makeEbook>>; close: () => void }
  | { kind: 'document'; doc: Document }

async function parse(
  info: FileInfo,
  password?: PasswordRequest,
  metadata = false,
  signal?: AbortSignal,
): Promise<Parsed> {
  if (info.format === 'pdf') {
    const { pdfSource } = await import('./pdf')
    return { kind: 'fixed', fixed: await pdfSource(info, password, metadata, signal) }
  }
  const ranges = await epubRanges(info, metadata, signal)
  if (ranges) return parseEbook(await unzip(ranges, !metadata), info, metadata, signal)
  const file = await fetchBook(info, signal)
  signal?.throwIfAborted()
  if (info.format === 'djvu') return { kind: 'fixed', fixed: await djvuSource(file, info) }
  if (info.format === 'image' && ['tif', 'tiff'].includes(info.extension)) {
    const { tiffSource } = await import('./tiff')
    return { kind: 'fixed', fixed: await tiffSource(file, info) }
  }
  if (info.format === 'image')
    return {
      kind: 'fixed',
      fixed: pictureSource([{ name: info.name, load: async () => file }], info),
    }
  if (!info.packed && ['text', 'html', 'markdown', 'word', 'rich'].includes(info.format))
    return { kind: 'document', doc: await simpleDocument(file, info) }
  const magic = new Uint8Array(await file.slice(0, 80).arrayBuffer())
  if (
    info.extension === 'tcr' ||
    isPalmDoc(magic) ||
    (info.extension === 'pdb' && new TextDecoder().decode(magic.subarray(60, 68)) !== 'BOOKMOBI')
  ) {
    if (file.size > 64 * 1024 * 1024) throw new Error('This legacy book is too large to open.')
    const bytes = new Uint8Array(await file.arrayBuffer())
    const { text, title } =
      info.extension === 'tcr' ? { text: tcrText(bytes), title: '' } : palmText(bytes)
    if (!text.trim()) throw new Error('No readable text in this book.')
    const doc = plainDocument(text)
    if (title) doc.title = title
    return { kind: 'document', doc }
  }
  let zip: ZipContents | undefined
  try {
    if (magic[0] === 80 && magic[1] === 75)
      zip = await unzip(file, !metadata && info.format === 'ebook')
    if (
      zip &&
      (info.extension === 'fb3' ||
        (info.format === 'zip' &&
          zip.files.has('[Content_Types].xml') &&
          zip.files.has('fb3/body.xml')))
    ) {
      const { fictionBook3 } = await import('./fictionbook')
      const ebook = await fictionBook3(zip)
      return { kind: 'ebook', ebook, close: zip.close }
    }
    if (
      info.packed ||
      info.format === 'comic' ||
      (info.format === 'zip' &&
        zip &&
        !zip.files.has('META-INF/container.xml') &&
        !zip.loader.entries.some((e) => /\.fb2$/i.test(e.filename)))
    ) {
      if (zip && (info.packed || info.format === 'zip')) {
        const ebook = await zippedDocument(zip, info)
        if (ebook) return { kind: 'ebook', ebook, close: zip.close }
      }
      return {
        kind: 'fixed',
        fixed: zip ? await cbzSource(zip, info) : await archiveSource(file, info),
      }
    }
    if (zip && !metadata) zip = prefetchPictures(zip, file, signal)
    return parseEbook(zip ?? file, info, metadata, signal)
  } catch (e) {
    zip?.close()
    throw e
  }
}

async function parseEbook(
  input: File | ZipContents,
  info: FileInfo,
  metadata: boolean,
  signal?: AbortSignal,
): Promise<Parsed> {
  const close = input instanceof File ? () => {} : input.close
  let ebook: Awaited<ReturnType<typeof makeEbook>> | undefined
  try {
    ebook = await makeEbook(input)
    signal?.throwIfAborted()
    if (!metadata || !ebook.getCover) {
      const fixed = await plateEdition(ebook, info, close, signal)
      if (fixed) return { kind: 'fixed', fixed }
    }
    return { kind: 'ebook', ebook, close }
  } catch (e) {
    ebook?.destroy?.()
    close()
    throw e
  }
}

function friendly(e: unknown, info: FileInfo) {
  const detail = errorMessage(e)
  if (/DRM|encrypted|encryption|protected|password/i.test(detail))
    return new Error('This edition is protected. Import an unlocked copy to read it in Folio.')
  if (
    /Cannot read properties|is not a function|missing .*header|ZIP file|not a valid|XML parsing|Invalid PDF/i.test(
      detail,
    )
  )
    return new Error(
      'This ' +
        info.extension.toUpperCase() +
        ' file appears incomplete or damaged. Try downloading it again.',
    )
  return e
}
export async function readMetadata(info: FileInfo, signal?: AbortSignal): Promise<Meta> {
  try {
    const parsed = await parse(info, undefined, true, signal)
    if (parsed.kind === 'document') return simpleMetadata(parsed.doc, info)
    if (parsed.kind === 'ebook') {
      try {
        signal?.throwIfAborted()
        return await ebookMetadata(parsed.ebook, info)
      } finally {
        parsed.ebook.destroy?.()
        parsed.close()
      }
    }
    const source = parsed.fixed
    try {
      signal?.throwIfAborted()
      const cover = await fixedImage(source, source.coverPage ?? 1, 840)
      return { ...source.meta, cover }
    } finally {
      source.dispose()
    }
  } catch (e) {
    // Passwords are requested only when the user opens a PDF. Never save them.
    if (info.format === 'pdf' && e instanceof Error && e.name === 'PasswordException')
      return { title: titleFromName(info.name), author: '' }
    throw friendly(e, info)
  }
}
export async function openSource(
  info: Book,
  password: PasswordRequest,
  signal?: AbortSignal,
): Promise<BookSource> {
  try {
    const parsed = await parse(info, password, false, signal)
    if (parsed.kind === 'fixed') return parsed.fixed
    if (parsed.kind === 'document') return await flowSource(info, parsed.doc, () => {}, signal)
    return await flowSource(info, parsed.ebook, parsed.close, signal)
  } catch (e) {
    throw friendly(e, info)
  }
}
