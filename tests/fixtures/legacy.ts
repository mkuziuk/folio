export function palmFixture(text: string, compressed?: number[]) {
  const bytes = new TextEncoder().encode(text)
  const record = compressed ? Uint8Array.from(compressed) : bytes
  const result = new Uint8Array(112 + record.length)
  const view = new DataView(result.buffer)
  result.set(new TextEncoder().encode('The Lighthouse'))
  result.set(new TextEncoder().encode('TEXtREAd'), 60)
  view.setUint16(76, 2)
  view.setUint32(78, 96)
  view.setUint32(86, 112)
  view.setUint16(96, compressed ? 2 : 1)
  view.setUint32(100, bytes.length)
  view.setUint16(104, 1)
  view.setUint16(106, 4096)
  result.set(record, 112)
  return result
}
export function tcrFixture() {
  const data = Array.from(new TextEncoder().encode('!!8-Bit!!'))
  const pieces = ['A red ', 'fox ', 'on the ', 'dune.']
  for (let i = 0; i < 256; i++) {
    const contents = new TextEncoder().encode(pieces[i] ?? '')
    data.push(contents.length, ...contents)
  }
  return new Uint8Array([...data, 0, 1, 2, 3])
}
