import { describe, expect, it, vi } from 'vitest'
import { execFile } from 'node:child_process'
import { installLinux, RetryLinuxInstall } from '../src/main/updates/linux'
import { UpdateError } from '../src/main/updates/release'

vi.mock('node:child_process', async (original) => ({
  ...(await original<typeof import('node:child_process')>()),
  execFile: vi.fn(),
}))

const release = {
  name: 'Rillo-Linux-x64.deb',
  version: '1.2.3',
  size: 1024,
  hash: 'd'.repeat(64),
  commit: 'a'.repeat(40),
}
const file = '/home/me/Update folder/' + release.name

describe('Linux system updates', () => {
  it.each([
    [126, 'canceled', true],
    [127, 'authorize', true],
    ['ENOENT', 'pkexec', true],
    [100, 'other package managers', true],
    [2, 'verify', false],
    [3, 'sandbox', false],
  ] as const)(
    'handles helper status %s without opening a file browser',
    async (code, message, retry) => {
      const install = installLinux(file, '/opt/rillo/Rillo', release)
      const [command, args, , callback] = vi.mocked(execFile).mock.lastCall!
      expect(command).toBe('/usr/bin/pkexec')
      expect(args).toEqual([
        '--disable-internal-agent',
        '/opt/rillo/update-deb.sh',
        file,
        release.hash,
        release.version,
      ])
      if (!callback) throw Error('Missing callback')
      callback(Object.assign(new Error(), { code, cmd: command }), '', '')
      const error = await install.catch((error) => error)
      expect(error).toBeInstanceOf(UpdateError)
      expect(error.message).toContain(message)
      expect(error instanceof RetryLinuxInstall).toBe(retry)
    },
  )
})
