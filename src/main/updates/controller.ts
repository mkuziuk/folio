import { rmdirSync, rmSync } from 'node:fs'
import { dirname } from 'node:path'
import { installLinux, RetryLinuxInstall } from './linux'
import type { UpdateAction, UpdateState } from '../../shared/updates'
import { buildMac, discardMacStage, handoffMac } from './mac'
import { checkRelease, download, verifyFile } from './network'
import { UpdateError, type Release } from './release'

type Options = {
  current: string
  kind: UpdateState['kind']
  arch: string
  macTarget?: string
  linuxTarget?: string
  downloads: () => string
  status: (state: UpdateState) => void
  open: (file: string) => Promise<string>
  reveal: (file: string) => void
  busy: () => boolean
  quit: () => void | Promise<void>
}

// One operation per app, even if the user closes Settings or the Mac window.
export class Updates {
  state: UpdateState
  private release?: Release
  private staged?: string
  private pending?: AbortController
  constructor(private options: Options) {
    this.state = { current: options.current, kind: options.kind, phase: 'idle' }
  }
  get installingLinux() {
    return (
      (this.state.kind === 'deb' || this.state.kind === 'tar') &&
      this.state.phase === 'installing' &&
      !!this.staged
    )
  }
  private clearDownload() {
    if (!this.staged || (this.state.kind !== 'deb' && this.state.kind !== 'tar')) return
    try {
      rmSync(this.staged, { force: true })
      rmdirSync(dirname(this.staged))
    } catch {
      // Only remove the file we downloaded and its now-empty private directory.
    }
    this.staged = undefined
  }
  private set(phase: UpdateState['phase'], detail?: string, progress?: number) {
    const { current, kind } = this.options
    this.state = {
      current,
      kind,
      phase,
      latest: this.release?.version,
      size: this.release?.size,
      detail,
      progress,
    }
    this.options.status(this.state)
  }
  async run(action: UpdateAction) {
    if (action === 'cancel') {
      this.pending?.abort()
      return this.state
    }
    const { phase, kind, current } = this.state
    if (this.pending || phase === 'installing') return this.state
    if (action === 'reveal' && phase === 'ready' && this.staged && kind === 'setup') {
      this.options.reveal(this.staged)
      return this.state
    }
    const controller = new AbortController()
    const { signal } = controller
    this.pending = controller
    try {
      if (action === 'check' && phase !== 'ready') {
        this.release = undefined
        this.set('checking')
        const found = await checkRelease(current, kind, this.options.arch, signal)
        signal.throwIfAborted()
        this.release = found ?? undefined
        this.set(found ? 'available' : 'current')
      } else if (action === 'prepare' && phase === 'available' && this.release) {
        this.set('preparing', kind === 'mac' ? 'Preparing a local build…' : 'Starting download…')
        const report = (message: string, percent?: number) =>
          this.set('preparing', message, percent)
        if ((kind === 'tar' || kind === 'deb') && !this.options.linuxTarget)
          throw new UpdateError('Open the installed Rillo app to update it.')
        if (kind === 'mac') {
          if (!this.options.macTarget)
            throw new UpdateError('Open the installed Rillo in Applications to update it.')
          this.staged = await buildMac(this.release, signal, report)
        } else {
          this.staged = await download(this.release, this.options.downloads(), signal, report)
        }
        this.set('ready')
      } else if (action === 'install' && phase === 'ready' && this.release && this.staged) {
        if (this.options.busy()) {
          this.set('ready', 'Finish the book import, Codex reply or CLI update first.')
          return this.state
        }
        this.set('installing')
        if (kind === 'mac' && this.options.macTarget) {
          await handoffMac(this.staged, this.options.macTarget, this.release.version)
          this.staged = undefined
          await this.options.quit()
        } else if (kind !== 'mac') {
          await verifyFile(this.staged, this.release)
          if (kind === 'deb' || kind === 'tar') {
            await installLinux(this.staged, this.options.linuxTarget!, this.release)
            this.clearDownload()
            await this.options.quit()
          } else if (kind === 'zip') {
            this.options.reveal(this.staged)
            this.set('ready')
          } else if (await this.options.open(this.staged)) {
            this.options.reveal(this.staged)
            this.set('ready', 'Windows didn’t open Setup. Your current version is still installed.')
          } else await this.options.quit()
        }
      }
    } catch (error) {
      if (error instanceof RetryLinuxInstall) {
        this.set('ready', error.message)
        return this.state
      }
      this.clearDownload()
      if (this.staged && kind === 'mac') await discardMacStage(this.staged).catch(() => {})
      this.staged = undefined
      if (signal.aborted) this.set(this.release ? 'available' : 'idle')
      else
        this.set(
          'error',
          error instanceof UpdateError
            ? error.message
            : action === 'check'
              ? 'Couldn’t reach GitHub. Check your connection and try again.'
              : 'The update could not be completed. Check your connection and disk space, then retry.',
        )
    } finally {
      this.pending = undefined
    }
    return this.state
  }
  close() {
    this.pending?.abort()
    this.clearDownload()
    if (this.staged && this.options.kind === 'mac') {
      try {
        rmSync(this.staged, { recursive: true, force: true })
      } catch {
        /* OS temporary directory */
      }
    }
  }
}
