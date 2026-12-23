import { execFile } from 'node:child_process'
import fs from 'node:fs'
import { homedir } from 'node:os'
import { basename, dirname, isAbsolute, join, relative } from 'node:path'
import { promisify } from 'node:util'
import { verifyFile } from './network'
import { UpdateError, type Release } from './release'

// Electron normally presents app.asar as a directory. Update the actual file.
const disk = ((process.getBuiltinModule('original-fs') as typeof fs | undefined) ?? fs).promises
const execute = promisify(execFile)

async function inspect(folder: string) {
  const invalid = new UpdateError('Rillo could not recognize the portable app folder.')
  const root = await disk.lstat(folder)
  if (!root.isDirectory() || root.uid !== process.getuid?.()) throw invalid
  const scriptPath = join(folder, 'install.sh')
  if (
    !(await disk.lstat(scriptPath)).isFile() ||
    !(await disk.lstat(join(folder, 'resources'))).isDirectory()
  )
    throw invalid
  // The installer contains the exact list of files shipped in this build.
  const script = await disk.readFile(scriptPath, 'utf8')
  const managed = new Set([
    'install.sh',
    ...Array.from(script.matchAll(/^[a-f0-9]{64}  (.+)$/gm), (m) => m[1]),
  ])
  for (const name of ['Rillo', 'chrome-sandbox', 'resources/app.asar', 'INSTALL.txt']) {
    if (!managed.has(name)) throw invalid
    const info = await disk.lstat(join(folder, name))
    if (!info.isFile() || !info.size || info.mode & 0o6000) throw invalid
  }
  await disk.access(join(folder, 'Rillo'), fs.constants.X_OK)
  await disk.access(join(folder, 'chrome-sandbox'), fs.constants.X_OK)
  return { root, managed }
}

// Read the previous folder after moving it out of the way, so personal files
// added during a long download or extraction are included too. Hard links
// preserve edits through open file handles and never overwrite a new file.
async function preserveExtras(backup: string, next: string, managed: Set<string>) {
  for (const entry of await disk.readdir(backup, { recursive: true, withFileTypes: true })) {
    const source = join(entry.parentPath, entry.name)
    const name = relative(backup, source)
    const dest = join(next, name)
    if (entry.isDirectory()) await disk.mkdir(dest, { recursive: true, mode: 0o700 })
    else if (!entry.isFile())
      throw new UpdateError('Move links and special files out of the Rillo folder before updating.')
    else if (!managed.has(name)) {
      try {
        await disk.link(source, dest)
      } catch {
        throw new UpdateError('Move personal files out of the Rillo folder and try again.')
      }
    }
  }
}

export async function installPortable(file: string, execPath: string, release: Release) {
  const target = dirname(execPath)
  if (
    !isAbsolute(execPath) ||
    basename(execPath) !== 'Rillo' ||
    target === homedir() ||
    !/^rillo(?:[ ._-].*)?$/i.test(basename(target)) ||
    !process.getuid?.()
  )
    throw new UpdateError('Open Rillo from its extracted Rillo folder as a regular user.')
  let stage: string | undefined
  let keep = false
  try {
    const old = await inspect(target)
    stage = await disk.mkdtemp(join(dirname(target), '.rillo-update-'))
    const archive = join(stage, 'update.tar.gz')
    const next = join(stage, 'Rillo')
    const backup = join(stage, 'previous')
    await disk.copyFile(file, archive, fs.constants.COPYFILE_FICLONE)
    await verifyFile(archive, release)
    await execute(
      '/usr/bin/tar',
      ['-xzf', archive, '--no-same-owner', '--no-same-permissions', '-C', stage, 'Rillo'],
      {
        env: { PATH: '/usr/bin:/bin', LANG: 'C' },
        timeout: 180000,
      },
    )
    await inspect(next)
    // Electron can read the packaged metadata directly without executing it.
    if (process.versions.electron) {
      const metadata = join(next, 'resources', 'app.asar', 'package.json')
      const pkg = JSON.parse(await fs.promises.readFile(metadata, 'utf8'))
      if (pkg.name !== 'rillo-reader' || pkg.version !== release.version)
        throw new UpdateError('The portable package does not match this release.')
    }
    for (const entry of await disk.readdir(next, { recursive: true, withFileTypes: true }))
      if (!entry.isFile() && !entry.isDirectory())
        throw new UpdateError('The update contains unexpected links or special files.')
    await disk.chmod(next, old.root.mode & 0o777)
    await disk.rename(target, backup)
    try {
      const current = await disk.lstat(backup)
      if (current.ino !== old.root.ino || current.dev !== old.root.dev)
        throw new UpdateError('The Rillo folder changed during the update. Try again.')
      await preserveExtras(backup, next, old.managed)
      await disk.rename(next, target)
    } catch (error) {
      try {
        await disk.rename(backup, target)
      } catch {
        keep = true
        throw new UpdateError(
          'Rillo could not restore the app. Your previous version is in ' + backup,
        )
      }
      throw error
    }
  } catch (error) {
    if (error instanceof UpdateError) throw error
    throw new UpdateError(
      'Could not replace the portable app. Check free space and write access to its folder.',
    )
  } finally {
    if (stage && !keep) await disk.rm(stage, { recursive: true, force: true }).catch(() => {})
  }
}
