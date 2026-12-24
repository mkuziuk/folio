import { packager } from '@electron/packager'
import { execFileSync } from 'node:child_process'
import { cp, mkdir, readFile, rename, rm, writeFile } from 'node:fs/promises'
import { existsSync } from 'node:fs'
import { join, resolve } from 'node:path'
import './icon.mjs'
import './notices.mjs'

const { platform, arch } = process
const mac = platform === 'darwin'
const windows = platform === 'win32'
if (
  mac
    ? arch !== 'arm64'
    : !['linux', 'win32'].includes(platform) || !['x64', 'arm64'].includes(arch)
)
  throw new Error('Build on an Apple silicon Mac or on Windows or Linux with x64 or Arm64.')
const root = resolve('dist/package')
const out = resolve(mac ? 'dist/.packaged.noindex' : 'dist/packaged')
const release = resolve('release', mac ? '.mac.noindex/Rillo.app' : 'Rillo')
const pkg = JSON.parse(await readFile('package.json', 'utf8'))
const { name, version, productName, main, author, description, license } = pkg
const id = 'app.rillo.reader'
const run = (program, ...args) => execFileSync(program, args, { encoding: 'utf8' }).trim()

await rm(root, { force: true, recursive: true })
await mkdir(join(root, 'dist'), { recursive: true })
for (const folder of ['main', 'preload', 'renderer'])
  await cp(join('dist', folder), join(root, 'dist', folder), { recursive: true })
await writeFile(
  join(root, 'package.json'),
  JSON.stringify({ name, version, productName, main, author, description, license }),
)
const types = [
  [
    'net.daringfireball.markdown',
    'Markdown document',
    ['md', 'markdown', 'mdown', 'mkd', 'mkdn', 'mdwn', 'mdtext', 'mdtxt', 'rmd', 'qmd'],
  ],
  ['app.rillo.kindledocument', 'Kindle book', ['mobi', 'prc', 'azw', 'azw3', 'azw4', 'kf8']],
  ['app.rillo.fictionbook', 'FictionBook', ['fb2', 'fb3', 'fbz']],
  ['app.rillo.comic', 'Comic book', ['cbz', 'cbr', 'cbt', 'cb7']],
  ['app.rillo.djvu', 'DjVu book', ['djvu', 'djv']],
  ['app.rillo.palmbook', 'PalmDOC', ['pdb']],
  ['app.rillo.psionbook', 'Psion book', ['tcr']],
  ['app.rillo.webbook', 'Compressed document', ['zhtml', 'htmlz', 'txtz']],
  ['app.rillo.kepub', 'Kobo EPUB', ['kepub']],
]
const imported = types.map(([identifier, title, extensions]) => ({
  UTTypeIdentifier: identifier,
  UTTypeDescription: title,
  UTTypeConformsTo: [
    identifier === 'net.daringfireball.markdown' ? 'public.plain-text' : 'public.data',
  ],
  UTTypeTagSpecification: { 'public.filename-extension': extensions },
}))
const contentTypes = [
  'org.idpf.epub-container',
  'public.epub',
  'com.adobe.pdf',
  'public.tiff',
  'public.plain-text',
  'public.markdown',
  'org.commonmark.markdown',
  'public.html',
  'public.rtf',
  'com.microsoft.word.doc',
  'org.openxmlformats.wordprocessingml.document',
  'org.oasis-open.opendocument.text',
  ...types.map((t) => t[0]),
]
const resources = ['shelf', 'native'].map((f) => resolve('dist', f))
resources.push(resolve('dist/Rillo.png'), resolve('dist/Rillo-dark.png'))
resources.push(
  resolve('dist/Notices.txt'),
  resolve('node_modules/electron/dist/LICENSES.chromium.html'),
)
const [folder] = await packager({
  dir: root,
  out,
  platform,
  arch,
  overwrite: true,
  name: productName,
  executableName: productName,
  appVersion: version,
  appBundleId: id,
  appCategoryType: 'public.app-category.books',
  electronVersion: pkg.devDependencies.electron,
  // The pinned Electron package ships the expected hash for every native
  // archive. Reuse it so validating the cache needs no second GitHub request.
  download: {
    checksums: JSON.parse(await readFile('node_modules/electron/checksums.json', 'utf8')),
  },
  prune: false,
  asar: true,
  icon: mac ? resolve('dist/Rillo.icns') : windows ? resolve('dist/Rillo.ico') : undefined,
  win32metadata: windows
    ? { FileDescription: productName + ' book reader', ProductName: productName }
    : undefined,
  extraResource: resources,
  osxSign: false,
  extendInfo: {
    NSHumanReadableCopyright: productName + ' · A personal reader',
    NSRequiresAquaSystemAppearance: false,
    NSHighResolutionCapable: true,
    CFBundleDocumentTypes: [
      {
        CFBundleTypeName: 'Books and documents',
        CFBundleTypeRole: 'Viewer',
        LSHandlerRank: 'Alternate',
        LSItemContentTypes: contentTypes,
      },
    ],
    UTImportedTypeDeclarations: imported,
  },
})
const app = mac ? join(folder, productName + '.app') : folder
if (mac) {
  const plist = join(app, 'Contents/Info.plist')
  const keys = run('/usr/bin/plutil', '-p', plist)
  for (const key of [
    'NSAudioCaptureUsageDescription',
    'NSBluetoothAlwaysUsageDescription',
    'NSBluetoothPeripheralUsageDescription',
    'NSCameraUsageDescription',
    'NSMicrophoneUsageDescription',
    'NSAppTransportSecurity',
  ]) {
    if (keys.includes('"' + key + '"')) run('/usr/bin/plutil', '-remove', key, plist)
  }
  // A local ad hoc signature keeps the app runnable on this Mac without
  // a Developer ID or a notarization service.
  for (const tool of ['recognize', 'scans', 'sync-profile'])
    run('/usr/bin/codesign', '--force', '--sign', '-', join(app, 'Contents/Resources/native', tool))
  run('/usr/bin/codesign', '--force', '--deep', '--sign', '-', app)
  run('/usr/bin/codesign', '--verify', '--deep', '--strict', app)
}
const resourceDir = mac ? 'Contents/Resources' : 'resources'
for (const required of [
  mac ? 'Contents/MacOS/' + productName : windows ? 'Rillo.exe' : 'Rillo',
  join(resourceDir, 'app.asar'),
  join(resourceDir, 'Rillo.png'),
  join(resourceDir, 'Rillo-dark.png'),
  join(resourceDir, 'shelf/catalog.json'),
  join(resourceDir, 'Notices.txt'),
  join(resourceDir, 'native', mac ? 'recognize' : 'recognize.cjs'),
  ...(mac ? [join(resourceDir, 'native/sync-profile')] : []),
]) {
  if (!existsSync(join(app, required))) throw new Error('Missing package file: ' + required)
}
await mkdir(resolve(release, '..'), { recursive: true })
if (existsSync(release)) {
  if (mac) {
    const existing = run(
      '/usr/bin/plutil',
      '-extract',
      'CFBundleIdentifier',
      'raw',
      join(release, 'Contents/Info.plist'),
    )
    if (existing !== id) throw new Error('An unrelated application already exists at ' + release)
  } else if (
    !existsSync(join(release, 'resources/app.asar')) ||
    !existsSync(join(release, windows ? 'Rillo.exe' : 'Rillo'))
  ) {
    throw new Error('Refusing to overwrite an unrelated folder at ' + release)
  }
  await rm(release, { recursive: true })
}
await rename(app, release)
await rm(root, { recursive: true, force: true })
console.log('Verified ' + release)
