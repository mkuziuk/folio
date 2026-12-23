import { execFileSync } from 'node:child_process'
import { afterEach, expect, it, vi } from 'vitest'
import { disposableMac } from './fixtures/disposable-mac'

vi.mock('node:child_process', () => ({ execFileSync: vi.fn() }))

afterEach(() => {
  vi.unstubAllEnvs()
  vi.resetAllMocks()
})

it('requires the correct job and a virtual Mac for self-hosted installer tests', () => {
  const values = {
    GITHUB_ACTIONS: 'true',
    RUNNER_ENVIRONMENT: 'self-hosted',
    GITHUB_EVENT_NAME: 'workflow_dispatch',
    GITHUB_REF_TYPE: 'branch',
    GITHUB_JOB: 'package',
    GITHUB_RUN_ID: '521',
    GITHUB_RUN_ATTEMPT: '1',
    RUNNER_NAME: 'rillo-mac-521-1',
    RILLO_RELEASE_VM: 'rillo-mac-521-1',
  }
  for (const [key, value] of Object.entries(values)) vi.stubEnv(key, value)
  vi.mocked(execFileSync).mockReturnValue('Mac16,1\n')
  expect(disposableMac()).toBe(false)
  vi.mocked(execFileSync).mockReturnValue('VirtualMac2,1\n')
  expect(disposableMac()).toBe(process.platform === 'darwin' && process.arch === 'arm64')
  for (const [key, value] of Object.entries(values)) {
    vi.stubEnv(key, 'other')
    expect(disposableMac()).toBe(false)
    vi.stubEnv(key, value)
  }
  expect(disposableMac('mac-upgrades')).toBe(false)
  vi.stubEnv('GITHUB_JOB', 'mac-upgrades')
  vi.stubEnv('RILLO_TEST_UPGRADE', 'previous-to-checkout')
  expect(disposableMac('package')).toBe(false)
  expect(disposableMac('mac-upgrades')).toBe(
    process.platform === 'darwin' && process.arch === 'arm64',
  )
  vi.stubEnv('GITHUB_REF_TYPE', 'tag')
  expect(disposableMac()).toBe(false)
  vi.stubEnv('GITHUB_REF_TYPE', 'branch')
  for (const baseline of ['candidate', 'published', 'linux-restart']) {
    vi.stubEnv('RILLO_TEST_UPGRADE', baseline)
    expect(disposableMac()).toBe(false)
  }
})
