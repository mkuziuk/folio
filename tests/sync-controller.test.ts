import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { mkdtemp, mkdir, writeFile, readdir, rm } from 'node:fs/promises'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import type { SafeStorage } from 'electron'
import { Storage } from '../src/main/storage'
import { LibrarySync } from '../src/main/sync/controller'
import { ProtectedProfile, type Profile, type Profiles } from '../src/main/sync/profile'
import {
  AccessDenied,
  FolderRemote,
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
    const resolve = vi.fn((): SafeStorage => {
      throw Error('Unexpected credential request')
    })
    for (const name of ['fresh', 'reopened', 'updated']) {
      const { controller } = start(database(name), new ProtectedProfile(file, resolve))
      await controller.start()
      controller.wake()
      expect(controller.status().phase).toBe('off')
      expect(controller.setup().phase).toBe('off')
      controller.close()
    }
    await writeFile(file, '')
    await expect(new ProtectedProfile(file, resolve).load()).rejects.toThrow(
      'Invalid sync settings',
    )
    await rm(file)
    await mkdir(file)
    await expect(new ProtectedProfile(file, resolve).load()).rejects.toThrow(
      'Invalid sync settings',
    )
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
