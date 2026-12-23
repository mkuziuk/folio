import { execFileSync } from 'node:child_process'

// Never run the real installer or Keychain tests on a developer's desktop.
// The one-job runner sets the marker inside the VM, outside the workflow.
export function disposableMac(job?: 'package' | 'mac-upgrades') {
  const env = process.env
  if (process.platform !== 'darwin' || process.arch !== 'arm64' || env.GITHUB_ACTIONS !== 'true')
    return false
  if (env.RUNNER_ENVIRONMENT === 'github-hosted') return true
  const label = 'rillo-mac-' + env.GITHUB_RUN_ID + '-' + env.GITHUB_RUN_ATTEMPT
  return (
    env.RUNNER_ENVIRONMENT === 'self-hosted' &&
    env.GITHUB_EVENT_NAME === 'workflow_dispatch' &&
    env.GITHUB_REF_TYPE === 'branch' &&
    (!job || env.GITHUB_JOB === job) &&
    (env.GITHUB_JOB === 'package' ||
      (env.GITHUB_JOB === 'mac-upgrades' && env.RILLO_TEST_UPGRADE === 'previous-to-checkout')) &&
    /^[1-9]\d*$/.test(env.GITHUB_RUN_ID || '') &&
    env.GITHUB_RUN_ATTEMPT === '1' &&
    env.RUNNER_NAME === label &&
    env.RILLO_RELEASE_VM === label &&
    execFileSync('/usr/sbin/sysctl', ['-n', 'hw.model'], { encoding: 'utf8' }).startsWith(
      'VirtualMac',
    )
  )
}
