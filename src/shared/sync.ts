export const syncIntervals = ['auto', 5, 15, 60, 'manual'] as const
export type SyncInterval = (typeof syncIntervals)[number]
export type SyncLogin = {
  provider: 'koofr' | 'webdav'
  address?: string
  username: string
  password: string
}
export type SyncAction =
  | { type: 'connect'; login: SyncLogin }
  | { type: 'folder'; suggested?: boolean }
  | { type: 'unlock'; key: string }
  | { type: 'reauthenticate'; password: string }
  | { type: 'request' }
  | { type: 'approve'; code: string }
  | { type: 'interval'; value: SyncInterval }
  | { type: 'now' | 'stop' | 'disconnect' | 'cancelSetup' | 'backedUp' | 'authorizeKeychain' }
export interface SyncStatus {
  phase: 'off' | 'connecting' | 'locked' | 'waiting' | 'ready' | 'syncing' | 'paused'
  provider?: 'koofr' | 'webdav' | 'folder'
  destination?: string
  suggested?: boolean
  interval: SyncInterval
  lastSync?: number
  message?: string
  problem?: string
  sessionOnly?: boolean
  code?: string
  expires?: number
  needsBackup?: boolean
  awaitingBackup?: boolean
  needsPassword?: boolean
  needsKeychain?: boolean
  pending?: boolean
  conflicts?: number
  size?: number
}
