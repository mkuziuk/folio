import type { PageSize } from './types'

export function illustrationSize(width: number, height: number): PageSize | undefined {
  if (width > 0 && height > 0 && width <= 16384 && height <= 16384) return { width, height }
}

// A hint for pagination only. Leave unusual headers and orientation metadata
// to the browser. The visible picture always uses the original image bytes.
export function rasterSize(data: Uint8Array) {
  const view = new DataView(data.buffer, data.byteOffset, data.byteLength)
  if (data.length < 24) return
  if (
    view.getUint32(0) === 0x47494638 &&
    (view.getUint16(4) === 0x3761 || view.getUint16(4) === 0x3961)
  )
    return illustrationSize(view.getUint16(6, true), view.getUint16(8, true))
  if (
    view.getUint32(0) === 0x89504e47 &&
    view.getUint32(4) === 0x0d0a1a0a &&
    view.getUint32(8) === 13 &&
    view.getUint32(12) === 0x49484452
  )
    return illustrationSize(view.getUint32(16), view.getUint32(20))
  if (view.getUint16(0) !== 0xffd8) return
  for (let i = 2; i + 9 <= data.length && data[i] === 0xff;) {
    const marker = data[i + 1]
    // JPEG APP1 may rotate the natural width and height via Exif.
    if (marker === 0xe1 || marker === 0xda || marker === 0xd9) return
    const length = view.getUint16(i + 2)
    if (length < 2) return
    if (marker >= 0xc0 && marker <= 0xc2 && length >= 8)
      return illustrationSize(view.getUint16(i + 7), view.getUint16(i + 5))
    i += 2 + length
  }
}
