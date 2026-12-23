import { build as bundle } from 'esbuild'
import { iconPng, darkIconPng } from './icon-art.mjs'
import { build } from 'vite'
import react from '@vitejs/plugin-react'
import { createHash } from 'node:crypto'
import { execFileSync } from 'node:child_process'
import { existsSync, readFileSync, statSync } from 'node:fs'
import { mkdir, cp, writeFile, readFile } from 'node:fs/promises'
import { resolve } from 'node:path'

if (process.platform === 'darwin' && process.arch !== 'arm64')
  throw new Error('Building Rillo on macOS requires Apple silicon and Arm64 Node.js.')

const renderer = resolve('dist/renderer')
const options = {
  bundle: true,
  format: 'cjs',
  loader: { '.html': 'text' },
  target: 'node24',
  platform: 'node',
  external: ['electron'],
  logLevel: 'warning',
}
await Promise.all([
  bundle({ ...options, entryPoints: ['src/main/index.ts'], outfile: 'dist/main/index.cjs' }),
  bundle({ ...options, entryPoints: ['src/preload/index.ts'], outfile: 'dist/preload/index.cjs' }),
  bundle({
    entryPoints: ['src/tablet/pad.tsx'],
    outfile: 'dist/main/tablet/pad.js',
    bundle: true,
    minify: true,
    jsx: 'automatic',
    target: ['safari16', 'chrome100'],
    define: { 'process.env.NODE_ENV': '"production"' },
  }).then(() => cp('src/tablet/index.html', 'dist/main/tablet/index.html')),
  build({
    configFile: false,
    root: resolve('src/renderer'),
    plugins: [react()],
    base: '/',
    publicDir: false,
    build: {
      outDir: renderer,
      emptyOutDir: true,
      target: 'chrome148',
      reportCompressedSize: false,
      chunkSizeWarningLimit: 1500,
    },
    logLevel: process.env.BUILD_DETAIL ? 'info' : 'warn',
  }),
])
const copy = (from, to) => cp(from, to, { recursive: true, force: true })
const catalog = JSON.parse(await readFile('resources/shelf/catalog.json', 'utf8'))
for (const sample of catalog) {
  const source = 'resources/shelf/' + sample.id + '.epub'
  const data = readFileSync(source)
  sample.size = data.byteLength
  sample.hash = createHash('sha256').update(data).digest('hex')
}
await Promise.all([
  copy('resources/shelf', 'dist/shelf'),
  writeFile('dist/Rillo.png', iconPng(512)),
  writeFile('dist/Rillo-dark.png', darkIconPng(512)),
  ...['cmaps', 'standard_fonts', 'wasm', 'iccs'].map((name) =>
    copy('node_modules/pdfjs-dist/' + name, renderer + '/pdf/' + name),
  ),
  ...['worker-bundle.js', 'libarchive.wasm'].map((file) =>
    copy('node_modules/libarchive.js/dist/' + file, renderer + '/archive/' + file),
  ),
  ...['scalar', 'simd128'].map((type) =>
    copy('node_modules/djvu-rs/' + type + '/djvu_rs_bg.wasm', renderer + '/djvu/' + type + '.wasm'),
  ),
  copy('node_modules/pdfjs-dist/build/pdf.worker.min.mjs', renderer + '/pdf/pdf.worker.min.mjs'),
])
await writeFile('dist/shelf/catalog.json', JSON.stringify(catalog))
if (process.platform === 'darwin') {
  await mkdir('dist/native', { recursive: true })
  // Match Electron's deployment target, even on a newer GitHub runner.
  const target = 'arm64-apple-macosx13.0'
  // Node-API keeps this small in-process check compatible with Electron's
  // runtime. Use the headers shipped with the build's pinned Node archive.
  execFileSync(
    'clang',
    [
      '-target',
      target,
      '-O2',
      '-fobjc-arc',
      '-bundle',
      '-undefined',
      'dynamic_lookup',
      '-framework',
      'Foundation',
      '-framework',
      'Security',
      '-framework',
      'LocalAuthentication',
      '-I',
      resolve(process.execPath, '../../include/node'),
      'src/native/keychain.m',
      '-o',
      'dist/native/keychain.node',
    ],
    { stdio: 'inherit' },
  )
  for (const name of ['recognize', 'scans']) {
    const src = 'src/native/' + name + '.swift',
      out = 'dist/native/' + name
    if (
      !existsSync(out) ||
      statSync(out).mtimeMs < Math.max(statSync(src).mtimeMs, statSync('scripts/build.mjs').mtimeMs)
    )
      execFileSync('swiftc', ['-target', target, '-O', src, '-o', out], { stdio: 'inherit' })
  }
} else {
  await import('./ocr.mjs')
}
console.log('Rillo is ready.')
