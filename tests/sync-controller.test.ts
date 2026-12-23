import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { mkdtemp, mkdir, readFile, writeFile, readdir, rename, rm } from 'node:fs/promises'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import type { SafeStorage } from 'electron'
import { Storage } from '../src/main/storage'
import { LibrarySync } from '../src/main/sync/controller'
import { macProfile } from '../src/main/sync/mac'
import {
  systemProtection,
  ProtectedProfile,
  type Profile,
  type Profiles,
} from '../src/main/sync/profile'
import {
  AccessDenied,
  FolderRemote,
  WebDAV,
  marker,
  type Destination,
  type Remote,
} from '../src/main/sync/remote'
import type { SyncStatus } from '../src/shared/sync'

let root: string, cloud: string
const instances: LibrarySync[] = []
const opened: Storage[] = []

class Keyring implements Profiles {
  current?: Profile
  async load() {
    return structuredClone(this.current)
  }
  async save(profile: Profile) {
    this.current = structuredClone(profile)
    return true
  }
  async clear() {
    this.current = undefined
  }
}

function start(
  db: Storage,
  profiles: Profiles = new Keyring(),
  connect?: (signal: AbortSignal, target: Destination) => Remote,
) {
  const events: SyncStatus[] = []
  const applied = vi.fn()
  const controller = new LibrarySync({
    store: db.sync,
    profiles,
    suggested: () => false,
    choose: async () => cloud,
    changed: (s) => events.push(s),
    applied,
    canApply: () => true,
    connect: connect ? (target, signal) => connect(signal, target) : undefined,
  })
  instances.push(controller)
  return { controller, events, applied }
}

function database(name: string) {
  const db = new Storage(join(root, name), join(root, 'shelf'))
  opened.push(db)
  return db
}

async function add(db: Storage) {
  const path = join(root, 'Calculus.txt')
  await writeFile(path, 'x^2 + C')
  const [book] = await db.import([path])
  return db.finish(book.info!.id, { title: 'Calculus', author: '' }, null)
}

beforeEach(async () => {
  root = await mkdtemp(join(tmpdir(), 'rillo-devices-'))
  cloud = join(root, 'cloud')
  await mkdir(cloud)
  await mkdir(join(root, 'shelf'))
  await writeFile(join(root, 'shelf', 'catalog.json'), '[]')
})
afterEach(async () => {
  for (const instance of instances.splice(0)) instance.close()
  vi.useRealTimers()
  for (const db of opened.splice(0)) db.close()
  await rm(root, { recursive: true, force: true })
})

describe('closing the reader without quitting', () => {
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'Date'] })
  })

  it('stays idle through startup, edits and OS wake until the reader reopens', async () => {
    const db = database('reader')
    const keys = new Keyring()
    const first = start(db, keys).controller
    await first.action({ type: 'folder' })
    first.close()
    const load = vi.spyOn(keys, 'load')
    const { controller, events } = start(db, keys)
    const startup = controller.start()
    controller.suspend()
    await startup
    expect(vi.getTimerCount()).toBe(0)
    controller.resume()
    controller.changed(true)
    controller.suspend()
    await add(db)
    controller.changed()
    controller.wake()
    await controller.action({ type: 'now' })
    expect(controller.finish()).toBeUndefined()
    expect(vi.getTimerCount()).toBe(0)
    await vi.advanceTimersByTimeAsync(3600000)
    expect(events.some((event) => event.phase === 'syncing')).toBe(false)
    controller.resume()
    expect(load).toHaveBeenCalledOnce()
    await vi.advanceTimersByTimeAsync(1500)
    await vi.waitFor(() => expect(controller.status().phase).toBe('ready'))
    expect(await readdir(join(cloud, 'Rillo', 'changes'))).toHaveLength(1)
  })

  it('interrupts transfers and discards queued actions even on an immediate reopen', async () => {
    const connections: AbortSignal[] = []
    const { controller } = start(database('reader'), new Keyring(), (signal) => {
      connections.push(signal)
      const remote = new FolderRemote(cloud, signal)
      if (connections.length === 2)
        remote.read = () =>
          new Promise((_, reject) => {
            signal.addEventListener('abort', () => reject(signal.reason), { once: true })
          })
      return remote
    })
    await controller.action({ type: 'folder' })
    const transfer = controller.action({ type: 'now' })
    const queued = controller.action({ type: 'interval', value: 15 })
    controller.changed(true)
    controller.suspend()
    expect(connections[1].aborted).toBe(true)
    controller.resume()
    await Promise.all([transfer, queued])
    expect(controller.status()).toMatchObject({ phase: 'ready', interval: 'auto' })
    expect(controller.status().problem).toBeUndefined()
    await vi.advanceTimersByTimeAsync(1499)
    expect(connections).toHaveLength(2)
    await vi.advanceTimersByTimeAsync(1)
    expect(connections).toHaveLength(3)
    await vi.waitFor(() => expect(controller.status().phase).toBe('ready'))
  })

  it.each([
    ['manual', 'reopen'],
    ['disconnect', 'reopen'],
    ['manual', 'quit'],
    ['disconnect', 'quit'],
  ] as const)('honors %s while a transfer aborts across close and %s', async (type, next) => {
    const db = database('reader')
    const keys = new Keyring()
    const stalled = Promise.withResolvers<never>()
    const entered = Promise.withResolvers<void>()
    const block = () => {
      entered.resolve()
      return stalled.promise
    }
    const connections: AbortSignal[] = []
    const connect = (signal: AbortSignal) => {
      connections.push(signal)
      const remote = new FolderRemote(cloud, signal)
      if (connections.length === 2) {
        if (next === 'quit') remote.list = block
        else remote.read = block
      }
      return remote
    }
    const { controller } = start(db, keys, connect)
    await controller.action({ type: 'folder' })
    const transfer = controller.action({ type: 'now' })
    await entered.promise
    const request = controller.action(
      type === 'manual' ? { type: 'interval', value: 'manual' } : { type },
    )
    expect(connections[1].aborted).toBe(true)
    controller.suspend()
    if (next === 'reopen') controller.resume()
    controller.wake()
    const quit = next === 'quit' ? controller.finish() : undefined
    if (next === 'quit') {
      expect(quit).toBeDefined()
      // The listing ignores cancellation for longer than the quit budget.
      await vi.advanceTimersByTimeAsync(2500)
      await quit
      if (type === 'manual') expect(keys.current?.interval).toBe('manual')
      else expect(keys.current).toBeUndefined()
    }
    stalled.reject(connections[1].reason)
    await Promise.all([transfer, request, quit])
    const phase = type === 'manual' ? 'ready' : 'off'
    expect(controller.status().phase).toBe(phase)
    await vi.advanceTimersByTimeAsync(3600000)
    controller.close()
    const restarted = start(db, keys, connect).controller
    await restarted.start()
    restarted.wake()
    await vi.advanceTimersByTimeAsync(3600000)
    expect(restarted.status().phase).toBe(phase)
    if (type === 'manual') expect(restarted.status().interval).toBe('manual')
    expect(connections).toHaveLength(2)
  })

  it.each(['reopen', 'quit', 'saving'])('honors canceled pairing across %s', async (next) => {
    const source = start(database('trusted')).controller
    await source.action({ type: 'folder' })
    const db = database('reader')
    const keys = new Keyring()
    const started = Promise.withResolvers<void>()
    const reply = Promise.withResolvers<Buffer>()
    const { controller } = start(db, keys, (signal) => {
      const remote: Remote = new FolderRemote(cloud, signal)
      const read = remote.read.bind(remote)
      remote.read = (path, limit) => {
        if (!path.startsWith('approval-')) return read(path, limit)
        started.resolve()
        return reply.promise
      }
      return remote
    })
    await controller.action({ type: 'folder' })
    const { code } = await controller.action({ type: 'request' })
    expect(keys.current?.pairing).toBeDefined()
    const pending = controller.action({ type: 'now' })
    await started.promise
    await source.action({ type: 'approve', code: code! })
    source.close()
    const response = await readFile(join(cloud, 'Rillo', 'approval-' + code))
    const finishWrite = Promise.withResolvers<void>()
    if (next === 'saving') {
      const writing = Promise.withResolvers<void>()
      const save = keys.save.bind(keys)
      vi.spyOn(keys, 'save').mockImplementationOnce(async (profile) => {
        writing.resolve()
        await finishWrite.promise
        return save(profile)
      })
      reply.resolve(response)
      await writing.promise
      expect(controller.status().phase).toBe('waiting')
    }
    const cancel = controller.action({ type: 'cancelSetup' })
    controller.suspend()
    finishWrite.resolve()
    if (next === 'quit') {
      const quit = controller.finish()
      await vi.advanceTimersByTimeAsync(2500)
      await quit
    } else controller.resume()
    await cancel
    expect(keys.current).toBeUndefined()
    reply.resolve(response)
    await pending
    await vi.advanceTimersByTimeAsync(3600000)
    expect(controller.status().phase).toBe('off')
    expect(() => controller.recoveryKey()).toThrow('Unlock')
    controller.close()
    const restarted = start(db, keys).controller
    await restarted.start()
    expect(restarted.status().phase).toBe('off')
  })

  it('keeps the saved profile if the window closes during the first folder reservation', async () => {
    const keys = new Keyring()
    const reserving = Promise.withResolvers<void>()
    const { controller } = start(database('reader'), keys, (signal) => {
      const remote = new FolderRemote(cloud, signal)
      if (!keys.current)
        remote.create = () =>
          new Promise((_, reject) => {
            reserving.resolve()
            signal.addEventListener('abort', () => reject(signal.reason), { once: true })
          })
      return remote
    })
    const setup = controller.action({ type: 'folder' })
    await reserving.promise
    const key = controller.recoveryKey()
    controller.suspend()
    await setup
    expect(keys.current?.creating).toBe('new')
    expect(vi.getTimerCount()).toBe(0)
    controller.resume()
    await vi.advanceTimersByTimeAsync(1500)
    await vi.waitFor(() => expect(controller.status().lastSync).toBeTruthy())
    expect(controller.recoveryKey() === key).toBe(true)
    expect(keys.current?.creating).toBeUndefined()
  })

  it('preserves the key when WebDAV creates the folder but the MKCOL reply is lost', async () => {
    const login = {
      provider: 'webdav' as const,
      address: 'https://example.test/books/',
      username: 'reader',
      password: 'test',
    }
    const db = database('reader')
    const keys = new Keyring()
    const created = Promise.withResolvers<void>()
    let exists = false
    const requests: string[] = []
    const connect = (signal: AbortSignal) =>
      new WebDAV(login, signal, async (url, init) => {
        const path = new URL(String(url)).pathname
        requests.push(init?.method + ' ' + path)
        if (init?.method === 'GET') return new Response(null, { status: 404 })
        if (init?.method === 'MKCOL' && path === '/books/Rillo/') {
          if (exists) return new Response(null, { status: 405 })
          exists = true
          created.resolve()
          return new Promise((_, reject) => {
            signal.addEventListener('abort', () => reject(signal.reason), { once: true })
          })
        }
        throw new Error('Unexpected request')
      })
    const { controller } = start(db, keys, connect)
    const setup = controller.action({ type: 'connect', login })
    await created.promise
    const key = controller.recoveryKey()
    controller.suspend()
    await setup
    controller.resume()
    expect((await controller.action({ type: 'now' })).problem).toBeTruthy()
    expect(keys.current?.key === key).toBe(true)
    controller.close()
    const restarted = start(db, keys, connect).controller
    await restarted.start()
    expect((await restarted.action({ type: 'now' })).problem).toBeTruthy()
    expect(restarted.recoveryKey() === key).toBe(true)
    expect(keys.current?.creating).toBe('new')
    expect([...new Set(requests)]).toEqual(['GET /books/Rillo/' + marker, 'MKCOL /books/Rillo/'])
  })

  it('honors fixed intervals and manual sync across window closes', async () => {
    const { controller, events } = start(database('reader'))
    await controller.action({ type: 'folder' })
    await controller.action({ type: 'interval', value: 15 })
    events.length = 0
    controller.suspend()
    await vi.advanceTimersByTimeAsync(600000)
    controller.resume()
    controller.wake()
    await vi.advanceTimersByTimeAsync(299999)
    expect(events).toHaveLength(0)
    await vi.advanceTimersByTimeAsync(1)
    expect(events[0].phase).toBe('syncing')
    await vi.waitFor(() => expect(controller.status().phase).toBe('ready'))
    await controller.action({ type: 'interval', value: 'manual' })
    controller.suspend()
    controller.resume()
    controller.wake()
    expect(vi.getTimerCount()).toBe(0)
    expect(controller.status()).toMatchObject({ phase: 'ready', interval: 'manual' })
  })
})

describe('device setup', () => {
  it('stays disconnected if a temporary download is still in use', async () => {
    const db = database('reader')
    const keys = new Keyring()
    const { controller } = start(db, keys)
    await controller.action({ type: 'folder' })
    vi.spyOn(db.sync, 'clearDownloads').mockImplementationOnce(() => {
      throw Object.assign(new Error('Busy'), { code: 'EBUSY' })
    })
    const state = await controller.action({ type: 'disconnect' })
    expect(state.phase).toBe('off')
    expect(state.problem).toBeTruthy()
    expect(keys.current).toBeUndefined()
    expect(() => controller.recoveryKey()).toThrow('Unlock')
  })

  // Both multi-device cases open two on-disk libraries and transfer a book.
  // File operations alone can exceed the five-second default on Windows CI.
  it('resumes the same history after disconnecting and editing the library offline', async () => {
    const db = database('reader')
    const { id } = await add(db)
    const keys = new Keyring()
    const { controller } = start(db, keys)
    const rename = (title: string) => db.update({ type: 'edit', ids: [id], changes: { title } })
    const mark = {
      bookId: id,
      id: 'm',
      type: 'note' as const,
      page: 1,
      color: 'yellow' as const,
      chapter: '',
      quote: '',
      created: 1,
      note: 'First draft',
    }
    db.putMark(mark)
    expect((await controller.action({ type: 'folder' })).lastSync).toBeTruthy()
    const key = controller.recoveryKey()
    rename('Second edition')
    db.putMark({ ...mark, note: 'Final draft' })
    expect((await controller.action({ type: 'now' })).lastSync).toBeTruthy()
    expect((await controller.action({ type: 'disconnect' })).phase).toBe('off')
    expect(keys.current).toBeUndefined()
    expect(() => controller.recoveryKey()).toThrow('Unlock')
    rename('My offline edit')
    expect((await controller.action({ type: 'folder' })).phase).toBe('locked')
    expect((await controller.action({ type: 'unlock', key })).lastSync).toBeTruthy()
    const other = database('other')
    const second = start(other).controller
    await second.action({ type: 'folder' })
    expect((await second.action({ type: 'unlock', key })).lastSync).toBeTruthy()
    for (const storage of [db, other]) {
      expect(storage.book(id).title).toBe('My offline edit')
      expect(storage.marks(id)).toEqual([{ ...mark, note: 'Final draft' }])
    }
  }, 15000)

  it('approves a new computer even when the two computers are never online together', async () => {
    const source = database('source'),
      dest = database('dest')
    const book = await add(source)
    const trusted = new Keyring(),
      newcomer = new Keyring()
    const first = start(source, trusted)
    expect(await first.controller.action({ type: 'folder' })).toMatchObject({
      phase: 'ready',
      needsBackup: true,
    })
    const key = first.controller.recoveryKey()
    expect(JSON.stringify(first.events).includes(key)).toBe(false)
    first.controller.close()

    const second = start(dest, newcomer)
    expect(await second.controller.action({ type: 'folder' })).toMatchObject({ phase: 'locked' })
    const waiting = await second.controller.action({ type: 'request' })
    expect(waiting.phase).toBe('waiting')
    expect(waiting.code).toHaveLength(16)
    expect(JSON.stringify(second.events)).not.toContain('PRIVATE KEY')
    expect(newcomer.current?.key).toBeUndefined()
    expect(dest.library.books).toHaveLength(0)
    second.controller.close()

    const again = start(source, trusted)
    await again.controller.start()
    expect((await again.controller.action({ type: 'approve', code: '0000' })).problem).toContain(
      'code',
    )
    const code = waiting.code!.toLowerCase().match(/.{4}/g)!.join(' ')
    expect((await again.controller.action({ type: 'approve', code })).message).toContain('approved')
    again.controller.close()

    const approved = start(dest, newcomer)
    await approved.controller.start()
    expect(approved.controller.status()).toMatchObject({ phase: 'waiting', code: waiting.code })
    expect((await approved.controller.action({ type: 'now' })).phase).toBe('ready')
    expect(approved.controller.recoveryKey() === key).toBe(true)
    expect(approved.applied).toHaveBeenCalledOnce()
    expect(dest.book(book.id).title).toBe('Calculus')
    expect((await approved.controller.action({ type: 'cancelSetup' })).phase).toBe('ready')
    expect((await readdir(join(cloud, 'Rillo'))).sort()).toEqual(['changes', marker, 'objects'])
    expect((await approved.controller.action({ type: 'disconnect' })).phase).toBe('off')
    expect(newcomer.current).toBeUndefined()
    expect(dest.book(book.id).title).toBe('Calculus')
    expect(() => approved.controller.recoveryKey()).toThrow('Unlock')
  }, 15000)

  it('durably saves the key before publishing a marker and resumes a lost upload acknowledgement', async () => {
    const db = database('source'),
      keyring = new Keyring()
    await add(db)
    const damaged = start(db, keyring, (signal) => {
      const remote = new FolderRemote(cloud, signal)
      const put = remote.put.bind(remote)
      remote.put = async (path, data) => {
        if (path !== marker) return put(path, data)
        expect(keyring.current?.key).toBeTruthy()
        expect(keyring.current?.creating).toBe('reserved')
        await put(path, data)
        throw new Error('lost acknowledgement')
      }
      return remote
    })
    expect((await damaged.controller.action({ type: 'folder' })).problem).toContain(
      'acknowledgement',
    )
    const key = damaged.controller.recoveryKey()
    damaged.controller.close()
    const next = start(db, keyring)
    await next.controller.start()
    expect((await next.controller.action({ type: 'now' })).lastSync).toBeTruthy()
    expect(next.controller.recoveryKey() === key).toBe(true)
    expect(keyring.current?.creating).toBeUndefined()
    expect(await readdir(join(cloud, 'Rillo', 'changes'))).toHaveLength(1)
  })

  it('does not publish a library if secure storage fails or the key has not been saved', async () => {
    const keyring = new Keyring(),
      db = database('source')
    const fail = vi.spyOn(keyring, 'save').mockRejectedValueOnce(new Error('Locked'))
    const { controller } = start(db, keyring)
    expect((await controller.action({ type: 'folder' })).problem).toBe('Locked')
    expect(await readdir(cloud)).toEqual([])
    fail.mockResolvedValue(false)
    expect(await controller.action({ type: 'folder' })).toMatchObject({
      sessionOnly: true,
      awaitingBackup: true,
    })
    await controller.action({ type: 'now' })
    expect(await readdir(cloud)).toEqual([])
    expect((await controller.action({ type: 'backedUp' })).lastSync).toBeTruthy()
    expect(await readdir(join(cloud, 'Rillo'))).toContain(marker)
    expect(keyring.current).toBeUndefined()
  })

  it.each(['new folder', 'verified marker'])(
    'recovers a failed reservation with the original key and a %s',
    async (recovery) => {
      const db = database('reader')
      const keys = new Keyring()
      const interrupted = start(db, keys, (signal) => {
        const remote = new FolderRemote(cloud, signal)
        const create = remote.create.bind(remote)
        remote.create = async (directory) => {
          await create(directory)
          throw new Error('Lost reservation response')
        }
        return remote
      }).controller
      expect((await interrupted.action({ type: 'folder' })).problem).toContain('Lost reservation')
      const key = interrupted.recoveryKey()
      interrupted.close()

      const folder = join(cloud, 'Rillo')
      const retry = start(db, keys).controller
      await retry.start()
      expect((await retry.action({ type: 'now' })).problem).toContain('verify')
      expect(await readdir(folder)).toEqual([])
      if (recovery === 'new folder') {
        await rename(folder, join(cloud, 'unconfirmed'))
      } else {
        const header = keys.current!.header
        await writeFile(join(folder, marker), JSON.stringify({ ...header, proof: '0'.repeat(64) }))
        expect((await retry.action({ type: 'now' })).problem).toContain('Another computer')
        expect(await readdir(folder)).toEqual([marker])
        await mkdir(join(folder, 'changes'))
        await mkdir(join(folder, 'objects'))
        await writeFile(join(folder, marker), JSON.stringify(header))
      }
      expect((await retry.action({ type: 'now' })).lastSync).toBeTruthy()
      expect(retry.recoveryKey() === key).toBe(true)
      expect(keys.current?.creating).toBeUndefined()
    },
  )

  it('does not initialize an incomplete folder and lets only one first writer reserve it', async () => {
    await mkdir(join(cloud, 'Rillo'))
    const a = start(database('a')),
      b = start(database('b'))
    expect((await a.controller.action({ type: 'folder' })).problem).toContain('already exists')
    expect(await readdir(join(cloud, 'Rillo'))).toEqual([])
    await rm(join(cloud, 'Rillo'), { recursive: true })
    const results = await Promise.all([a, b].map((x) => x.controller.action({ type: 'folder' })))
    expect(results.filter((s) => s.phase === 'ready')).toHaveLength(1)
    expect((await readdir(join(cloud, 'Rillo'))).sort()).toEqual(['changes', marker, 'objects'])
  })

  it('enables a manual schedule across launches, and only responds to edits in automatic mode', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'Date'] })
    const db = database('a'),
      keyring = new Keyring()
    const a = start(db, keyring)
    await a.controller.action({ type: 'folder' })
    await a.controller.action({ type: 'interval', value: 'manual' })
    a.controller.close()
    const b = start(db, keyring)
    await b.controller.start()
    const syncing = () => b.events.filter((event) => event.phase === 'syncing').length
    await add(db)
    b.controller.changed()
    b.controller.wake()
    await vi.advanceTimersByTimeAsync(3600000)
    expect(syncing()).toBe(0)
    await b.controller.action({ type: 'interval', value: 15 })
    b.controller.changed(true)
    await vi.advanceTimersByTimeAsync(899999)
    expect(syncing()).toBe(0)
    await vi.advanceTimersByTimeAsync(1)
    await vi.waitFor(() => expect(b.controller.status().phase).toBe('ready'))
    expect(syncing()).toBeGreaterThan(0)
    expect(await readdir(join(cloud, 'Rillo', 'changes'))).toHaveLength(1)
    await b.controller.action({ type: 'interval', value: 'auto' })
    b.events.length = 0
    for (let i = 0; i < 6; i++) {
      b.controller.changed()
      await vi.advanceTimersByTimeAsync(9500)
    }
    b.controller.changed()
    await vi.advanceTimersByTimeAsync(2999)
    expect(syncing()).toBe(0)
    await vi.advanceTimersByTimeAsync(1)
    expect(syncing()).toBeGreaterThan(0)
    await vi.waitFor(() => expect(b.controller.status().phase).toBe('ready'))
    await b.controller.action({ type: 'interval', value: 'manual' })
    b.events.length = 0
    b.controller.changed(true)
    b.controller.wake()
    await vi.advanceTimersByTimeAsync(3600000)
    expect(syncing()).toBe(0)
    expect(b.controller.status()).toMatchObject({ phase: 'ready', interval: 'manual' })
  })

  it('limits the final automatic upload on quit when a provider stops responding', async () => {
    const db = database('a')
    let stalled = false
    const interrupted = vi.fn()
    const { controller } = start(db, new Keyring(), (signal) => {
      const remote = new FolderRemote(cloud, signal)
      if (stalled)
        remote.read = async () =>
          new Promise((_, reject) => {
            signal.addEventListener(
              'abort',
              () => {
                interrupted()
                reject(signal.reason)
              },
              { once: true },
            )
          })
      return remote
    })
    await controller.action({ type: 'folder' })
    stalled = true
    await add(db)
    controller.changed()
    await controller.finish(25)
    expect(interrupted).toHaveBeenCalledOnce()
    expect(db.library.books).toHaveLength(1)
  })

  it('avoids the credential store on ordinary launches, including after an update', async () => {
    const file = join(root, 'Library Sync')
    const resolve = vi.fn((): SafeStorage => {
      throw Error('Unexpected credential request')
    })
    const saved = new ProtectedProfile(file, systemProtection(resolve))
    for (const name of ['fresh', 'reopened', 'updated']) {
      const { controller } = start(database(name), saved)
      await controller.start()
      controller.wake()
      expect(controller.status().phase).toBe('off')
      expect(controller.setup().phase).toBe('off')
      controller.close()
    }
    await writeFile(file, '')
    await expect(saved.load()).rejects.toThrow('Invalid sync settings')
    await writeFile(file, Buffer.alloc(1024 * 1024 + 1))
    await expect(saved.load()).rejects.toThrow('Invalid sync settings')
    await rm(file)
    await mkdir(file)
    await expect(saved.load()).rejects.toThrow('Invalid sync settings')
    expect(resolve).not.toHaveBeenCalled()
  })

  it('never sends a legacy Mac connection to the new helper or changes it on disconnect', async () => {
    const file = join(root, 'Library Sync')
    await writeFile(file, 'older encrypted connection')
    const db = database('reader')
    const { controller, events } = start(db, macProfile(root, join(root, 'missing-helper')))
    await controller.start()
    controller.suspend()
    controller.resume()
    controller.wake()
    expect(controller.setup()).toMatchObject({ phase: 'off', interval: 'auto' })
    expect(events).toHaveLength(0)
    // A real helper failure must never turn into an unprotected save.
    const state = await controller.action({ type: 'folder' })
    expect(state.phase).toBe('off')
    expect(state.problem).toMatch(/protect sync settings/)
    expect(await readdir(cloud)).toEqual([])
    expect((await controller.action({ type: 'disconnect' })).phase).toBe('off')
    expect(await readFile(file, 'utf8')).toBe('older encrypted connection')
  })

  it.runIf(process.platform !== 'win32')(
    'uses session-only sync when a Mac has no Secure Enclave',
    async () => {
      const helper = join(root, 'sync-profile')
      await writeFile(helper, '#!/bin/sh\nexit 69\n', { mode: 0o700 })
      const profile = macProfile(root, helper)
      const { controller } = start(database('reader'), profile)
      await controller.start()
      expect(await controller.action({ type: 'folder' })).toMatchObject({
        sessionOnly: true,
        awaitingBackup: true,
      })
      expect(await readdir(cloud)).toEqual([])
      expect((await controller.action({ type: 'backedUp' })).lastSync).toBeTruthy()
      expect(await profile.load()).toBeUndefined()
      const file = join(root, 'Library Sync.device')
      await writeFile(file, 'protected on a different Mac')
      await expect(profile.load()).rejects.toThrow()
      await expect(profile.save({} as Profile)).rejects.toThrow('Secure storage')
      expect(await readFile(file, 'utf8')).toBe('protected on a different Mac')
    },
  )

  it.each(['denied', 'damaged'])(
    'protects a %s saved connection while the reader remains usable',
    async (failure) => {
      const file = join(root, 'Library Sync')
      await writeFile(file, 'encrypted')
      const open = vi.fn(async () => {
        if (failure === 'denied') throw Error('private details')
        return { result: '{' }
      })
      const seal = vi.fn(async () => Buffer.from('new'))
      const saved = new ProtectedProfile(file, { seal, open })
      const db = database('reader')
      const { controller, events } = start(db, saved)
      await controller.start()
      expect(controller.status().phase).toBe('unavailable')
      expect(controller.status().problem).toContain('saved sync settings')
      expect(JSON.stringify(events)).not.toContain('private details')
      await add(db)
      controller.changed(true)
      controller.wake()
      controller.suspend()
      controller.resume()
      for (const type of ['now', 'cancelSetup', 'folder'] as const) {
        expect((await controller.action({ type })).phase).toBe('unavailable')
      }
      expect(await readdir(cloud)).toEqual([])
      expect(open).toHaveBeenCalledOnce()
      expect(seal).not.toHaveBeenCalled()
      expect(await readFile(file, 'utf8')).toBe('encrypted')
      await controller.action({ type: 'disconnect' })
      expect(await saved.load()).toBeUndefined()
      expect(db.library.books).toHaveLength(1)
    },
  )

  it('preserves a previously paused schedule as manual until the user chooses automatic', async () => {
    const keys = new Keyring()
    const db = database('reader')
    const first = start(db, keys).controller
    await first.action({ type: 'folder' })
    first.close()
    const file = join(root, 'Library Sync')
    await writeFile(file, 'encrypted')
    let value = JSON.stringify({ ...keys.current, paused: true })
    const saved = new ProtectedProfile(file, {
      open: async () => ({ result: value }),
      seal: async (next) => {
        value = next
        return Buffer.from('encrypted')
      },
    })
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'Date'] })
    const { controller, events } = start(db, saved)
    await controller.start()
    expect(controller.status()).toMatchObject({ phase: 'ready', interval: 'manual' })
    controller.wake()
    controller.changed(true)
    await vi.advanceTimersByTimeAsync(3600000)
    expect(events.some((event) => event.phase === 'syncing')).toBe(false)
    await controller.action({ type: 'interval', value: 'auto' })
    expect(JSON.parse(value)).not.toHaveProperty('paused')
    controller.close()
    const restored = start(db, saved)
    await restored.controller.start()
    await vi.advanceTimersByTimeAsync(1500)
    expect(restored.events.some((event) => event.phase === 'syncing')).toBe(true)
    await vi.waitFor(() => expect(restored.controller.status().phase).toBe('ready'))
  })

  it.runIf(process.platform === 'linux').each(['basic_text', 'unknown'])(
    'rejects the %s backend even if Electron offers encryption',
    async (backend) => {
      const encrypt = vi.fn()
      const storage = {
        isAsyncEncryptionAvailable: async () => true,
        getSelectedStorageBackend: () => backend,
        encryptStringAsync: encrypt,
      } as unknown as SafeStorage
      const saved = new ProtectedProfile(
        join(root, 'Library Sync'),
        systemProtection(() => storage),
      )
      expect(await saved.save({} as Profile)).toBe(false)
      expect(await saved.load()).toBeUndefined()
      expect(encrypt).not.toHaveBeenCalled()
    },
  )

  it('keeps secrets out of unprotected files and handles a locked keyring without overwriting it', async () => {
    const path = join(root, 'config')
    const keys = new Keyring()
    const first = start(database('a'), keys)
    await first.controller.action({ type: 'folder' })
    const profile = keys.current!
    const unprotected = new ProtectedProfile(path)
    expect(await unprotected.save(profile)).toBe(false)
    expect(await unprotected.load()).toBeUndefined()
    const storage = {
      isAsyncEncryptionAvailable: async () => true,
      getSelectedStorageBackend: () => 'gnome_libsecret',
      encryptStringAsync: vi.fn(async (value: string) => Buffer.from('protected ' + value)),
      decryptStringAsync: async (value: Buffer) => ({
        result: value.toString().slice(10),
        shouldReEncrypt: true,
      }),
    } as unknown as SafeStorage
    const resolve = vi.fn(() => storage)
    const saved = new ProtectedProfile(path, systemProtection(resolve))
    expect(resolve).not.toHaveBeenCalled()
    expect(await saved.save(profile)).toBe(true)
    expect(await saved.load()).toEqual(profile)
    expect(storage.encryptStringAsync).toHaveBeenCalledTimes(2)
    await expect(unprotected.load()).rejects.toThrow('Secure storage')
    await expect(unprotected.save(profile)).rejects.toThrow('Secure storage')
    expect(await saved.load()).toEqual(profile)
    await saved.clear()
    expect(await saved.load()).toBeUndefined()
  })

  it('uses a replacement password only after verifying the same library', async () => {
    const keyring = new Keyring()
    let password = 'original'
    const { controller, events } = start(database('a'), keyring, (signal, target) => {
      const remote = new FolderRemote(cloud, signal)
      if (target.provider === 'folder' || target.password !== password)
        remote.read = async () => {
          throw new AccessDenied('Denied')
        }
      return remote
    })
    const login = { provider: 'koofr' as const, username: 'example@example.org', password }
    expect((await controller.action({ type: 'connect', login })).phase).toBe('ready')
    password = 'replacement'
    expect(await controller.action({ type: 'now' })).toMatchObject({
      phase: 'unavailable',
      needsPassword: true,
    })
    expect(
      (await controller.action({ type: 'reauthenticate', password: 'incorrect' })).problem,
    ).toBe('Denied')
    expect(keyring.current?.target).toEqual(expect.objectContaining({ password: 'original' }))
    expect((await controller.action({ type: 'reauthenticate', password })).phase).toBe('ready')
    expect(keyring.current?.target).toEqual(expect.objectContaining({ password }))
    expect(JSON.stringify(events)).not.toContain(password)
  })
})
