import type { SafeStorage } from 'electron'
import { lstatSync } from 'node:fs'
import { readFile, rename, rm, writeFile } from 'node:fs/promises'
import type { SyncInterval } from '../../shared/sync'
import type { Destination } from './remote'
import type { Header, Pairing } from './vault'

export interface Profile {
  target: Destination
  header: Header
  key?: string
  pairing?: Pairing
  interval: SyncInterval
  lastSync?: number
  paused?: boolean
  needsBackup?: boolean
  creating?: 'new' | 'reserved'
  needsPassword?: boolean
}

export interface Profiles {
  load(allowPrompt?: boolean, signal?: AbortSignal): Promise<Profile | undefined>
  save(profile: Profile): Promise<boolean>
  clear(): Promise<void>
}

export class KeychainAccessNeeded extends Error {}

// Never use Electron's Linux plaintext fallback or ask for system keychain
// access on an opt-out launch. An unavailable keyring permits session use.
export class ProtectedProfile implements Profiles {
  constructor(
    private file: string,
    private getStorage?: () => SafeStorage,
    private canReadQuietly?: () => Promise<boolean>,
  ) {}

  private async secureStorage() {
    const storage = this.getStorage?.()
    if (!storage || !(await storage.isAsyncEncryptionAvailable())) return
    if (
      process.platform === 'linux' &&
      ['basic_text', 'unknown'].includes(storage.getSelectedStorageBackend())
    )
      return
    return storage
  }

  async load(allowPrompt = false, signal?: AbortSignal) {
    // Nothing in an ordinary reading session needs to initialize the OS
    // credential store. Inspect the local profile before resolving Electron's
    // native module, including when a failed copy left a directory or link.
    const info = lstatSync(this.file, { throwIfNoEntry: false })
    if (!info) return
    if (!info.isFile() || !info.size) throw new Error('Invalid sync settings.')
    const bytes = await readFile(this.file)
    signal?.throwIfAborted()
    if (!allowPrompt && this.canReadQuietly) {
      // Initializing Electron's encryptor can itself show an authorization
      // dialog. If the check fails, leave the protected file untouched.
      const allowed = await Promise.resolve()
        .then(this.canReadQuietly)
        .catch(() => false)
      if (allowed !== true) throw new KeychainAccessNeeded()
    }
    signal?.throwIfAborted()
    // Keep an unreadable profile distinct from an authorization failure.
    // Parsing and any re-encryption happen only after a successful decrypt.
    let decrypted
    try {
      const storage = await this.secureStorage()
      if (!storage) throw new Error('Unlock your system keychain to resume sync.')
      decrypted = await storage.decryptStringAsync(bytes)
    } catch (error) {
      if (allowPrompt) throw new KeychainAccessNeeded()
      throw error
    }
    const { result, shouldReEncrypt } = decrypted
    const profile: Profile = JSON.parse(result)
    if (shouldReEncrypt && !signal?.aborted) await this.save(profile)
    return profile
  }

  async save(profile: Profile) {
    const storage = await this.secureStorage()
    if (!storage) {
      if (lstatSync(this.file, { throwIfNoEntry: false }))
        throw new Error('Unlock your system keychain to save sync settings.')
      return false
    }
    const bytes = await storage.encryptStringAsync(JSON.stringify(profile))
    const scratch = this.file + '.tmp'
    await writeFile(scratch, bytes, { mode: 0o600, flush: true })
    await rename(scratch, this.file)
    return true
  }

  async clear() {
    await rm(this.file, { force: true })
    await rm(this.file + '.tmp', { force: true })
  }
}
