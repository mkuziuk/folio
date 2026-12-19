import { unzip } from './archive'

// Reuse the normal ZIP validation and bounded inflater. Return only pairs of
// dimensions. Zeros let the caller use the browser's regular image decoder.
self.onmessage = async ({ data }: MessageEvent<{ file: File; paths: string[] }>) => {
  try {
    const zip = await unzip(data.file, true)
    const dimensions = new Uint16Array(data.paths.length * 2)
    for (const [i, path] of data.paths.entries()) {
      const size = await zip.pictureSize(path).catch(() => undefined)
      if (!size) continue
      dimensions[i * 2] = size.width
      dimensions[i * 2 + 1] = size.height
    }
    zip.close()
    self.postMessage(dimensions)
  } catch {
    self.postMessage(null)
  }
}
