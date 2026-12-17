/** Decode one independently compressed PalmDOC record into a bounded buffer. */
export function expandRecord(bytes: Uint8Array, out: Uint8Array) {
  let written = 0
  function invalid(): never {
    throw new Error('The PalmDOC record is incomplete or damaged.')
  }
  const put = (value: number) => {
    if (written >= out.length) invalid()
    out[written++] = value
  }
  for (let i = 0; i < bytes.length && written < out.length;) {
    const code = bytes[i++]
    if (code === 0 || (code >= 9 && code <= 127)) put(code)
    else if (code <= 8) {
      if (i + code > bytes.length) invalid()
      for (let k = 0; k < code; k++) put(bytes[i++])
    } else if (code >= 192) {
      put(32)
      put(code ^ 128)
    } else {
      if (i >= bytes.length) invalid()
      const pair = ((code & 63) << 8) | bytes[i++]
      const distance = pair >> 3
      if (!distance || distance > written) invalid()
      // The match may overlap the output being written.
      for (let k = 0; k < (pair & 7) + 3; k++) put(out[written - distance])
    }
  }
  return written
}
