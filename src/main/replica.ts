import { open, type FileHandle } from 'node:fs/promises'
import { expandRecord } from '../shared/palm'

function invalid(): never {
  throw new Error('This Kindle Print Replica file has an invalid page index. Try a PDF edition.')
}
async function read(handle: FileHandle, position: number, size: number) {
  if (size < 0 || size > 16 * 1024 * 1024) invalid()
  const buffer = Buffer.alloc(size)
  const { bytesRead } = await handle.read(buffer, 0, size, position)
  if (bytesRead !== size) invalid()
  return buffer
}
function trimRecord(data: Buffer, flags: number) {
  let end = data.length
  for (let extra = flags >>> 1; extra; extra >>>= 1) {
    if (!(extra & 1)) continue
    let size = 0
    for (let b = 0; b < 4; b++) {
      const code = data[end - 1 - b]
      if (code === undefined) invalid()
      size |= (code & 127) << (7 * b)
      if (code & 128) break
    }
    if (size < 1 || size > end) invalid()
    end -= size
  }
  if (flags & 1) end -= (data[end - 1] & 3) + 1
  if (end < 0) invalid()
  return data.subarray(0, end)
}

// Retain the untouched import. A DRM-free Print Replica stores its PDF in
// one section of the Palm database. Stream just that section into the reader.
export async function kindleDocument(
  original: string,
  converted: string,
  size: number,
  replica: boolean,
  signal?: AbortSignal,
) {
  const input = await open(original, 'r')
  try {
    const head = await read(input, 0, Math.min(size, 86))
    if (head.toString('ascii', 0, 5) === '%PDF-') return size
    if (head.toString('ascii', 60, 68) !== 'BOOKMOBI') {
      if (replica) invalid()
      return
    }
    if (head.length < 86) invalid()
    const count = head.readUInt16BE(76)
    const start = head.readUInt32BE(78)
    if (count < 2 || start < 78 + count * 8 || start + 20 > size) invalid()
    const header = await read(input, start, Math.min(248, size - start))
    if (header.readUInt16BE(12) !== 0)
      throw new Error(
        'This Kindle book is protected. Import an unlocked edition to read it in Rillo.',
      )
    if (!replica) return
    if (header.toString('ascii', 16, 20) !== 'MOBI') invalid()
    const compression = header.readUInt16BE(0)
    if (compression !== 1 && compression !== 2)
      throw new Error('This Print Replica compression requires conversion to PDF first.')
    const records = header.readUInt16BE(8)
    const recordSize = header.readUInt16BE(10) || 4096
    const flags =
      header.length >= 244 && header.readUInt32BE(20) >= 228 ? header.readUInt16BE(242) : 0
    if (!records || records >= count) invalid()
    const index = await read(input, 78, count * 8)
    const offset = (i: number) => (i === count ? size : index.readUInt32BE(i * 8))
    let position = 0,
      pdfStart = 0,
      pdfEnd = 0
    const target = await open(converted, 'wx', 0o600)
    try {
      for (let base = 1; base <= records; base += 128) {
        signal?.throwIfAborted()
        const limit = Math.min(records + 1, base + 128)
        const first = offset(base)
        const next = offset(limit)
        if (first <= start || next > size || next <= first) invalid()
        const chunk = await read(input, first, next - first)
        const output: Buffer[] = []
        for (let i = base; i < limit; i++) {
          const begin = offset(i),
            end = offset(i + 1)
          if (begin < first || end <= begin || end > next) invalid()
          let data = trimRecord(chunk.subarray(begin - first, end - first), flags)
          if (compression === 2) {
            const buffer = Buffer.alloc(recordSize)
            data = buffer.subarray(0, expandRecord(data, buffer))
          }
          if (i === 1) {
            if (
              data.length < 20 ||
              data.toString('ascii', 0, 4) !== '%MOP' ||
              data.readUInt32BE(4) !== 1 ||
              !data.readUInt32BE(8)
            )
              invalid()
            pdfStart = data.readUInt32BE(12)
            pdfEnd = pdfStart + data.readUInt32BE(16)
            if (pdfStart < 20 || pdfEnd <= pdfStart || pdfEnd > 512 * 1024 * 1024) invalid()
          }
          if (position < pdfEnd && position + data.length > pdfStart) {
            output.push(
              data.subarray(
                Math.max(0, pdfStart - position),
                Math.min(data.length, pdfEnd - position),
              ),
            )
          }
          position += data.length
        }
        if (output.length) await target.writeFile(Buffer.concat(output))
        if (position >= pdfEnd) break
      }
    } finally {
      await target.close()
    }
    if (position < pdfEnd) invalid()
    return pdfEnd - pdfStart
  } finally {
    await input.close()
  }
}
