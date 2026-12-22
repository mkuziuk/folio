import nacl from 'tweetnacl'

// A private LAN origin is not a secure context on the tablet. Secretbox
// protects the messages, but HTTP cannot authenticate the initial web app.
// Only use this prototype on a trusted network.
export const newKey = () => nacl.randomBytes(nacl.secretbox.keyLength)
export const keyString = (key: Uint8Array) =>
  btoa(String.fromCharCode(...key))
    .replace(/=/g, '')
    .replace(/\+/g, '-')
    .replace(/\//g, '_')
export function readKey(value: unknown) {
  if (typeof value !== 'string' || !/^[\w-]{43}$/.test(value))
    throw new Error('Invalid invitation.')
  return Uint8Array.from(atob(value.replace(/-/g, '+').replace(/_/g, '/')), (c) => c.charCodeAt(0))
}

export function seal(key: Uint8Array, message: object) {
  const nonce = nacl.randomBytes(nacl.secretbox.nonceLength)
  const data = new TextEncoder().encode(JSON.stringify(message))
  const box = nacl.secretbox(data, nonce, key)
  const bytes = new Uint8Array(nonce.length + box.length)
  bytes.set(nonce)
  bytes.set(box, nonce.length)
  return bytes
}

export function unseal(key: Uint8Array, bytes: Uint8Array): Record<string, unknown> {
  const offset = nacl.secretbox.nonceLength
  const data = nacl.secretbox.open(bytes.subarray(offset), bytes.subarray(0, offset), key)
  if (!data) throw new Error('Unrecognized tablet message.')
  const message = JSON.parse(new TextDecoder().decode(data))
  if (!message || typeof message !== 'object' || Array.isArray(message))
    throw new Error('Invalid tablet message.')
  return message
}
