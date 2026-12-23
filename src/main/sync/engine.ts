import { randomBytes, randomUUID } from 'node:crypto'
import { gzip, gunzip } from 'node:zlib'
import { promisify } from 'node:util'
import { advance, changesSince, replay, type Batch, type Catalog, type History } from './journal'
import { Objects, type Report } from './objects'
import { marker, missing, type Remote } from './remote'
import type { CanApply, Packet, SyncStore } from './store'
import { header, type Header, Vault } from './vault'

const compress = promisify(gzip)
const expand = promisify(gunzip)
const maxPacket = 64 * 1024 * 1024
const maxMetadata = 256 * 1024 * 1024

export async function inspect(remote: Remote) {
  const data = await remote.read(marker, 1024)
  return data && header(data)
}

function matches(h: Header | null, vault: Vault) {
  return h?.id === vault.header.id && h.proof === vault.header.proof
}

export class ReservationConflict extends Error {}

// Only an acknowledged creation grants permission to initialize a folder.
// A retry may instead discover a complete library matching the saved key.
export async function reserveLibrary(remote: Remote, recovery?: Vault) {
  if (await remote.create('')) return true
  const existing = await inspect(remote)
  if (existing) {
    if (recovery && matches(existing, recovery)) return false
    throw new ReservationConflict('Another computer already created this library. Connect again.')
  }
  throw new ReservationConflict(
    recovery
      ? 'Couldn’t verify the Rillo folder. If it’s yours and empty, move it aside and sync again.'
      : 'A Rillo folder already exists without its library key. Wait for it to finish syncing or choose an empty folder.',
  )
}

// Only the device which reserved this folder may resume an interrupted
// setup. Never recreate a missing marker for an established library.
export async function createLibrary(remote: Remote, vault: Vault, reserved = false) {
  if (!reserved) await reserveLibrary(remote)
  else if (await inspect(remote)) return verify(remote, vault)
  await remote.create('objects')
  await remote.create('changes')
  await probe(remote, vault)
  await remote.put(marker, Buffer.from(JSON.stringify(vault.header)))
  await verify(remote, vault)
}

export async function verify(remote: Remote, vault: Vault) {
  if (!matches(await inspect(remote), vault)) throw new Error(missing)
}

export async function testConnection(remote: Remote, vault: Vault) {
  await verify(remote, vault)
  await probe(remote, vault)
}

async function probe(remote: Remote, vault: Vault) {
  const name = 'test-' + randomUUID()
  const data = randomBytes(256)
  if (!(await remote.put(name, vault.seal(data)))) throw new Error('Couldn’t write a test file.')
  try {
    const received = await remote.read(name, 1024)
    if (!received || !vault.open(vault.name(data), received).equals(data))
      throw new Error('Couldn’t verify this folder. Check that you have read and write access.')
  } finally {
    await remote.remove(name)
  }
}

async function unpack(vault: Vault, { id, sealed }: Packet): Promise<Batch> {
  const bytes = vault.open(id, sealed)
  const raw = await expand(bytes, { maxOutputLength: maxMetadata })
  return JSON.parse(raw.toString())
}

async function pack(vault: Vault, batch: Batch): Promise<Packet> {
  const raw = Buffer.from(JSON.stringify(batch))
  if (raw.length > maxMetadata)
    throw new Error('This group of notes and conversations is too large to sync at once.')
  const payload = await compress(raw, { level: 3 })
  if (payload.length + 28 > maxPacket) throw new Error('This change is too large to sync at once.')
  return { id: vault.name(payload), sealed: vault.seal(payload) }
}

export interface SyncResult {
  applied: boolean
  pending: boolean
  conflicts: number
}

// Only batches that were integrated into the local library are in this cache.
// The durable outbox and the incoming checkpoint live in the library database.
// If an upload is interrupted the very same encrypted bytes are retried.
export class Engine {
  private batches = new Map<string, Batch>()
  private history?: History
  private captured = -1
  private records = -1

  constructor(
    private store: SyncStore,
    private vault: Vault,
  ) {}

  private async flush(remote: Remote) {
    const library = this.vault.header.id
    for (const packet of [...this.store.packets(library, true)]) {
      const path = 'changes/' + packet.id
      if (!(await remote.put(path, packet.sealed))) {
        const previous = await remote.read(path, maxPacket)
        if (!previous) throw new Error('A sync file hasn’t finished uploading.')
        this.vault.open(packet.id, previous)
      }
      this.store.sent(library, packet.id)
    }
  }

  async run(remote: Remote, canApply: CanApply, report: Report): Promise<SyncResult> {
    const { vault, store } = this
    const library = vault.header.id
    const objects = new Objects(remote, vault, report, store.downloads(library))
    report('Checking for changes…')
    await verify(remote, vault)
    if (!this.history) {
      // Do not hold a SQLite iterator across an await.
      const packets = [...store.packets(library)]
      for (const packet of packets) this.batches.set(packet.id, await unpack(vault, packet))
      this.history = replay(this.batches)
    }
    await this.flush(remote)
    const listed = new Set(await remote.list('changes'))
    for (const id of this.batches.keys()) if (!listed.has(id)) throw new Error(missing)
    const incoming: Packet[] = []
    const received = new Map<string, Batch>()
    for (const id of listed) {
      if (this.batches.has(id)) continue
      const sealed = await remote.read('changes/' + id, maxPacket)
      if (!sealed) throw new Error('Waiting for earlier library changes to finish syncing.')
      const packet = { id, sealed }
      received.set(id, await unpack(vault, packet))
      incoming.push(packet)
    }
    // Validate the graph before adding new local data to a library whose
    // earlier batches may still be arriving from a cloud folder.
    let combined = incoming.length ? new Map([...this.batches, ...received]) : this.batches
    let next = incoming.length ? replay(combined) : undefined
    const before = store.version
    let local: Catalog = this.history.catalog
    let ownWrites = 0
    if (this.captured !== before) {
      local = await store.capture(
        this.history.catalog,
        objects,
        this.records === store.recordVersion,
      )
      const change = changesSince(this.history, local)
      if (change) {
        const packet = await pack(vault, change)
        remote.signal.throwIfAborted()
        // Two clients can submit the very same change in the same millisecond.
        // Such a packet needs one checkpoint, even if it arrived both ways.
        if (received.delete(packet.id))
          incoming.splice(
            incoming.findIndex((p) => p.id === packet.id),
            1,
          )
        store.queue(library, packet)
        this.batches.set(packet.id, change)
        this.history = advance(this.history, packet.id, change, local)
        await this.flush(remote)
        ownWrites = 2
        if (incoming.length) {
          combined = new Map([...this.batches, ...received])
          next = replay(combined)
        }
      }
    }
    // A user can continue reading or editing during an upload. Never
    // overwrite those newer writes with the earlier capture.
    if (store.version !== before + ownWrites) return { applied: false, pending: true, conflicts: 0 }
    this.captured = store.version
    this.records = store.recordVersion
    if (!incoming.length || !next) return { applied: false, pending: false, conflicts: 0 }
    report('Updating the library…')
    const installed = await store.install(
      library,
      local,
      next.catalog,
      incoming,
      objects,
      this.captured,
      canApply,
      remote.signal,
    )
    if (!installed) return { applied: false, pending: true, conflicts: 0 }
    const conflicts = Math.max(0, next.conflicts - this.history.conflicts)
    this.batches = combined
    this.history = next
    this.captured = store.version
    this.records = store.recordVersion
    await objects.clearDownloads()
    return { applied: true, pending: false, conflicts }
  }
}
