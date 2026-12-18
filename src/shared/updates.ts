export type UpdateKind = 'mac' | 'setup' | 'deb' | 'zip' | 'tar'
export type UpdateAction = 'check' | 'prepare' | 'cancel' | 'install' | 'reveal'
export type UpdateState = {
  current: string
  kind: UpdateKind
  phase:
    'idle' | 'checking' | 'current' | 'available' | 'preparing' | 'ready' | 'installing' | 'error'
  latest?: string
  size?: number
  progress?: number
  detail?: string
}
