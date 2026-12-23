import { watch, type FSWatcher } from 'node:fs'
import { join } from 'node:path'
import { syncIntervals, type SyncAction, type SyncLogin, type SyncStatus } from '../../shared/sync'
import {
  Engine,
  ReservationConflict,
  createLibrary,
  inspect,
  reserveLibrary,
  testConnection,
  verify,
} from './engine'
import { KeychainAccessNeeded, type Profile, type Profiles } from './profile'
import {
  AccessDenied,
  connect,
  endpoint,
  interruptible,
  type Destination,
  type Remote,
} from './remote'
import type { CanApply, SyncStore } from './store'
import { Vault, acceptApproval, approveRequest, makeRequest } from './vault'

interface Options {
  store: SyncStore
  profiles: Profiles
  choose: (suggested: boolean) => Promise<string | undefined>
  suggested: () => boolean
  canApply: CanApply
  changed: (status: SyncStatus) => void
  applied: () => void
  connect?: (target: Destination, signal: AbortSignal) => Remote
}

function login(raw: SyncLogin): SyncLogin {
  if (
    !['koofr', 'webdav'].includes(raw.provider) ||
    typeof raw.username !== 'string' ||
    typeof raw.password !== 'string' ||
    raw.username.length > 512 ||
    raw.password.length > 4096 ||
    !raw.username.trim() ||
    !raw.password ||
    raw.username.includes(':')
  )
    throw new Error('Enter your account and app password.')
  return {
    provider: raw.provider,
    address: endpoint(raw),
    username: raw.username.trim(),
    password: raw.password,
  }
}

function problem(error: unknown) {
  if (error instanceof Error) {
    if (error.name === 'TimeoutError' || error.message === 'fetch failed')
      return 'Couldn’t reach the sync server. Check your connection and try again.'
    if ((error as NodeJS.ErrnoException).code === 'ENOSPC')
      return 'There isn’t enough space on this computer.'
    if ('code' in error || error instanceof TypeError || error instanceof SyntaxError)
      return 'Couldn’t read or save the sync files. Check your folder and try again.'
    return error.message
  }
  return 'Sync could not finish. Your local library is safe.'
}

export class LibrarySync {
  private profile?: Profile
  private engine?: Engine
  private task?: { controller: AbortController; done: Promise<void>; stopping: boolean }
  private closed = false
  private closing = false
  private suspended = false
  private session = 0
  private urgent = false
  private timer?: NodeJS.Timeout
  private changes?: NodeJS.Timeout
  private watcher?: FSWatcher
  private firstChange?: number
  private dirty = false
  private lastCheck = 0
  private lastReport = 0
  private sessionOnly = false
  private readError?: 'keychain' | 'profile'
  private state: SyncStatus = { phase: 'off', interval: 'auto' }

  constructor(private options: Options) {}

  status() {
    return this.state
  }

  async start() {
    await this.restore(false)
    this.schedule(true)
  }

  private async restore(allowPrompt: boolean, signal?: AbortSignal) {
    try {
      const profile = await this.options.profiles.load(allowPrompt, signal)
      if (this.closed) return
      this.readError = undefined
      if (!profile) {
        if (allowPrompt) this.publish()
        return
      }
      if (profile.key)
        this.engine = new Engine(this.options.store, new Vault(profile.key, profile.header))
      this.profile = profile
      this.publish()
    } catch (error) {
      this.profile = undefined
      this.engine = undefined
      if (error instanceof KeychainAccessNeeded || signal?.aborted) {
        this.readError = 'keychain'
        this.publish({
          problem:
            allowPrompt && !signal?.aborted
              ? 'Sync is still locked. If the prompt doesn’t return, quit and reopen Rillo.'
              : undefined,
        })
        return
      }
      this.readError = 'profile'
      this.publish({
        problem:
          allowPrompt || error instanceof SyntaxError
            ? 'Couldn’t read the saved sync settings. Make sure you have your recovery key before disconnecting.'
            : 'Couldn’t unlock sync. Unlock your system keychain and restart Rillo, or disconnect to set up again.',
      })
    }
  }

  setup() {
    return {
      ...this.state,
      size: this.options.store.estimate(),
      suggested: this.options.suggested(),
    }
  }

  recoveryKey() {
    if (!this.profile?.key) throw new Error('Unlock this library first.')
    return this.profile.key
  }

  private get awaitingBackup() {
    return !!(this.profile?.creating && this.profile.needsBackup && this.sessionOnly)
  }

  private publish(change: Partial<SyncStatus> = {}) {
    if (this.closed) return
    const p = this.profile
    const target = p?.target
    this.state = {
      phase: this.readError
        ? 'paused'
        : !p
          ? 'off'
          : p.pairing
            ? 'waiting'
            : !p.key
              ? 'locked'
              : p.paused || p.needsPassword
                ? 'paused'
                : 'ready',
      interval: p?.interval ?? 'auto',
      provider: target?.provider,
      destination:
        target?.provider === 'folder'
          ? join(target.directory, 'Rillo')
          : target?.provider === 'koofr'
            ? target.username
            : target
              ? new URL(endpoint(target)).host
              : undefined,
      lastSync: p?.lastSync,
      sessionOnly: this.sessionOnly,
      needsBackup: p?.needsBackup,
      awaitingBackup: this.awaitingBackup,
      needsPassword: p?.needsPassword,
      needsKeychain: this.readError === 'keychain' || undefined,
      code: p?.pairing?.code,
      expires: p?.pairing?.expires,
      pending: this.state.pending,
      conflicts: this.state.conflicts,
      ...change,
    }
    this.options.changed(this.state)
  }

  private async save() {
    if (this.profile && !this.closed)
      this.sessionOnly = !(await this.options.profiles.save(this.profile))
  }

  private clearTimers() {
    clearTimeout(this.timer)
    clearTimeout(this.changes)
    this.watcher?.close()
    this.watcher = undefined
  }

  // Closing the reader leaves the app and unlocked profile in memory.
  // Invalidate queued work even if the reader reopens before an abort settles.
  suspend() {
    if (this.closed || this.closing || this.suspended) return
    this.suspended = true
    this.session++
    this.clearTimers()
    this.firstChange = undefined
    this.urgent = false
    if (this.task && !this.task.stopping) this.task.controller.abort()
  }

  resume() {
    if (this.closed || !this.suspended) return
    this.suspended = false
    if (!this.task) this.schedule(true)
  }

  private schedule(launch = false) {
    clearTimeout(this.timer)
    const p = this.profile
    if (
      this.closed ||
      this.suspended ||
      !p ||
      p.paused ||
      p.needsPassword ||
      this.awaitingBackup ||
      (!p.key && !p.pairing) ||
      (p.interval === 'manual' && !p.pairing)
    )
      return
    const interval = p.interval === 'auto' ? 5 : Number(p.interval)
    const elapsed = launch && p.lastSync ? Math.max(0, Date.now() - p.lastSync) : 0
    let delay = Math.max(1500, interval * 60000 - elapsed)
    if (p.pairing) {
      // Check promptly while the reader is at the other computer. Avoid
      // polling every ten seconds all day for an offline approval.
      const remaining = p.pairing.expires - Date.now()
      const age = 86400000 - remaining
      const poll = age < 300000 ? 10000 : age < 3600000 ? 60000 : 300000
      delay = Math.max(1500, Math.min(poll, remaining))
    }
    if (launch && (p.interval === 'auto' || !p.lastSync)) delay = 1500
    this.timer = setTimeout(() => this.check(), delay)
    this.timer.unref()
    if (!this.watcher && p.target.provider === 'folder' && p.interval === 'auto') {
      try {
        const watcher = watch(
          join(p.target.directory, 'Rillo', 'changes'),
          { persistent: false },
          () => {
            if (watcher === this.watcher && !this.task) this.changed()
          },
        )
        this.watcher = watcher
        watcher.on('error', () => {
          watcher.close()
          if (watcher === this.watcher) this.watcher = undefined
        })
      } catch {
        /* Removable drives may be offline. The interval still runs. */
      }
    }
  }

  // Automatic mode coalesces page turns and draft saves, with a one-minute
  // ceiling for continuous reading. Explicit intervals never run early.
  changed(immediate = false) {
    const p = this.profile
    if (
      this.closed ||
      this.suspended ||
      !p?.key ||
      p.paused ||
      p.needsPassword ||
      this.awaitingBackup ||
      p.interval !== 'auto'
    )
      return
    this.dirty = true
    this.firstChange ??= Date.now()
    this.urgent ||= immediate
    const delay = this.urgent
      ? 250
      : Math.min(10000, Math.max(0, 60000 - (Date.now() - this.firstChange)))
    clearTimeout(this.changes)
    if (!this.task) {
      this.changes = setTimeout(() => this.check(), delay)
      this.changes.unref()
    }
  }

  wake() {
    if (
      this.profile?.interval === 'auto' &&
      !this.profile.paused &&
      Date.now() - this.lastCheck > 60000
    )
      this.changed(true)
  }

  private check() {
    if (this.closed || this.task || !this.profile || this.profile.paused) return
    void this.action({ type: 'now' })
  }

  async action(action: SyncAction) {
    if (this.closed || this.suspended) return this.state
    const session = this.session
    if (action.type === 'authorizeKeychain' && (!this.state.needsKeychain || this.task))
      return this.state
    // Validate the panel that requested cancellation now. A pairing check
    // may already be saving its reply, but a stale setup button must never
    // disconnect a library that is already in use.
    if (
      action.type === 'cancelSetup' &&
      !['off', 'connecting', 'locked', 'waiting'].includes(this.state.phase)
    )
      return this.state
    // Local decisions take priority and survive a window close during the abort.
    const stopping =
      action.type === 'stop' || action.type === 'disconnect' || action.type === 'cancelSetup'
    while (this.task && !stopping) {
      const current = this.task
      if (!current.stopping && action.type === 'unlock') current.controller.abort()
      await current.done
      if (this.closed || session !== this.session || action.type === 'now') return this.state
    }
    this.clearTimers()
    const previous = this.task
    if (previous && !previous.stopping) previous.controller.abort()
    const controller = new AbortController()
    const run = async () => {
      if (previous) await previous.done
      if (!this.closed) await this.perform(action, controller.signal)
    }
    const done = run()
      .catch(async (e) => {
        if (e instanceof AccessDenied && this.profile?.key && !controller.signal.aborted) {
          this.profile.needsPassword = true
          await this.save().catch(() => {})
        }
        if (!controller.signal.aborted) this.publish({ problem: problem(e) })
        else this.publish()
      })
      .finally(() => {
        if (this.task?.controller !== controller) return
        this.task = undefined
        if (this.closed || this.suspended) return
        if (session !== this.session) return this.schedule(true)
        this.schedule(action.type === 'authorizeKeychain')
        if (this.dirty && !this.state.problem) this.changed()
      })
    this.task = { controller, done, stopping }
    await done
    return this.state
  }

  private async perform(action: SyncAction, signal: AbortSignal) {
    const remoteFor = (target: Destination) =>
      interruptible((this.options.connect ?? connect)(target, signal))
    if (action.type === 'authorizeKeychain') {
      this.publish({ message: 'Waiting for Keychain access…' })
      await this.restore(true, signal)
      return
    }
    if (action.type === 'disconnect' || action.type === 'cancelSetup') {
      await this.options.profiles.clear()
      const library = this.profile?.key && this.profile.header.id
      this.profile = undefined
      this.readError = undefined
      this.sessionOnly = this.dirty = this.urgent = false
      this.engine = undefined
      this.firstChange = undefined
      this.publish({ pending: false, conflicts: 0 })
      // A file held open by another process must not keep this device connected.
      if (library) this.options.store.clearDownloads(library)
      return
    }
    if (action.type === 'connect' || action.type === 'folder') {
      if (this.profile || this.readError) throw new Error('Disconnect the existing library first.')
      let target: Destination
      if (action.type === 'folder') {
        const directory = await this.options.choose(action.suggested === true)
        if (!directory) return
        target = { provider: 'folder', directory }
      } else target = login(action.login)
      this.publish({ phase: 'connecting', message: 'Checking the sync folder…' })
      const remote = remoteFor(target)
      const h = await inspect(remote)
      signal.throwIfAborted()
      if (h) {
        this.profile = { target, header: h, interval: 'auto' }
        this.publish()
        return
      }
      const vault = new Vault()
      this.profile = {
        target,
        header: vault.header,
        key: vault.key,
        interval: 'auto',
        needsBackup: true,
        creating: 'new',
      }
      this.engine = new Engine(this.options.store, vault)
      try {
        await this.save()
      } catch (e) {
        this.profile = undefined
        this.engine = undefined
        throw e
      }
      if (this.awaitingBackup) {
        this.publish()
        return
      }
      await this.run(remote, true)
      return
    }
    const p = this.profile
    if (!p) return
    if (action.type === 'stop') {
      p.paused = true
      await this.save()
      this.publish()
      return
    }
    if (action.type === 'interval') {
      if (!syncIntervals.includes(action.value)) throw new Error('Choose a sync interval.')
      p.interval = action.value
      await this.save()
      this.publish()
      return
    }
    if (action.type === 'backedUp') {
      const firstReservation = this.awaitingBackup
      p.needsBackup = false
      await this.save()
      if (p.creating) return this.run(remoteFor(p.target), firstReservation)
      this.publish()
      return
    }
    if (action.type === 'reauthenticate' && p.target.provider !== 'folder' && p.key) {
      const target = login({ ...p.target, password: action.password })
      const remote = remoteFor(target)
      this.publish({ phase: 'syncing', message: 'Checking your app password…' })
      if (!p.creating) await testConnection(remote, new Vault(p.key, p.header))
      p.target = target
      delete p.needsPassword
      p.paused = false
      await this.save()
      return this.run(remote)
    }
    const remote = remoteFor(p.target)
    if (!p.key) {
      if (action.type === 'request') {
        this.publish({ message: 'Requesting approval…' })
        const { request, pairing } = await makeRequest(p.header.id)
        signal.throwIfAborted()
        if (!(await remote.put('request-' + pairing.code, request)))
          throw new Error('Request a new approval code.')
        signal.throwIfAborted()
        p.pairing = pairing
        await this.save()
        this.publish()
        return
      }
      let vault: Vault
      if (action.type === 'unlock') vault = new Vault(action.key.replace(/\s+/g, ''), p.header)
      else if (p.pairing && action.type === 'now') {
        const pending = p.pairing
        if (pending.expires <= Date.now()) {
          delete p.pairing
          await this.save()
          throw new Error('The approval code expired. Request a new one.')
        }
        const data = await remote.read('approval-' + pending.code, 1024)
        signal.throwIfAborted()
        if (!data) {
          this.publish()
          return
        }
        vault = acceptApproval(p.header, pending, data)
      } else return
      this.publish({ message: 'Unlocking your library…' })
      await testConnection(remote, vault)
      signal.throwIfAborted()
      const code = p.pairing?.code
      p.key = vault.key
      delete p.pairing
      this.engine = new Engine(this.options.store, vault)
      await this.save()
      signal.throwIfAborted()
      if (code)
        for (const prefix of ['request-', 'approval-'])
          await remote.remove(prefix + code).catch(() => {})
      await this.run(remote)
      return
    }
    if (action.type === 'approve') {
      const code = action.code.replace(/[\s-]/g, '').toUpperCase()
      if (!/^[0-9A-F]{16}$/.test(code))
        throw new Error('Enter the code shown on the other computer.')
      this.publish({ phase: 'syncing', message: 'Approving computer…' })
      const vault = new Vault(p.key, p.header)
      await verify(remote, vault)
      const request = await remote.read('request-' + code, 4096)
      if (!request)
        throw new Error('Request not found. Check the code or wait for the folder to sync.')
      await remote.put('approval-' + code, approveRequest(vault, code, request))
      this.publish({ message: 'Computer approved.' })
      return
    }
    if (action.type === 'now') {
      p.paused = false
      await this.run(remote)
    }
  }

  private async run(remote: Remote, firstReservation = false) {
    if (this.awaitingBackup) {
      this.publish()
      return
    }
    this.dirty = false
    this.urgent = false
    this.firstChange = undefined
    this.lastCheck = Date.now()
    this.publish({ phase: 'syncing', message: 'Checking for changes…' })
    const profile = this.profile!
    if (profile.creating) {
      const vault = new Vault(profile.key, profile.header)
      if (profile.creating === 'new') {
        try {
          const reserved = await reserveLibrary(remote, firstReservation ? undefined : vault)
          profile.creating = reserved ? 'reserved' : undefined
        } catch (e) {
          remote.signal.throwIfAborted()
          // A lost MKCOL response leaves ownership uncertain. Only a clear
          // conflict on the very first attempt can discard this new profile.
          if (!firstReservation || !(e instanceof ReservationConflict)) throw e
          await this.options.profiles.clear()
          this.profile = undefined
          this.engine = undefined
          throw e
        }
      }
      if (profile.creating === 'reserved') {
        await this.save()
        remote.signal.throwIfAborted()
        await createLibrary(remote, vault, true)
      }
      delete profile.creating
      await this.save()
    }
    const result = await this.engine!.run(
      remote,
      (books) => !this.closing && this.options.canApply(books),
      (message) => {
        if (Date.now() - this.lastReport > 250) {
          this.publish({ phase: 'syncing', message })
          this.lastReport = Date.now()
        }
      },
    )
    if (result.applied) this.options.applied()
    if (!result.pending) this.profile!.lastSync = Date.now()
    await this.save()
    this.publish({ pending: result.pending, conflicts: result.conflicts })
  }

  // The reader flushes its last position during window teardown. Give a
  // small outgoing change a chance to finish without making quit depend on
  // network availability. Unfinished work is picked up on the next launch.
  finish(timeout = 1800) {
    const p = this.profile
    if (this.closed) return
    const stopping = this.task?.stopping
    if (
      !stopping &&
      (this.suspended ||
        !p?.key ||
        p.interval !== 'auto' ||
        p.paused ||
        p.creating ||
        p.needsPassword ||
        this.state.problem ||
        (!this.dirty && !this.task))
    )
      return
    this.closing = true
    this.clearTimers()
    let timer: NodeJS.Timeout
    const flush = async () => {
      await this.task?.done
      if (
        !stopping &&
        !this.closed &&
        this.dirty &&
        !this.state.problem &&
        this.profile?.key &&
        !this.profile.paused
      )
        await this.action({ type: 'now' })
    }
    const limit = new Promise<void>((resolve) => {
      timer = setTimeout(resolve, timeout)
    })
    return Promise.race([flush(), limit]).finally(() => {
      clearTimeout(timer)
      this.close()
    })
  }

  close() {
    this.closed = true
    this.clearTimers()
    this.task?.controller.abort()
  }
}
