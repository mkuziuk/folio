import { execFile, spawn } from 'node:child_process'
import { once } from 'node:events'
import { dirname } from 'node:path'
import { installPortable } from './portable'
import { type Release, UpdateError } from './release'

// Authentication and package-manager failures can be retried without another
// download. Integrity failures require a new verified artifact instead.
export class RetryLinuxInstall extends UpdateError {}

// After a package swap /proc/self/exe can point at a deleted executable.
// Wait outside Electron until the old process has released the profile.
// Keep paths as literal arguments, including files opened during the prompt.
export async function relaunchLinux(executable: string, documents: string[]) {
  try {
    const waiter = spawn(
      '/bin/sh',
      [
        '-c',
        'while kill -0 "$1" 2>/dev/null; do /bin/sleep 0.1; done; shift; exec "$@"',
        'rillo-restart',
        String(process.pid),
        executable,
        ...documents,
      ],
      { detached: true, cwd: dirname(executable), stdio: 'ignore' },
    )
    await once(waiter, 'spawn')
    waiter.unref()
  } catch {
    throw new UpdateError('Rillo updated successfully. Close and reopen it to use the new version.')
  }
}

export async function installLinux(file: string, executable: string, release: Release) {
  const deb = executable === '/opt/rillo/Rillo'
  const helper = deb
    ? '/opt/rillo/update-deb.sh'
    : executable === '/opt/rillo-reader/Rillo'
      ? '/opt/rillo-reader/update.py'
      : undefined
  if (!helper) return installPortable(file, executable, release)

  // Never run the reader as root. The installed, root-owned helper verifies
  // its own snapshot of the download after the desktop authorizes the change.
  return new Promise<void>((resolve, reject) => {
    const args = ['--disable-internal-agent', helper, file, release.hash]
    if (deb) args.push(release.version)
    execFile('/usr/bin/pkexec', args, { maxBuffer: 1024 * 1024 }, (err) => {
      if (!err) return resolve()
      if (err.code === 3)
        return reject(
          new UpdateError(
            'This release requires a new Linux sandbox. Install a fresh copy from Rillo’s releases.',
          ),
        )
      if (err.code === 2)
        return reject(
          new UpdateError('Linux could not verify this update. Check for updates again.'),
        )
      const message =
        err.code === 126
          ? 'Installation canceled. Your update is ready when you are.'
          : err.code === 'ENOENT'
            ? 'Install pkexec to authorize updates on this computer, then try again.'
            : err.code === 127
              ? 'Linux could not authorize the update. Check your desktop’s authentication agent and try again.'
              : 'Linux couldn’t install the update. Close other package managers, check disk space and try again.'
      reject(new RetryLinuxInstall(message))
    })
  })
}
