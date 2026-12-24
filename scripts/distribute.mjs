import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import {
  chmod,
  copyFile,
  cp,
  mkdir,
  mkdtemp,
  readdir,
  readFile,
  rm,
  symlink,
  writeFile,
} from 'node:fs/promises'
import { existsSync } from 'node:fs'
import { join, relative, resolve } from 'node:path'

const { arch, platform, env } = process
const { version, homepage } = JSON.parse(await readFile('package.json', 'utf8'))
assert.match(version, /^\d+\.\d+\.\d+$/)
assert(arch === 'arm64' || (arch === 'x64' && platform !== 'darwin'))
const files = resolve('release/files')
const app = resolve(platform === 'darwin' ? 'release/.mac.noindex/Rillo' : 'release/Rillo')
const run = (binary, ...args) => execFileSync(binary, args, { stdio: 'inherit' })
await mkdir(files, { recursive: true })
const staging = await mkdtemp(resolve('dist/.distribution-'))

async function mac() {
  const output = join(files, 'Rillo-macOS-arm64.dmg')
  run('/usr/bin/ditto', app + '.app', join(staging, 'Rillo.app'))
  await symlink('/Applications', join(staging, 'Applications'))
  await copyFile('resources/packaging/install-mac.txt', join(staging, 'Install Rillo.txt'))
  run(
    '/usr/bin/hdiutil',
    'create',
    '-quiet',
    '-ov',
    '-volname',
    'Rillo',
    '-format',
    'UDZO',
    '-fs',
    'HFS+',
    '-srcfolder',
    staging,
    output,
  )
  run('/usr/bin/hdiutil', 'verify', '-quiet', output)
}

async function windows() {
  const name = 'Rillo-Windows-' + arch
  const iscc =
    [
      env['ProgramFiles(x86)'],
      env.ProgramFiles,
      env.LOCALAPPDATA && join(env.LOCALAPPDATA, 'Programs'),
    ]
      .filter(Boolean)
      .map((dir) => join(dir, 'Inno Setup 6', 'ISCC.exe'))
      .find((file) => existsSync(file)) ?? 'ISCC.exe'
  run(
    iscc,
    '/Qp',
    '/DRilloVersion=' + version,
    '/DRilloArch=' + (arch === 'x64' ? 'x64compatible' : 'arm64'),
    '/DRilloOutput=' + name + '-Setup',
    'resources/packaging/Rillo.iss',
  )
  const archive = join(files, name + '.zip')
  await copyFile('resources/packaging/install-windows.txt', join(app, 'INSTALL.txt'))
  run('tar.exe', '-a', '-cf', archive, '-C', 'release', 'Rillo')
  run('tar.exe', '-tf', archive, 'Rillo/Rillo.exe')
}

async function linux() {
  const name = join(files, 'Rillo-Linux-' + arch)
  const target = join(staging, 'opt/rillo')
  const control = join(staging, 'DEBIAN')
  const bin = join(staging, 'usr/bin')
  const desktop = join(staging, 'usr/share/applications')
  const launcher = 'app.rillo.reader.desktop'
  const menu = await readFile(join('resources/packaging', launcher), 'utf8')
  for (const dir of [control, bin, desktop]) await mkdir(dir, { recursive: true })
  // Both packager and mkdtemp start with private directories. Once dpkg
  // assigns them to root a normal desktop user still needs traversal rights.
  await chmod(staging, 0o755)
  await chmod(app, 0o755)
  await cp(app, target, { recursive: true })
  await chmod(target, 0o755)
  await chmod(join(target, 'chrome-sandbox'), 0o4755)
  await copyFile('resources/packaging/update-deb.sh', join(target, 'update-deb.sh'))
  await chmod(join(target, 'update-deb.sh'), 0o755)
  await symlink('/opt/rillo/Rillo', join(bin, 'rillo-reader'))
  await writeFile(join(desktop, launcher), menu)
  // Some Linux icon themes do not index the 512px directory. Supply the
  // standard menu and dock sizes directly from the original artwork.
  const { iconPng } = await import('./icon-art.mjs')
  for (const px of [16, 24, 32, 48, 64, 128, 256, 512]) {
    const dir = join(staging, 'usr/share/icons/hicolor', px + 'x' + px, 'apps')
    await mkdir(dir, { recursive: true })
    await writeFile(join(dir, 'app.rillo.reader.png'), iconPng(px))
  }
  const size = execFileSync('du', ['-sk', target], { encoding: 'utf8' }).split(/\s/)[0]
  await writeFile(
    join(control, 'control'),
    [
      'Package: rillo-reader',
      'Version: ' + version,
      'Architecture: ' + (arch === 'x64' ? 'amd64' : 'arm64'),
      'Section: text',
      'Priority: optional',
      'Maintainer: Rillo <33465753+mkuziuk@users.noreply.github.com>',
      'Homepage: ' + homepage,
      'Installed-Size: ' + size,
      'Recommends: pkexec | policykit-1, zenity | kdialog',
      'Depends: libasound2, libatk-bridge2.0-0, libatk1.0-0, libc6, libcairo2, libcups2, libdbus-1-3, libdrm2, libexpat1, libgbm1, libglib2.0-0, libgtk-3-0, libnspr4, libnss3, libpango-1.0-0, libx11-6, libxcb1, libxcomposite1, libxdamage1, libxext6, libxfixes3, libxkbcommon0, libxrandr2, xdg-utils',
      'Description: Rillo desktop book reader',
      ' Read and organize books, PDFs and Markdown, annotate passages and',
      ' ask questions through an optional local installation of Codex CLI.',
      '',
    ].join('\n'),
  )
  run('dpkg-deb', '--root-owner-group', '-Zxz', '-z5', '--build', staging, name + '.deb')
  run('dpkg-deb', '--info', name + '.deb')
  // Keep the unpacked program unprivileged. The optional system installer
  // verifies the files again after copying them to a private, root-owned stage.
  const portable = join(staging, 'Rillo')
  await cp(app, portable, { recursive: true })
  await chmod(portable, 0o755)
  await chmod(join(portable, 'chrome-sandbox'), 0o755)
  await writeFile(
    join(portable, launcher),
    menu
      .replace('/opt/rillo/', '/opt/rillo-reader/')
      .replace('Icon=app.rillo.reader', 'Icon=/opt/rillo-reader/resources/Rillo.png'),
  )
  await copyFile('resources/packaging/install-linux.txt', join(portable, 'INSTALL.txt'))
  await copyFile('resources/packaging/uninstall-linux.sh', join(portable, 'uninstall.sh'))
  await copyFile('resources/packaging/update-linux.py', join(portable, 'update.py'))
  const entries = await readdir(portable, { recursive: true, withFileTypes: true })
  const paths = entries
    .filter((entry) => !entry.isDirectory())
    .map((entry) => {
      const file = relative(portable, join(entry.parentPath, entry.name))
      assert(
        entry.isFile() && /^[a-zA-Z0-9._+ /-]+$/.test(file),
        'Unexpected archive entry: ' + file,
      )
      return file
    })
  const sums = execFileSync('sha256sum', ['--', ...paths.sort()], {
    cwd: portable,
    encoding: 'utf8',
  })
  const script = await readFile('resources/packaging/install-linux.sh', 'utf8')
  await writeFile(join(portable, 'install.sh'), script.replace('@RILLO_FILES@', sums.trimEnd()), {
    mode: 0o755,
  })
  run(
    'tar',
    '--owner=0',
    '--group=0',
    '--numeric-owner',
    '-czf',
    name + '.tar.gz',
    '-C',
    staging,
    'Rillo',
  )
  run('tar', '-tzf', name + '.tar.gz', 'Rillo/Rillo')
}

try {
  if (platform === 'darwin') await mac()
  else if (platform === 'win32') await windows()
  else if (platform === 'linux') await linux()
  else throw new Error('Unsupported platform: ' + platform)
  console.log('Created Rillo ' + version + ' downloads in ' + files)
} finally {
  await rm(staging, { recursive: true, force: true, maxRetries: 3 })
}
