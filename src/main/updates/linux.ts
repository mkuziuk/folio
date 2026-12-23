import { execFile } from 'node:child_process'
import { installPortable } from './portable'
import { type Release, UpdateError } from './release'

// Authentication and package-manager failures can be retried without another
// download. Integrity failures require a new verified artifact instead.
export class RetryLinuxInstall extends UpdateError {}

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
