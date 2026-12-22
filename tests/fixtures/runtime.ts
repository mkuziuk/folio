import { execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { existsSync, readFileSync, mkdirSync, renameSync, rmSync } from 'node:fs'
import { resolve, join } from 'node:path'

// Start as a macOS agent from the very first process instruction. The hidden
// BrowserWindow alone would still allow macOS to bounce a Dock icon at launch.
// The developer's Electron, the release and the installed app stay untouched.
export function testExecutable(packaged?: string) {
  if (process.platform !== 'darwin')
    return packaged
      ? resolve(packaged, process.platform === 'win32' ? 'Folio.exe' : 'Folio')
      : undefined
  const source = resolve(packaged || 'node_modules/electron/dist/Electron.app')
  const payload = packaged
    ? join(source, 'Contents/Resources/app.asar')
    : resolve('dist/main/index.cjs')
  if (!readFileSync(payload).includes('FOLIO_TEST_HIDDEN'))
    throw new Error(
      'Rebuild Rillo before testing. This version does not support offscreen windows.',
    )
  // A hosted Mac can run the exact distribution binary without changing its
  // bundle identity or signature. Personal desktops still use an invisible host.
  if (
    packaged &&
    process.env.GITHUB_ACTIONS === 'true' &&
    process.env.RUNNER_ENVIRONMENT === 'github-hosted'
  )
    return join(source, 'Contents/MacOS/Rillo')
  const base = resolve('dist', '.test-hosts.noindex')
  const id = createHash('sha256')
    .update('folio-hidden-v1')
    .update(source)
    .update(readFileSync(join(source, 'Contents/Info.plist')))
    .update(
      readFileSync(
        join(
          source,
          packaged ? 'Contents/_CodeSignature/CodeResources' : 'Contents/MacOS/Electron',
        ),
      ),
    )
    .digest('hex')
    .slice(0, 16)
  const copy = join(base, id + '.app')
  const executable = join(copy, 'Contents/MacOS', packaged ? 'Rillo' : 'Electron')
  if (!existsSync(executable)) {
    mkdirSync(base, { recursive: true })
    const scratch = join(base, id + '.' + process.pid + '.app')
    const plist = join(scratch, 'Contents/Info.plist')
    const run = (file: string, ...args: string[]) => execFileSync(file, args, { stdio: 'pipe' })
    try {
      run('/usr/bin/ditto', source, scratch)
      run('/usr/bin/plutil', '-insert', 'LSUIElement', '-bool', 'true', plist)
      run(
        '/usr/bin/plutil',
        '-replace',
        'CFBundleIdentifier',
        '-string',
        'app.folio.hidden-tests',
        plist,
      )
      run('/usr/bin/plutil', '-replace', 'CFBundleDisplayName', '-string', 'Rillo Tests', plist)
      const info = JSON.parse(
        run('/usr/bin/plutil', '-convert', 'json', '-o', '-', plist).toString(),
      )
      for (const field of [
        'CFBundleDocumentTypes',
        'UTImportedTypeDeclarations',
        'CFBundleURLTypes',
      ]) {
        if (field in info) run('/usr/bin/plutil', '-remove', field, plist)
      }
      run('/usr/bin/codesign', '--force', '--sign', '-', scratch)
      // Workers can finish building the same signed host at the same time.
      // Publishing the directory is atomic. Reuse the winner of the race.
      try {
        renameSync(scratch, copy)
      } catch (error) {
        const code = (error as NodeJS.ErrnoException).code
        if ((code !== 'ENOTEMPTY' && code !== 'EEXIST') || !existsSync(executable)) throw error
      }
    } finally {
      rmSync(scratch, { force: true, recursive: true })
    }
  }
  return executable
}
