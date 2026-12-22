import { execFile } from 'node:child_process'
import { realpathSync } from 'node:fs'
import { homedir } from 'node:os'
import type { CodexUpdateAction, CodexUpdateState } from '../../shared/updates'
import { codexCommand } from '../platform'
import { readMetadata } from './network'
import { isNewer, UpdateError, versionPattern } from './release'

type Command = ReturnType<typeof codexCommand>
type Options = {
  status: () => void
  busy: () => boolean
  reset: () => void
}

// Always invoke the same program as chat, including the Node entry point on Windows.
// Never turn registry metadata, a renderer argument or a book path into a command.
function invoke(command: Command, action: '--version' | '--help' | 'update', signal: AbortSignal) {
  return new Promise<string>((resolve, reject) => {
    const child = execFile(
      command.file,
      [...command.args, action],
      {
        cwd: homedir(),
        env: command.env,
        windowsHide: true,
        signal,
        timeout: action === 'update' ? 5 * 60_000 : 10_000,
        maxBuffer: 1024 * 1024,
      },
      (error, stdout) => (error ? reject(error) : resolve(stdout)),
    )
    child.stdin?.end()
  })
}

async function installed(command: Command, signal: AbortSignal) {
  const output = (await invoke(command, '--version', signal)).trim()
  const version = /^codex-cli (\S+)$/.exec(output)?.[1]
  if (!version || !versionPattern.test(version))
    throw new UpdateError(
      'Rillo can only check stable Codex CLI versions. Use your installation manager.',
    )
  return version
}

async function latestVersion(signal: AbortSignal) {
  const response = await fetch('https://registry.npmjs.org/@openai%2Fcodex/latest', {
    signal: AbortSignal.any([signal, AbortSignal.timeout(12_000)]),
    redirect: 'error',
    credentials: 'omit',
  })
  if (response.status !== 200 || !response.body) {
    await response.body?.cancel()
    throw new Error('Registry unavailable')
  }
  const data = (await readMetadata(response)) as { name?: unknown; version?: unknown } | null
  if (
    data?.name !== '@openai/codex' ||
    typeof data.version !== 'string' ||
    !versionPattern.test(data.version)
  )
    throw new UpdateError('The registry returned an unexpected Codex CLI release. Try again later.')
  return data.version
}

async function manualReason(command: Command, signal: AbortSignal) {
  const file = realpathSync(command.args[0] ?? command.file)
  if (/[/\\]Codex\.app[/\\]Contents[/\\]/i.test(file))
    return 'This copy comes with the Codex app. Update it there.'
  // Older CLIs may treat an unknown subcommand as a chat prompt.
  const help = await invoke(command, '--help', signal).catch(() => '')
  signal.throwIfAborted()
  if (!/^[ \t]+update(?:[ \t]+|$)/m.test(help))
    return 'This CLI has no built-in updater. Use the same installer you used for Codex.'
}

export class CodexUpdates {
  state: CodexUpdateState = { phase: 'idle' }
  private pending?: AbortController
  constructor(private options: Options) {}

  get installing() {
    return this.state.phase === 'installing'
  }

  private set(state: CodexUpdateState) {
    this.state = state
    this.options.status()
  }

  async run(action: CodexUpdateAction) {
    if (action === 'cancel' && this.state.phase === 'checking') this.pending?.abort()
    if (this.pending || (action !== 'check' && action !== 'install')) return this.state
    const previous = this.state
    if (action === 'install') {
      if (previous.phase !== 'available' || previous.manual || !previous.latest) return this.state
      if (this.options.busy()) {
        this.set({ ...previous, detail: 'Finish the current reply or Rillo installation first.' })
        return this.state
      }
    }
    const controller = new AbortController()
    const { signal } = controller
    this.pending = controller
    // A CLI process or registry request may finish after the user cancels.
    // Restore the controls immediately and let a new check own the next result.
    if (action === 'check')
      signal.addEventListener(
        'abort',
        () => {
          this.pending = undefined
          this.set(previous)
        },
        { once: true },
      )
    let current: string | undefined
    try {
      this.set(
        action === 'check'
          ? { phase: 'checking', current: previous.current }
          : { ...previous, phase: 'installing', detail: undefined },
      )
      let command: Command
      try {
        command = codexCommand()
      } catch {
        this.set({ phase: 'missing' })
        return this.state
      }
      current = await installed(command, signal)
      signal.throwIfAborted()
      const latest = action === 'check' ? await latestVersion(signal) : previous.latest!
      signal.throwIfAborted()
      if (!isNewer(latest, current)) {
        this.set({ phase: 'current', current, latest })
      } else {
        const detail = await manualReason(command, signal)
        signal.throwIfAborted()
        if (detail || action === 'check' || previous.current !== current) {
          this.set({ phase: 'available', current, latest, manual: !!detail, detail })
        } else {
          this.options.reset()
          await invoke(command, 'update', signal)
          current = await installed(codexCommand(), signal)
          if (isNewer(latest, current))
            throw new UpdateError(
              'Rillo still finds Codex CLI ' + current + '. Check your installation and try again.',
            )
          this.set({ phase: 'updated', current, latest })
        }
      }
    } catch (error) {
      if (signal.aborted) return this.state
      this.set({
        phase: 'error',
        current,
        detail:
          error instanceof UpdateError
            ? error.message
            : action === 'install'
              ? 'Couldn’t update Codex CLI. Run “codex update” in a terminal to see what went wrong.'
              : current
                ? 'Couldn’t reach the npm registry. Check your connection and try again.'
                : 'Couldn’t read the Codex CLI version. Check your installation.',
      })
    } finally {
      if (this.pending === controller) this.pending = undefined
    }
    return this.state
  }

  close() {
    if (!this.installing) this.pending?.abort()
  }
}
