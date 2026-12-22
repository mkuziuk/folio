import type { SafeStorage } from 'electron'
import { existsSync } from 'node:fs'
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
  load(): Promise<Profile | undefined>
  save(profile: Profile): Promise<boolean>
  clear(): Promise<void>
}

// Never use Electron's Linux plaintext fallback or ask for system keychain
// access on an opt-out launch. An unavailable keyring permits session use.
export class ProtectedProfile implements Profiles {
  constructor(
    private file: string,
    private storage?: SafeStorage,
  ) {}

  private async available() {
    if (!this.storage || !(await this.storage.isAsyncEncryptionAvailable())) return false
    return (
      process.platform !== 'linux' ||
      !['basic_text', 'unknown'].includes(this.storage.getSelectedStorageBackend())
    )
  }

  async load() {
    if (!existsSync(this.file)) return
    if (!(await this.available())) throw new Error('Unlock your system keychain to resume sync.')
    const { result, shouldReEncrypt } = await this.storage!.decryptStringAsync(
      await readFile(this.file),
    )
    const profile: Profile = JSON.parse(result)
    if (shouldReEncrypt) await this.save(profile)
    return profile
  }

  async save(profile: Profile) {
    if (!(await this.available())) {
      if (existsSync(this.file))
        throw new Error('Unlock your system keychain to save sync settings.')
      return false
    }
    const bytes = await this.storage!.encryptStringAsync(JSON.stringify(profile))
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
