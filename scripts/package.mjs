import { packager } from '@electron/packager'
import { execFileSync } from 'node:child_process'
import { cp, mkdir, readFile, rename, rm, writeFile } from 'node:fs/promises'
import { existsSync } from 'node:fs'
import { join, resolve } from 'node:path'
import './icon.mjs'
import './notices.mjs'

if (process.platform !== 'darwin')
  throw new Error('Package Folio from a Mac with the Command Line Tools installed.')
const root = resolve('dist/package')
const out = resolve('dist/packaged')
const release = resolve('release/Folio.app')
const pkg = JSON.parse(await readFile('package.json', 'utf8'))
const { name, version, productName, main, author, description } = pkg
const id = 'app.folio.reader'
const run = (program, ...args) => execFileSync(program, args, { encoding: 'utf8' }).trim()

await rm(root, { force: true, recursive: true })
await mkdir(join(root, 'dist'), { recursive: true })
for (const folder of ['main', 'preload', 'renderer'])
  await cp(join('dist', folder), join(root, 'dist', folder), { recursive: true })
await writeFile(
  join(root, 'package.json'),
  JSON.stringify({ name, version, productName, main, author, description }),
)
const types = [
  [
    'net.daringfireball.markdown',
    'Markdown document',
    ['md', 'markdown', 'mdown', 'mkd', 'mkdn', 'mdwn', 'mdtext', 'mdtxt', 'rmd', 'qmd'],
  ],
  ['app.folio.kindledocument', 'Kindle book', ['mobi', 'prc', 'azw', 'azw3', 'azw4', 'kf8']],
  ['app.folio.fictionbook', 'FictionBook', ['fb2', 'fb3', 'fbz']],
  ['app.folio.comic', 'Comic book', ['cbz', 'cbr', 'cbt', 'cb7']],
  ['app.folio.djvu', 'DjVu book', ['djvu', 'djv']],
  ['app.folio.palmbook', 'PalmDOC', ['pdb']],
  ['app.folio.psionbook', 'Psion book', ['tcr']],
  ['app.folio.webbook', 'Compressed document', ['zhtml', 'htmlz', 'txtz']],
  ['app.folio.kepub', 'Kobo EPUB', ['kepub']],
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
resources.push(
  resolve('dist/Notices.txt'),
  resolve('node_modules/electron/dist/LICENSES.chromium.html'),
)
const [folder] = await packager({
  dir: root,
  out,
  platform: 'darwin',
  arch: process.arch,
  overwrite: true,
  name: productName,
  appVersion: version,
  appBundleId: id,
  appCategoryType: 'public.app-category.books',
  electronVersion: pkg.devDependencies.electron,
  prune: false,
  asar: true,
  icon: resolve('dist/Folio.icns'),
  extraResource: resources,
  osxSign: false,
  extendInfo: {
    NSHumanReadableCopyright: 'Folio · A personal reader',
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
const app = join(folder, 'Folio.app')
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
// a Developer ID, a notarization service or distribution credentials.
for (const tool of ['recognize', 'scans'])
  run('/usr/bin/codesign', '--force', '--sign', '-', join(app, 'Contents/Resources/native', tool))
run('/usr/bin/codesign', '--force', '--deep', '--sign', '-', app)
run('/usr/bin/codesign', '--verify', '--deep', '--strict', app)
await mkdir(resolve('release'), { recursive: true })
if (existsSync(release)) {
  const existing = run(
    '/usr/bin/plutil',
    '-extract',
    'CFBundleIdentifier',
    'raw',
    join(release, 'Contents/Info.plist'),
  )
  if (existing !== id) throw new Error('An unrelated application already exists at ' + release)
  await rm(release, { recursive: true })
}
await rename(app, release)
await rm(root, { recursive: true, force: true })
console.log('Verified ' + release)
