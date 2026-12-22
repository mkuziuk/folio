import {
  createCipheriv,
  createDecipheriv,
  createHash,
  createHmac,
  generateKeyPair,
  hkdfSync,
  privateDecrypt,
  publicEncrypt,
  randomBytes,
} from 'node:crypto'
import { promisify } from 'node:util'

export const isObjectId = (id: unknown): id is string =>
  typeof id === 'string' && /^[a-f0-9]{64}$/.test(id)
export const digest = (data: string | Uint8Array) => createHash('sha256').update(data).digest('hex')

export interface Header {
  version: 1
  id: string
  proof: string
}

export function header(data: Uint8Array): Header {
  try {
    const { version, id, proof } = JSON.parse(Buffer.from(data).toString())
    if (version === 1 && isObjectId(id) && isObjectId(proof)) return { version, id, proof }
  } catch {
    /* A partial file must never look like an empty library. */
  }
  throw new Error(
    'Can’t read this sync library. Check that the folder has finished syncing and Rillo is up to date.',
  )
}

// The random recovery key never goes to the provider. Separate keys protect
// file contents and object names, so hashes do not identify a public book.
export class Vault {
  readonly header: Header
  private encryption: Buffer
  private naming: Buffer

  constructor(
    readonly key = randomBytes(32).toString('base64url'),
    existing?: Header,
  ) {
    const secret = Buffer.from(key, 'base64url')
    if (secret.length !== 32 || secret.toString('base64url') !== key)
      throw new Error('Enter the complete recovery key.')
    const id = existing?.id ?? randomBytes(32).toString('hex')
    const derive = (name: string) =>
      Buffer.from(hkdfSync('sha256', secret, id, 'rillo-sync-v1/' + name, 32))
    this.encryption = derive('content')
    this.naming = derive('names')
    const proof = createHmac('sha256', derive('header')).update(id).digest('hex')
    if (existing && proof !== existing.proof)
      throw new Error('That recovery key doesn’t match this library.')
    this.header = { version: 1, id, proof }
  }

  name(bytes: Uint8Array) {
    return createHmac('sha256', this.naming).update(bytes).digest('hex')
  }

  seal(bytes: Uint8Array) {
    const nonce = randomBytes(12)
    const cipher = createCipheriv('aes-256-gcm', this.encryption, nonce)
    const body = cipher.update(bytes)
    return Buffer.concat([nonce, body, cipher.final(), cipher.getAuthTag()])
  }

  open(id: string, data: Uint8Array) {
    try {
      if (data.length >= 28) {
        const cipher = createDecipheriv('aes-256-gcm', this.encryption, data.subarray(0, 12))
        cipher.setAuthTag(data.subarray(-16))
        const bytes = Buffer.concat([cipher.update(data.subarray(12, -16)), cipher.final()])
        if (this.name(bytes) === id) return bytes
      }
    } catch {
      /* Never return unauthenticated bytes. */
    }
    throw new Error(
      'A sync file is incomplete or damaged. Your local library is safe. Try again when the transfer finishes.',
    )
  }
}

export type Pairing = { code: string; privateKey: string; expires: number }
const expiresIn = 24 * 60 * 60 * 1000
const pairId = (request: Uint8Array) => digest(request).slice(0, 16).toUpperCase()

// The user carries the fingerprint to an already trusted device. Binding the
// request to the exact public key keeps a storage provider from substituting
// another key. Only the requesting device can open the returned envelope.
export async function makeRequest(library: string) {
  const keys = await promisify(generateKeyPair)('rsa', { modulusLength: 3072 })
  const expires = Date.now() + expiresIn
  const publicKey = keys.publicKey.export({ type: 'spki', format: 'pem' }).toString()
  const request = Buffer.from(JSON.stringify({ library, expires, publicKey }))
  const privateKey = keys.privateKey.export({ type: 'pkcs8', format: 'pem' }).toString()
  return { request, pairing: { code: pairId(request), privateKey, expires } }
}

export function approveRequest(vault: Vault, code: string, request: Buffer) {
  if (code !== pairId(request)) throw new Error('The approval code doesn’t match.')
  const { library, expires, publicKey } = JSON.parse(request.toString())
  if (
    library !== vault.header.id ||
    typeof publicKey !== 'string' ||
    !Number.isSafeInteger(expires) ||
    expires <= Date.now() ||
    expires > Date.now() + expiresIn + 300000
  )
    throw new Error('This request expired. Request a new code on the other computer.')
  return publicEncrypt(
    { key: publicKey, oaepHash: 'sha256', oaepLabel: Buffer.from(code) },
    Buffer.from(vault.key),
  )
}

export function acceptApproval(h: Header, pending: Pairing, data: Buffer) {
  if (pending.expires <= Date.now()) throw new Error('This code has expired. Request a new code.')
  const key = privateDecrypt(
    { key: pending.privateKey, oaepHash: 'sha256', oaepLabel: Buffer.from(pending.code) },
    data,
  )
  return new Vault(key.toString(), h)
}
