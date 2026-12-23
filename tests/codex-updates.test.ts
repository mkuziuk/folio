import { afterEach, describe, expect, it, vi } from 'vitest'
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { CodexUpdates } from '../src/main/updates/codex'
import { restoreSettings } from '../src/shared/library'

let dir: string
afterEach(async () => {
  vi.unstubAllEnvs()
  vi.unstubAllGlobals()
  if (dir) await rm(dir, { recursive: true, force: true, maxRetries: 5 })
})

function registry(data: unknown = { name: '@openai/codex', version: '0.180.0' }) {
  const request = vi.fn(async () => Response.json(data))
  vi.stubGlobal('fetch', request)
  return request
}

async function fixture() {
  dir = await mkdtemp(join(tmpdir(), 'rillo cli & update-'))
  const file = join(dir, 'codex.mjs')
  const audit = join(dir, 'log')
  await writeFile(
    file,
    String.raw`
    import { appendFileSync, existsSync, writeFileSync } from 'node:fs'
    const { AUDIT_FILE, CLI_VARIANT } = process.env
    const args = process.argv.slice(2)
    appendFileSync(AUDIT_FILE, JSON.stringify(args) + '\n')
    if (args[0] === '--version') {
      console.log('codex-cli ' + (existsSync(AUDIT_FILE + '.updated') ? '0.180.0' : '0.179.0'))
    } else if (args[0] === '--help') {
      console.log(CLI_VARIANT === 'legacy' ? '  app-server  Run app server' : '  update  Update Codex')
    } else if (args[0] === 'update') {
      if (CLI_VARIANT === 'failed') {
        console.error('private process output')
        process.exit(1)
      }
      if (CLI_VARIANT !== 'unchanged') writeFileSync(AUDIT_FILE + '.updated', 'yes')
    } else process.exit(2)
  `,
    { mode: 0o755 },
  )
  vi.stubEnv('RILLO_CODEX', file)
  vi.stubEnv('AUDIT_FILE', audit)
  const reset = vi.fn()
  const busy = vi.fn(() => false)
  const updates = new CodexUpdates({ status: vi.fn(), busy, reset })
  return {
    updates,
    reset,
    busy,
    calls: async () =>
      (await readFile(audit, 'utf8'))
        .trim()
        .split('\n')
        .map((line) => JSON.parse(line)),
  }
}

describe('daily updates', () => {
  it('defaults new and unset preferences to on and respects an explicit opt-out', () => {
    expect(restoreSettings().checkForUpdates).toBe(true)
    expect(restoreSettings({}).checkForUpdates).toBe(true)
    expect(restoreSettings({ checkForUpdates: false }).checkForUpdates).toBe(false)
  })

  it('skips the registry if the CLI is absent and requires an available update before installing', async () => {
    const { updates, reset } = await fixture()
    vi.stubEnv('RILLO_CODEX', join(dir, 'missing'))
    const request = registry()
    expect(await updates.run('install')).toEqual({ phase: 'idle' })
    expect(await updates.run('check')).toEqual({ phase: 'missing' })
    expect(request).not.toHaveBeenCalled()
    expect(reset).not.toHaveBeenCalled()
  })

  it('only uses fixed CLI arguments, refuses busy installs, serializes requests and rereads the version', async () => {
    const { updates, reset, busy, calls } = await fixture()
    const request = registry()
    expect(await updates.run('check')).toMatchObject({
      phase: 'available',
      current: '0.179.0',
      latest: '0.180.0',
    })
    expect(request).toHaveBeenCalledWith(
      'https://registry.npmjs.org/@openai%2Fcodex/latest',
      expect.objectContaining({ credentials: 'omit', redirect: 'error' }),
    )
    expect(await calls()).toEqual([['--version'], ['--help']])
    busy.mockReturnValueOnce(true)
    expect(await updates.run('install')).toMatchObject({
      phase: 'available',
      detail: expect.stringContaining('reply'),
    })
    expect(reset).not.toHaveBeenCalled()
    const action = updates.run('install')
    expect(updates.installing).toBe(true)
    await updates.run('install')
    await updates.run('cancel')
    expect(await action).toMatchObject({ phase: 'updated', current: '0.180.0' })
    expect(reset).toHaveBeenCalledTimes(1)
    expect(await calls()).toEqual([
      ['--version'],
      ['--help'],
      ['--version'],
      ['--help'],
      ['update'],
      ['--version'],
    ])
    expect((await updates.run('check')).phase).toBe('current')
  })

  it('allows a retry immediately and ignores a cancelled registry reply during it', async () => {
    const { updates } = await fixture()
    const replies: Array<(r: Response) => void> = []
    vi.stubGlobal('fetch', () => new Promise<Response>((resolve) => replies.push(resolve)))
    const check = updates.run('check')
    await vi.waitFor(() => expect(replies).toHaveLength(1), { timeout: 5000 })
    expect(await updates.run('cancel')).toEqual({ phase: 'idle' })
    const retry = updates.run('check')
    await vi.waitFor(() => expect(replies).toHaveLength(2), { timeout: 5000 })
    replies[0](Response.json({ name: '@openai/codex', version: '0.180.0' }))
    await check
    expect(updates.state.phase).toBe('checking')
    replies[1](Response.json({ name: '@openai/codex', version: '0.179.0' }))
    expect(await retry).toMatchObject({ phase: 'current', current: '0.179.0' })
  })

  it('never sends an unknown update subcommand to a legacy chat client', async () => {
    const { updates, calls } = await fixture()
    registry()
    vi.stubEnv('CLI_VARIANT', 'legacy')
    expect(await updates.run('check')).toMatchObject({ phase: 'available', manual: true })
    await updates.run('install')
    expect(await calls()).toEqual([['--version'], ['--help']])
  })

  it('rejects unexpected packages and invalid release strings', async () => {
    const { updates, calls } = await fixture()
    for (const data of [
      { name: 'codex', version: '1.0.0' },
      { name: '@openai/codex', version: '0.180.0-beta.1' },
      { name: '@openai/codex', version: '1.0.0 --something' },
    ]) {
      registry(data)
      expect((await updates.run('check')).phase).toBe('error')
      await updates.run('install')
    }
    expect(await calls()).toEqual([['--version'], ['--version'], ['--version']])
  })

  it.each(['failed', 'unchanged'])(
    'does not report success when the updater was %s',
    async (variant) => {
      const { updates } = await fixture()
      registry()
      vi.stubEnv('CLI_VARIANT', variant)
      await updates.run('check')
      const result = await updates.run('install')
      expect(result.phase).toBe('error')
      expect(result.detail).not.toContain('private process output')
      expect(updates.installing).toBe(false)
    },
  )
})
