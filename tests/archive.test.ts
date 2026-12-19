import { describe, expect, it, vi } from 'vitest'
import { Uint8ArrayReader } from '@zip.js/zip.js'
import { strToU8, zipSync } from 'fflate'
import { unzip, validateEntries } from '../src/renderer/books/archive'
import { rasterSize } from '../src/renderer/books/illustrationSize'
import { EpubRanges } from '../src/renderer/books/epubRanges'
import { prefetchPictures } from '../src/renderer/books/epubPictures'

describe('EPUB range reads', () => {
  const block = 64 * 1024
  it('coalesces overlapping reads, respects block boundaries and truncates at the end', async () => {
    const data = Uint8Array.from({ length: 2 * block + 7 }, (_, i) => i % 251)
    const source = new Uint8ArrayReader(data)
    const read = vi.spyOn(source, 'readUint8Array')
    const ranges = new EpubRanges(source)
    const [tail, near] = await Promise.all([
      ranges.readUint8Array(block - 8, 24),
      ranges.readUint8Array(block - 3, 10),
    ])
    expect(tail).toEqual(data.slice(block - 8, block + 16))
    expect(near).toEqual(data.slice(block - 3, block + 7))
    expect(read).toHaveBeenCalledTimes(2)
    tail.fill(0)
    expect(await ranges.readUint8Array(block - 8, 24)).toEqual(data.slice(block - 8, block + 16))
    expect(await ranges.readUint8Array(2 * block - 2, 20)).toEqual(data.slice(-9))
    expect(await ranges.readUint8Array(data.length, 100)).toHaveLength(0)
    expect(await ranges.readUint8Array(0, 0)).toHaveLength(0)
    expect(read).toHaveBeenCalledTimes(3)
    const large = await ranges.readUint8Array(3, block + 27)
    expect(large.length).toBe(block + 27)
    expect(large.slice(-7)).toEqual(data.slice(block + 23, block + 30))
    await expect(ranges.readUint8Array(-1, 4)).rejects.toThrow(/range/)
    await expect(ranges.readUint8Array(0, -1)).rejects.toThrow(/range/)
  })

  it('rejects short responses instead of filling the missing bytes with zeros', async () => {
    const source = new Uint8ArrayReader(new Uint8Array(2 * block))
    const ranges = new EpubRanges(source)
    vi.spyOn(source, 'readUint8Array').mockResolvedValueOnce(new Uint8Array(4))
    await expect(ranges.readUint8Array(0, 40)).rejects.toThrow(/Incomplete/)
    expect(await ranges.readUint8Array(0, 40)).toHaveLength(40)
  })

  it('retries a failed region and evicts unused regions', async () => {
    const source = new Uint8ArrayReader(new Uint8Array(67 * block))
    const read = vi.spyOn(source, 'readUint8Array').mockRejectedValueOnce(new Error('Read failed'))
    const ranges = new EpubRanges(source)
    await expect(ranges.readUint8Array(1, 1)).rejects.toThrow('Read failed')
    for (let i = 0; i < 67; i++) expect(await ranges.readUint8Array(i * block, 2)).toHaveLength(2)
    expect(read).toHaveBeenCalledTimes(68)
    await ranges.readUint8Array(0, 3)
    expect(read).toHaveBeenCalledTimes(69)
  })
})

describe('EPUB entry decoding', () => {
  it('agrees with the streaming reader for stored, compressed, escaped and large entries', async () => {
    const text = '<p>Высота — λ, 1️⃣</p>'.repeat(200)
    const file = new Blob([
      zipSync({
        'section 1.xhtml': strToU8(text),
        'section 2.xhtml': [strToU8(text), { level: 0 }],
        empty: strToU8(''),
        'maps/m.svg': strToU8('<svg xmlns="http://www.w3.org/2000/svg"/>'),
        'long.xhtml': strToU8(text.repeat(100)),
      }).slice(),
    ])
    for (const input of [
      file,
      new EpubRanges(new Uint8ArrayReader(new Uint8Array(await file.arrayBuffer()))),
    ]) {
      const { loader, close } = await unzip(input, true)
      try {
        expect(await loader.loadText('section%201.xhtml')).toBe(text)
        expect(await loader.loadText('section 2.xhtml')).toBe(text)
        expect(await loader.loadText('section 1.xhtml')).toBe(text)
        expect(await loader.loadText('long.xhtml')).toBe(text.repeat(100))
        expect(await loader.loadText('empty')).toBe('')
        expect(loader.loadText('missing')).toBeNull()
        const image = await loader.loadBlob('maps/m.svg')
        expect(image?.type).toBe('image/svg+xml')
        expect(await image?.text()).toContain('<svg')
      } finally {
        close()
      }
    }
  })

  it('rejects short output buffers even when both ZIP headers agree on the wrong length', async () => {
    const bytes = zipSync({ 'chapter.xhtml': strToU8('A long passage.\n'.repeat(200)) })
    const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength)
    const central = view.getUint32(bytes.length - 6, true)
    expect(view.getUint32(central, true)).toBe(0x02014b50)
    view.setUint32(22, 10, true)
    view.setUint32(central + 24, 10, true)
    const zip = await unzip(new Blob([bytes.slice()]), true)
    try {
      await expect(zip.loader.loadText('chapter.xhtml')).rejects.toThrow(/size/i)
    } finally {
      zip.close()
    }
  })

  it('uses only the prefix of large stored or deflated images to reserve their dimensions', async () => {
    let seed = 3271
    const bytes = Uint8Array.from(
      { length: 240 * 1024 },
      () => (seed = (seed * 16807) % 2147483647) % 256,
    )
    const png = new DataView(bytes.buffer)
    const header = [0x89504e47, 0x0d0a1a0a, 13, 0x49484452, 1400, 736]
    header.forEach((value, i) => png.setUint32(i * 4, value))
    const deflated = bytes.slice()
    deflated.fill(0, 32, 4096)
    const file = new Uint8ArrayReader(
      zipSync({
        'plate.png': [bytes, { level: 0 }],
        'map.png': bytes,
        'figure.png': deflated,
        'odd.jpg': [new Uint8Array(200 * 1024), { level: 0 }],
      }),
    )
    const read = vi.spyOn(file, 'readUint8Array')
    const zip = await unzip(new EpubRanges(file), true)
    try {
      expect(await zip.pictureSize('plate.png')).toEqual({ width: 1400, height: 736 })
      expect(await zip.pictureSize('map.png')).toEqual({ width: 1400, height: 736 })
      expect(await zip.pictureSize('figure.png')).toEqual({ width: 1400, height: 736 })
      expect(await zip.pictureSize('odd.jpg')).toBeUndefined()
      expect(await zip.pictureSize('missing.png')).toBeUndefined()
      expect(read.mock.calls.reduce((sum, [, n]) => sum + n, 0)).toBeLessThan(400 * 1024)
      expect((await zip.loader.loadBlob('plate.png'))?.size).toBe(bytes.length)
    } finally {
      zip.close()
    }
  })

  it('accepts standard JPEG frames and defers Exif and broken headers to the decoder', () => {
    const bytes = new Uint8Array(128)
    bytes.set([0xff, 0xd8, 0xff, 0xe0, 0, 4, 0, 0, 0xff, 0xc0, 0, 17, 8, 2, 0, 4, 0])
    expect(rasterSize(bytes)).toEqual({ width: 1024, height: 512 })
    bytes[9] = 0xc2
    expect(rasterSize(bytes)).toEqual({ width: 1024, height: 512 })
    bytes[3] = 0xe1
    expect(rasterSize(bytes)).toBeUndefined()
    bytes[3] = 0xe0
    bytes[5] = 0
    expect(rasterSize(bytes)).toBeUndefined()
    expect(rasterSize(bytes.subarray(0, 4))).toBeUndefined()
    expect(rasterSize(new Uint8Array(256))).toBeUndefined()
  })

  it('sizes tiny stored and deflated illustrations without reading the next entry', async () => {
    const jpeg = new Uint8Array(80)
    jpeg.set([0xff, 0xd8, 0xff, 0xc0, 0, 17, 8, 0, 24, 0, 76])
    const gif = new Uint8Array(36)
    gif.set(strToU8('GIF89a'))
    gif.set([84, 1, 25, 0], 6)
    const png = new Uint8Array(40)
    const header = [0x89504e47, 0x0d0a1a0a, 13, 0x49484452, 50, 20]
    header.forEach((value, i) => new DataView(png.buffer).setUint32(i * 4, value))
    const data = zipSync({
      'f.jpg': jpeg,
      'a.gif': [gif, { level: 0 }],
      'b.png': png,
      'bad.jpg': [jpeg.slice(0, 9), { level: 0 }],
    })
    for (const file of [new Blob([data.slice()]), new EpubRanges(new Uint8ArrayReader(data))]) {
      const zip = await unzip(file, true)
      try {
        expect(await zip.pictureSize('f.jpg')).toEqual({ width: 76, height: 24 })
        expect(await zip.pictureSize('a.gif')).toEqual({ width: 340, height: 25 })
        expect(await zip.pictureSize('b.png')).toEqual({ width: 50, height: 20 })
        expect(await zip.pictureSize('bad.jpg')).toBeUndefined()
        const actual = await zip.loader.loadBlob('f.jpg')
        expect(new Uint8Array(await actual!.arrayBuffer())).toEqual(jpeg)
      } finally {
        zip.close()
      }
    }
    gif.set(strToU8('GIF87a'))
    expect(rasterSize(gif)).toEqual({ width: 340, height: 25 })
    gif.set([0, 0], 6)
    expect(rasterSize(gif)).toBeUndefined()
  })

  it('can still read pictures if the background reader is unavailable or cancelled', async () => {
    const data = new Uint8Array(64)
    data.set([0xff, 0xd8, 0xff, 0xc0, 0, 17, 8, 0, 26, 0, 96])
    const files = Object.fromEntries(Array.from({ length: 512 }, (_, i) => [i + '.jpg', data]))
    const archive = zipSync({ ...files, 'META-INF/container.xml': strToU8('<container/>') })
    const file = new File([archive.slice()], 'pictures.epub')
    const stopped = vi.fn()
    const controller = new AbortController()
    vi.stubGlobal(
      'Worker',
      class {
        terminate = stopped
        postMessage() {}
      },
    )
    try {
      const reader = prefetchPictures(await unzip(file, true), file, controller.signal)
      const pending = reader.pictureSize('12.jpg')
      controller.abort()
      expect(await pending).toEqual({ width: 96, height: 26 })
      reader.close()
      expect(stopped).toHaveBeenCalledOnce()
      vi.stubGlobal('Worker', undefined)
      const fallback = prefetchPictures(await unzip(file, true), file)
      expect(await fallback.pictureSize('3.jpg')).toEqual({ width: 96, height: 26 })
      fallback.close()
    } finally {
      vi.unstubAllGlobals()
    }
  })

  it('keeps archive size and count limits in force before extraction', () => {
    expect(() => validateEntries([{ size: 201 * 1024 * 1024 }], 100)).toThrow(/too large/)
    expect(() => validateEntries(Array(50001).fill({ size: 0 }), 100)).toThrow(/too many/)
    expect(() => validateEntries(Array(6).fill({ size: 180_000_000 }), 100)).toThrow(/too large/)
  })
})
