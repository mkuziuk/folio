import { spawn } from 'node:child_process'
import fs from 'node:fs'
import { access, mkdtemp } from 'node:fs/promises'
import { homedir, tmpdir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { project, UpdateError, type Release } from './release'

type Report = (message: string) => void
// Electron's recursive async rm sees a packaged app.asar as a virtual
// directory. Use the real filesystem for staging, including cancelled builds.
const disk = (process.getBuiltinModule('original-fs') as typeof fs | undefined) ?? fs
export function discardMacStage(dir: string) {
  return disk.promises.rm(dir, { recursive: true, force: true })
}

const cleanEnvironment = () => ({
  PATH: '/usr/bin:/bin:/usr/sbin:/sbin',
  HOME: homedir(),
  TMPDIR: tmpdir() + '/',
  LANG: 'en_US.UTF-8',
  GIT_TERMINAL_PROMPT: '0',
  GIT_CONFIG_GLOBAL: '/dev/null',
  GIT_CONFIG_NOSYSTEM: '1',
})

export function installedMac(execPath: string, home = homedir()) {
  const bundle = resolve(dirname(execPath), '..', '..')
  // The helper swaps bundles in place, including copies installed before the rename.
  for (const dir of [join(home, 'Applications'), '/Applications']) {
    const legacy = bundle === join(dir, 'Folio.app')
    if (!legacy && bundle !== join(dir, 'Rillo.app')) continue
    if (
      execPath === join(bundle, 'Contents/MacOS/Rillo') ||
      (legacy && execPath === join(bundle, 'Contents/MacOS/Folio'))
    )
      return bundle
  }
  return undefined
}

async function run(
  binary: string,
  args: string[],
  cwd: string,
  signal: AbortSignal,
  report?: Report,
) {
  signal.throwIfAborted()
  return new Promise<string>((done, fail) => {
    const child = spawn(binary, args, {
      cwd,
      detached: true,
      env: cleanEnvironment(),
      stdio: ['ignore', 'pipe', 'pipe'],
    })
    let output = ''
    const log = (data: Buffer) => {
      const part = data.toString('utf8')
      output = (output + part).slice(-4096)
      if (part.includes('Downloading a temporary')) report?.('Verifying the build tools…')
      if (part.includes('Installing dependencies for Rillo'))
        report?.('Installing build dependencies…')
      if (part.includes('Preparing the Electron')) report?.('Preparing the desktop runtime…')
      if (part.includes('Retrying the Electron')) report?.('Retrying the runtime download…')
      if (part.includes('Building Rillo ')) report?.('Building Rillo on this Mac…')
      if (part.includes('Packaging app') || part.includes('Verified /'))
        report?.('Checking the new app…')
    }
    child.stdout.on('data', log)
    child.stderr.on('data', log)
    const stop = () => {
      // Only signal this detached build's own process group, including npm.
      if (child.pid) {
        try {
          process.kill(-child.pid, 'SIGTERM')
        } catch {
          /* already stopped */
        }
      }
    }
    signal.addEventListener('abort', stop, { once: true })
    child.once('error', fail)
    child.once('close', (code) => {
      signal.removeEventListener('abort', stop)
      if (signal.aborted) return fail(signal.reason)
      if (code === 0) return done(output.trim())
      if (output.includes('checksum mismatch'))
        return fail(new UpdateError('Build tool verification failed. Nothing was installed.'))
      fail(
        new UpdateError(
          'The local build failed. Check your connection, available disk space and Apple’s Command Line Tools, then try again.',
        ),
      )
    })
  })
}

export async function buildMac(release: Release, signal: AbortSignal, report: Report) {
  const dir = await mkdtemp(join(tmpdir(), 'Folio-update-'))
  const source = join(dir, 'source')
  try {
    try {
      await run('/usr/bin/xcode-select', ['-p'], dir, signal)
      await run('/usr/bin/xcrun', ['--find', 'swiftc'], dir, signal)
    } catch {
      throw new UpdateError(
        'Install Apple’s Command Line Tools with xcode-select --install in Terminal, then try again.',
      )
    }
    report('Downloading the verified source…')
    const git = '/usr/bin/git'
    await run(
      git,
      [
        'clone',
        '--quiet',
        '--no-checkout',
        '--depth',
        '1',
        '--branch',
        'v' + release.version,
        project + '.git',
        source,
      ],
      dir,
      signal,
    )
    // Only check out code after the commit has matched the signed release.
    if ((await run(git, ['rev-parse', 'HEAD'], source, signal)) !== release.commit)
      throw new UpdateError(
        'The source has changed since the release was signed. Nothing was installed.',
      )
    await run(git, ['checkout', '--quiet', '--detach', release.commit], source, signal)
    report('Preparing a local build…')
    await run('/bin/bash', ['scripts/install-mac.sh', '--stage', dir], source, signal, report)
    const version = await run(
      '/usr/bin/plutil',
      ['-extract', 'CFBundleShortVersionString', 'raw', 'Folio.app/Contents/Info.plist'],
      dir,
      signal,
    )
    if (version !== release.version) throw new UpdateError('The built app has the wrong version.')
    await access(join(dir, 'install-folio'), fs.constants.X_OK)
    await discardMacStage(source)
    signal.throwIfAborted()
    return dir
  } catch (error) {
    await discardMacStage(dir).catch(() => {})
    throw error
  }
}

// Keep the current app open until the native helper has verified both copies,
// checked permissions and staged the new bundle on the destination volume.
export async function handoffMac(dir: string, target: string, version: string) {
  const child = spawn(
    join(dir, 'install-folio'),
    ['--handoff', String(process.pid), target, version],
    {
      cwd: dir,
      env: cleanEnvironment(),
      detached: true,
      stdio: ['pipe', 'pipe', 'pipe'],
    },
  )
  child.stdin.on('error', () => {})
  const failure = new UpdateError(
    'Rillo could not prepare the replacement. Check that you can modify the app in Applications, then retry.',
  )
  try {
    await new Promise<void>((ready, fail) => {
      const timeout = setTimeout(() => fail(failure), 60000)
      const stop = () => {
        clearTimeout(timeout)
        fail(failure)
      }
      child.once('error', stop)
      child.once('exit', stop)
      child.stderr.resume()
      let text = ''
      child.stdout.on('data', (data: Buffer) => {
        text += data.toString()
        if (text.includes('FOLIO_READY\n')) {
          clearTimeout(timeout)
          ready()
        }
      })
    })
    await discardMacStage(dir)
    await new Promise<void>((resolve, reject) => {
      child.stdin.once('error', reject)
      child.stdin.end('INSTALL\n', resolve)
    })
    child.stdout.destroy()
    child.stderr.destroy()
    child.unref()
  } catch {
    child.stdin.destroy()
    throw failure
  }
}
