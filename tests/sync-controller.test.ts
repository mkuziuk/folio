import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { mkdtemp, mkdir, readFile, writeFile, readdir, rename, rm } from 'node:fs/promises'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import type { SafeStorage } from 'electron'
import { Storage } from '../src/main/storage'
import { LibrarySync } from '../src/main/sync/controller'
import {
  KeychainAccessNeeded,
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
    const queued = controller.action({ type: 'interval', value: 'manual' })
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
    ['stop', 'reopen'],
    ['disconnect', 'reopen'],
    ['stop', 'quit'],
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
    const request = controller.action({ type })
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
      if (type === 'stop') expect(keys.current?.paused).toBe(true)
      else expect(keys.current).toBeUndefined()
    }
    stalled.reject(connections[1].reason)
    await Promise.all([transfer, request, quit])
    const phase = type === 'stop' ? 'paused' : 'off'
    expect(controller.status().phase).toBe(phase)
    await vi.advanceTimersByTimeAsync(3600000)
    controller.close()
    const restarted = start(db, keys, connect).controller
    await restarted.start()
    restarted.wake()
    await vi.advanceTimersByTimeAsync(3600000)
    expect(restarted.status().phase).toBe(phase)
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

  it('honors fixed intervals, manual sync and a user pause across window closes', async () => {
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
    await controller.action({ type: 'interval', value: 'auto' })
    await controller.action({ type: 'stop' })
    controller.suspend()
    controller.resume()
    controller.wake()
    expect(vi.getTimerCount()).toBe(0)
    expect(controller.status().phase).toBe('paused')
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
  })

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
  })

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
    await b.controller.action({ type: 'stop' })
    b.events.length = 0
    b.controller.changed(true)
    b.controller.wake()
    await vi.advanceTimersByTimeAsync(3600000)
    expect(syncing()).toBe(0)
    expect(b.controller.status().phase).toBe('paused')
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
    const probe = vi.fn(async () => false)
    const resolve = vi.fn((): SafeStorage => {
      throw Error('Unexpected credential request')
    })
    for (const name of ['fresh', 'reopened', 'updated']) {
      const { controller } = start(database(name), new ProtectedProfile(file, resolve, probe))
      await controller.start()
      controller.wake()
      expect(controller.status().phase).toBe('off')
      expect(controller.setup().phase).toBe('off')
      controller.close()
    }
    await writeFile(file, '')
    await expect(new ProtectedProfile(file, resolve, probe).load()).rejects.toThrow(
      'Invalid sync settings',
    )
    await rm(file)
    await mkdir(file)
    await expect(new ProtectedProfile(file, resolve, probe).load()).rejects.toThrow(
      'Invalid sync settings',
    )
    expect(resolve).not.toHaveBeenCalled()
    expect(probe).not.toHaveBeenCalled()
  })

  it('leaves protected settings untouched if the noninteractive check fails', async () => {
    const file = join(root, 'Library Sync')
    await writeFile(file, 'encrypted')
    const resolve = vi.fn((): SafeStorage => {
      throw Error('Unexpected credential request')
    })
    for (const probe of [
      () => Promise.resolve(false),
      () => Promise.reject(new Error('Unavailable')),
      () => {
        throw new Error('Missing native module')
      },
    ]) {
      const saved = new ProtectedProfile(file, resolve, probe)
      await expect(saved.load()).rejects.toBeInstanceOf(KeychainAccessNeeded)
      const { controller } = start(database('locked-' + instances.length), saved)
      await controller.start()
      expect(controller.setup()).toMatchObject({ phase: 'paused', needsKeychain: true })
      controller.wake()
      controller.changed(true)
      controller.suspend()
      controller.resume()
      for (const type of ['now', 'cancelSetup', 'folder'] as const) {
        expect((await controller.action({ type })).needsKeychain).toBe(true)
      }
      expect(controller.finish()).toBeUndefined()
      expect(await readFile(file, 'utf8')).toBe('encrypted')
      controller.close()
    }
    expect(resolve).not.toHaveBeenCalled()
  })

  it('asks only on an explicit unlock and restores the original connection after a denial', async () => {
    const file = join(root, 'Library Sync')
    await writeFile(file, 'encrypted')
    const db = database('reader')
    const keys = new Keyring()
    const first = start(db, keys).controller
    await first.action({ type: 'folder' })
    first.close()
    const profile = keys.current!
    const grant = Promise.withResolvers<boolean>()
    const available = vi
      .fn(async () => true)
      .mockResolvedValueOnce(false)
      .mockReturnValueOnce(grant.promise)
    const decrypt = vi.fn(async () => ({ result: JSON.stringify(profile), shouldReEncrypt: false }))
    const storage = {
      isAsyncEncryptionAvailable: available,
      getSelectedStorageBackend: () => 'gnome_libsecret',
      decryptStringAsync: decrypt,
      encryptStringAsync: async () => Buffer.from('encrypted'),
    } as unknown as SafeStorage
    const probe = vi.fn(async () => false)
    const saved = new ProtectedProfile(file, () => storage, probe)
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'Date'] })
    const { controller, events } = start(db, saved)
    await controller.start()
    expect(controller.status()).toMatchObject({ phase: 'paused', needsKeychain: true })
    expect(controller.status().problem).toBeUndefined()
    await vi.advanceTimersByTimeAsync(3600000)
    expect(available).not.toHaveBeenCalled()
    const denied = await controller.action({ type: 'authorizeKeychain' })
    expect(denied.needsKeychain).toBe(true)
    expect(denied.problem).toMatch(/still locked/)
    expect(await readFile(file, 'utf8')).toBe('encrypted')
    expect(decrypt).not.toHaveBeenCalled()
    const retry = controller.action({ type: 'authorizeKeychain' })
    const duplicate = await controller.action({ type: 'authorizeKeychain' })
    expect(duplicate.message).toMatch(/Waiting for Keychain/)
    grant.resolve(true)
    const ready = await retry
    expect(ready).toMatchObject({ phase: 'ready', provider: 'folder', interval: 'auto' })
    expect(ready.needsKeychain).toBeUndefined()
    expect(ready.problem).toBeUndefined()
    await controller.action({ type: 'authorizeKeychain' })
    expect(available).toHaveBeenCalledTimes(2)
    expect(probe).toHaveBeenCalledOnce()
    expect(decrypt).toHaveBeenCalledOnce()
    expect(controller.recoveryKey() === profile.key).toBe(true)
    expect(JSON.stringify(events).includes(profile.key!)).toBe(false)
    await vi.advanceTimersByTimeAsync(1500)
    expect(events.some((event) => event.phase === 'syncing')).toBe(true)
    await vi.waitFor(() => expect(controller.status().phase).toBe('ready'))
    controller.close()
    probe.mockResolvedValue(true)
    const reopen = start(db, saved).controller
    await reopen.start()
    expect(reopen.status().phase).toBe('ready')
    expect(reopen.recoveryKey() === profile.key).toBe(true)
    expect(probe).toHaveBeenCalledTimes(2)
  })

  it('cancels a pending unlock before storage opens and never prompts again on resume', async () => {
    const file = join(root, 'Library Sync')
    await writeFile(file, 'encrypted')
    const resolve = vi.fn((): SafeStorage => {
      throw Error('Unexpected credential request')
    })
    const saved = new ProtectedProfile(file, resolve, async () => false)
    const { controller } = start(database('reader'), saved)
    await controller.start()
    const pending = controller.action({ type: 'authorizeKeychain' })
    controller.suspend()
    await pending
    controller.resume()
    expect(resolve).not.toHaveBeenCalled()
    expect(controller.status()).toMatchObject({ phase: 'paused', needsKeychain: true })
    expect(controller.status().message).toBeUndefined()
    expect(controller.status().problem).toBeUndefined()
    expect(await readFile(file, 'utf8')).toBe('encrypted')
  })

  it('survives repeated decryption denial and can recover with a fresh encryptor next launch', async () => {
    const file = join(root, 'Library Sync')
    await writeFile(file, 'encrypted')
    const keys = new Keyring()
    const db = database('reader')
    const first = start(db, keys).controller
    await first.action({ type: 'folder' })
    first.close()
    const storage = (decryptStringAsync: () => Promise<unknown>) => () =>
      ({
        isAsyncEncryptionAvailable: async () => true,
        getSelectedStorageBackend: () => 'gnome_libsecret',
        decryptStringAsync,
      }) as unknown as SafeStorage
    const denied = vi.fn(async () => {
      throw new Error('Private provider error')
    })
    const locked = start(
      db,
      new ProtectedProfile(file, storage(denied), async () => false),
    ).controller
    await locked.start()
    for (let attempt = 0; attempt < 2; attempt++) {
      const state = await locked.action({ type: 'authorizeKeychain' })
      expect(state.needsKeychain).toBe(true)
      expect(state.problem).toMatch(/quit and reopen/)
      expect(state.problem).not.toContain('Private')
      expect(await readFile(file, 'utf8')).toBe('encrypted')
    }
    expect(denied).toHaveBeenCalledTimes(2)
    locked.close()
    const granted = storage(async () => ({
      result: JSON.stringify(keys.current),
      shouldReEncrypt: false,
    }))
    const reopened = start(db, new ProtectedProfile(file, granted, async () => false)).controller
    await reopened.start()
    const ready = await reopened.action({ type: 'authorizeKeychain' })
    expect(ready.phase).toBe('ready')
    expect(ready.problem).toBeUndefined()
    expect(reopened.recoveryKey() === keys.current?.key).toBe(true)
    reopened.close()
    const invalid = storage(async () => ({ result: '{', shouldReEncrypt: false }))
    const damaged = start(db, new ProtectedProfile(file, invalid, async () => false)).controller
    await damaged.start()
    const state = await damaged.action({ type: 'authorizeKeychain' })
    expect(state.needsKeychain).toBeUndefined()
    expect(state.problem).toMatch(/saved sync settings/)
    expect(await readFile(file, 'utf8')).toBe('encrypted')
  })

  it.each(['manual', 'paused'])('respects %s sync after Keychain approval', async (mode) => {
    const keys = new Keyring()
    const db = database('reader')
    const first = start(db, keys).controller
    await first.action({ type: 'folder' })
    if (mode === 'manual') await first.action({ type: 'interval', value: 'manual' })
    else await first.action({ type: 'stop' })
    first.close()
    vi.spyOn(keys, 'load').mockRejectedValueOnce(new KeychainAccessNeeded())
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'Date'] })
    const { controller, events } = start(db, keys)
    await controller.start()
    const restored = await controller.action({ type: 'authorizeKeychain' })
    expect(restored.needsKeychain).toBeUndefined()
    expect(restored.phase).toBe(mode === 'paused' ? 'paused' : 'ready')
    expect(restored.interval).toBe(mode === 'manual' ? 'manual' : 'auto')
    controller.wake()
    controller.changed(true)
    await vi.advanceTimersByTimeAsync(3600000)
    expect(events.some((event) => event.phase === 'syncing')).toBe(false)
  })

  it('can disconnect a locked profile without authorizing or leaving a stale unlock action', async () => {
    const file = join(root, 'Library Sync')
    await writeFile(file, 'encrypted')
    const resolve = vi.fn((): SafeStorage => {
      throw Error('Unexpected credential request')
    })
    const saved = new ProtectedProfile(file, resolve, async () => false)
    const { controller } = start(database('reader'), saved)
    await controller.start()
    const off = await controller.action({ type: 'disconnect' })
    expect(off.phase).toBe('off')
    expect(off.needsKeychain).toBeUndefined()
    await controller.action({ type: 'authorizeKeychain' })
    expect(await saved.load()).toBeUndefined()
    expect(resolve).not.toHaveBeenCalled()
  })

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
    const saved = new ProtectedProfile(path, resolve)
    expect(resolve).not.toHaveBeenCalled()
    expect(await saved.save(profile)).toBe(true)
    expect(await saved.load()).toEqual(profile)
    expect(storage.encryptStringAsync).toHaveBeenCalledTimes(2)
    await expect(unprotected.load()).rejects.toThrow('keychain')
    await expect(unprotected.save(profile)).rejects.toThrow('keychain')
    expect(await saved.load()).toEqual(profile)
    await saved.clear()
    expect(await saved.load()).toBeUndefined()
  })

  it('pauses after access denial, and replaces a password only after verifying the same library', async () => {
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
      phase: 'paused',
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
