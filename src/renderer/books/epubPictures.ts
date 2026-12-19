import type { ZipContents } from './archive'
import { illustrationSize } from './illustrationSize'

// Overlap the header reads with parsing the spine. Only do speculative
// work on small, in-memory archives full of small rasters. Large archives
// stay on the range reader, and ordinary books need no worker at all.
export function prefetchPictures(zip: ZipContents, file: File, signal?: AbortSignal): ZipContents {
  if (
    file.size > 32 * 1024 * 1024 ||
    zip.loader.entries.length < 512 ||
    !zip.files.has('META-INF/container.xml')
  )
    return zip
  const files = zip.loader.entries.filter(
    (entry) =>
      !entry.encrypted &&
      entry.compressedSize < 64 * 1024 &&
      /\.(?:png|jpe?g|jfif|gif)$/i.test(entry.filename),
  )
  if (
    files.length < 512 ||
    files.length > 16000 ||
    files.reduce((total, entry) => total + entry.uncompressedSize, 0) > 64 * 1024 * 1024
  )
    return zip

  signal?.throwIfAborted()
  let worker: Worker
  try {
    worker = new Worker(new URL('./epubPictures.worker.ts', import.meta.url), { type: 'module' })
  } catch {
    return zip
  }
  const slots = new Map(files.map((entry, i) => [entry.filename, 2 * i]))
  const { promise, resolve } = Promise.withResolvers<Uint16Array | undefined>()
  let finished = false
  const cancel = () => finish()
  // Opening the book never depends on the speculative reader succeeding.
  const timer = setTimeout(cancel, 5000)
  function finish(data?: Uint16Array) {
    if (finished) return
    finished = true
    clearTimeout(timer)
    signal?.removeEventListener('abort', cancel)
    worker.terminate()
    resolve(data)
  }
  signal?.addEventListener('abort', cancel, { once: true })
  worker.onerror = (event) => {
    event.preventDefault()
    cancel()
  }
  worker.onmessageerror = cancel
  worker.onmessage = ({ data }) =>
    finish(data instanceof Uint16Array && data.length === files.length * 2 ? data : undefined)
  try {
    worker.postMessage({ file, paths: files.map((entry) => entry.filename) })
  } catch {
    cancel()
  }
  return {
    ...zip,
    async pictureSize(name) {
      const i = slots.get(name)
      const sizes = i === undefined ? undefined : await promise
      if (sizes && i !== undefined) return illustrationSize(sizes[i], sizes[i + 1])
      return zip.pictureSize(name)
    },
    close() {
      cancel()
      zip.close()
    },
  }
}
