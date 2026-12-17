import { decode, decodeImage, toRGBA8 } from 'utif2'
import type { FileInfo } from '../../shared/model'
import { pictureSource } from './images'

// Apple platforms convert scanned TIFF documents to PDF during import. On
// other platforms read the page directory once, then decode only visible pages.
export async function tiffSource(file: File, info: FileInfo) {
  if (file.size > 512 * 1024 * 1024) throw new Error('This TIFF is too large. Try a PDF copy.')
  const bytes = await file.arrayBuffer()
  const pages = decode(bytes).filter((page) => page.t256 && page.t257)
  if (pages.length > 10_000) throw new Error('This TIFF has too many pages.')
  return pictureSource(
    pages.map((page, index) => ({
      name: String(index + 1),
      async load() {
        const frame = { ...page }
        const width = Number(frame.t256)
        const height = Number(frame.t257)
        if (
          !Number.isSafeInteger(width) ||
          !Number.isSafeInteger(height) ||
          width < 1 ||
          height < 1 ||
          width * height > 48_000_000 ||
          width > 32767 ||
          height > 32767
        )
          throw new Error('This TIFF page is too large or damaged.')
        decodeImage(bytes, frame)
        const canvas = new OffscreenCanvas(width, height)
        const ctx = canvas.getContext('2d')!
        ctx.putImageData(new ImageData(new Uint8ClampedArray(toRGBA8(frame)), width, height), 0, 0)
        return canvas.convertToBlob()
      },
    })),
    info,
  )
}
