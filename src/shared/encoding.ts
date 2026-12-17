// Some older electronic books predate Unicode and do not declare an encoding.
// Prefer lossless UTF-8, then try the two common Western and Cyrillic encodings.
export function decodeBytes(bytes: Uint8Array) {
  let charset =
    bytes[0] === 0xff && bytes[1] === 0xfe
      ? 'utf-16le'
      : bytes[0] === 0xfe && bytes[1] === 0xff
        ? 'utf-16be'
        : 'utf-8'
  const head = new TextDecoder().decode(bytes.subarray(0, 800))
  const declared = head.match(/(?:charset|encoding)\s*=\s*["']?([\w-]+)/i)?.[1]
  if (declared && !head.includes('\u0000')) charset = declared
  try {
    return new TextDecoder(charset, { fatal: true }).decode(bytes)
  } catch {
    const cp = new TextDecoder('windows-1251').decode(bytes)
    const russian = (cp.match(/[а-яё]{3,}/gi)?.length ?? 0) > Math.max(1, bytes.length / 350)
    return russian ? cp : new TextDecoder('windows-1252').decode(bytes)
  }
}
