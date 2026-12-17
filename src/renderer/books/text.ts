import { expandRecord } from '../../shared/palm'
import { decodeBytes } from '../../shared/encoding'
export { decodeBytes } from '../../shared/encoding'
export async function decodeText(file: Blob) {
  return decodeBytes(new Uint8Array(await file.arrayBuffer()))
}

const ascii = new TextDecoder('ascii')
const maxText = 32 * 1024 * 1024
export const isPalmDoc = (head: Uint8Array) => ascii.decode(head.subarray(60, 68)) === 'TEXtREAd'

export function palmText(bytes: Uint8Array) {
  function invalid(): never {
    throw new Error('The PalmDOC record is incomplete or damaged.')
  }
  if (!isPalmDoc(bytes))
    throw new Error(
      'This Palm database is not a PalmDOC book. Try converting it to EPUB with calibre.',
    )
  if (bytes.length < 94) invalid()
  const data = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength)
  const n = data.getUint16(76)
  const offset = (i: number) => (i === n ? bytes.length : data.getUint32(78 + 8 * i))
  if (n < 2 || 78 + 8 * n > bytes.length) invalid()
  const first = offset(0)
  if (first < 78 + 8 * n || first + 16 > bytes.length || offset(1) < first + 16) invalid()
  const compression = data.getUint16(first)
  if (compression !== 1 && compression !== 2)
    throw new Error('This PalmDOC compression type is unsupported.')
  const length = data.getUint32(first + 4)
  const records = data.getUint16(first + 8)
  const recordSize = data.getUint16(first + 10) || 4096
  if (!length || length > maxText || records >= n || length > records * recordSize) invalid()
  const out = new Uint8Array(length)
  let written = 0
  for (let i = 1; i <= records; i++) {
    const start = offset(i),
      end = offset(i + 1)
    if (end < start || end > bytes.length) invalid()
    const record = bytes.subarray(start, end)
    const destination = out.subarray(written, written + recordSize)
    if (compression === 2) written += expandRecord(record, destination)
    else {
      const data = record.subarray(0, destination.length)
      destination.set(data)
      written += data.length
    }
  }
  if (written !== length) invalid()
  const zero = bytes.subarray(0, 32).indexOf(0)
  return {
    title: decodeBytes(bytes.subarray(0, zero < 0 ? 32 : zero)).trim(),
    text: decodeBytes(out).replaceAll('\0', ''),
  }
}

export function tcrText(bytes: Uint8Array) {
  const invalid = () => new Error('This TCR book has an invalid or incomplete dictionary.')
  if (ascii.decode(bytes.subarray(0, 9)) !== '!!8-Bit!!') throw invalid()
  let pos = 9
  const dictionary: Uint8Array[] = []
  for (let i = 0; i < 256; i++) {
    if (pos >= bytes.length) throw invalid()
    const len = bytes[pos++]
    if (pos + len > bytes.length) throw invalid()
    dictionary.push(bytes.subarray(pos, pos + len))
    pos += len
  }
  let length = 0
  for (let i = pos; i < bytes.length; i++) {
    length += dictionary[bytes[i]].length
    if (length > maxText) throw new Error('This TCR book is too large to expand.')
  }
  const out = new Uint8Array(length)
  let dst = 0
  for (; pos < bytes.length; pos++) {
    const value = dictionary[bytes[pos]]
    out.set(value, dst)
    dst += value.length
  }
  return decodeBytes(out).replaceAll('\0', '')
}
