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
  needsBackup?: boolean
  creating?: 'new' | 'reserved'
  needsPassword?: boolean
}

export interface Profiles {
  load(): Promise<Profile | undefined>
  save(profile: Profile): Promise<boolean>
  clear(): Promise<void>
}

interface Protection {
  seal(value: string): Promise<Buffer | undefined>
  open(bytes: Buffer): Promise<{ result: string; shouldReEncrypt?: boolean }>
}

const unavailable = 'Secure storage is unavailable. Your saved sync settings haven’t changed.'

// Windows and Linux only. Resolve Electron's encryptor on first use and
// never write credentials with the Linux plaintext fallback.
export function systemProtection(getStorage: () => SafeStorage): Protection {
  async function available() {
    const storage = getStorage()
    if (!(await storage.isAsyncEncryptionAvailable())) return
    if (
      process.platform === 'linux' &&
      ['basic_text', 'unknown'].includes(storage.getSelectedStorageBackend())
    )
      return
    return storage
  }
  return {
    seal: async (value) => (await available())?.encryptStringAsync(value),
    async open(bytes) {
      const storage = await available()
      if (!storage) throw new Error(unavailable)
      return storage.decryptStringAsync(bytes)
    },
  }
}

export class ProtectedProfile implements Profiles {
  constructor(
    private file: string,
    private protection?: Protection,
  ) {}

  async load() {
    const info = lstatSync(this.file, { throwIfNoEntry: false })
    if (!info) return
    if (!info.isFile() || !info.size || info.size > 1024 * 1024)
      throw new Error('Invalid sync settings.')
    if (!this.protection) throw new Error(unavailable)
    const { result, shouldReEncrypt } = await this.protection.open(await readFile(this.file))
    // Preserve a previously explicit pause as a manual schedule. Subsequent
    // saves use only the schedule, so choosing Automatic always takes effect.
    const { paused, ...profile }: Profile & { paused?: boolean } = JSON.parse(result)
    if (paused) profile.interval = 'manual'
    if (shouldReEncrypt) await this.save(profile)
    return profile
  }

  async save(profile: Profile) {
    const bytes = await this.protection?.seal(JSON.stringify(profile))
    if (!bytes) {
      if (lstatSync(this.file, { throwIfNoEntry: false })) throw new Error(unavailable)
      return false
    }
    const scratch = this.file + '.tmp'
    // Never follow a stale link or inherit permissions from an old file.
    await rm(scratch, { force: true })
    await writeFile(scratch, bytes, { mode: 0o600, flag: 'wx', flush: true })
    await rename(scratch, this.file)
    return true
  }

  async clear() {
    await rm(this.file, { force: true })
    await rm(this.file + '.tmp', { force: true })
  }
}
