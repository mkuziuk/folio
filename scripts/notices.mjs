// Electron downloads its runtime lazily on a clean npm install. Resolve it
// before reading the license files and before packaging on CI.
import 'electron'
import { readFile, readdir, mkdir, writeFile } from 'node:fs/promises'
import { existsSync } from 'node:fs'
import { join } from 'node:path'

const read = (file) => readFile(file, 'utf8')
const lock = JSON.parse(await read('package-lock.json'))
const sections = [
  'Rillo\n\n' + (await read('LICENSE')).trim(),
  'Rillo | Third-party software and included editions',
  await read('docs/credits.md'),
]
const divider = '\n\n' + '─'.repeat(65) + '\n\n'
const known = new Set()

async function licenses(path) {
  const entries = await readdir(path, { withFileTypes: true })
  const matches = entries.filter(
    (entry) =>
      entry.isFile() &&
      /^(licen[cs]e|copying|notice|third_party_notices)([._-]|$)/i.test(entry.name),
  )
  return Promise.all(
    matches.map(async (entry) => entry.name + '\n\n' + (await read(join(path, entry.name))).trim()),
  )
}

// Err on the side of including the attribution for a dependency even when
// the bundler can eliminate some of its modules.
for (const [path, pkg] of Object.entries(lock.packages)) {
  if (!path || pkg.dev || !existsSync(path) || path.includes('@napi-rs/canvas')) continue
  const { name, version } = JSON.parse(await read(join(path, 'package.json')))
  const key = name + ' ' + version
  if (known.has(key)) continue
  known.add(key)
  const notices = await licenses(path)
  // @sigstore/verify omits the repository's Apache license from its npm tarball.
  if (name === '@sigstore/verify' && !notices.length)
    notices.push(
      'Copyright 2023 The Sigstore Authors. https://github.com/sigstore/sigstore-js',
      await read('node_modules/@sigstore/bundle/LICENSE'),
    )
  if (name.startsWith('@tesseract.js-data/'))
    notices.push(
      'Tesseract language data from https://github.com/naptha/tessdata, Apache License 2.0. ' +
        'See tesseract.js-core below for the full license text.',
    )
  if (name === 'pdfjs-dist')
    for (const dir of ['standard_fonts', 'cmaps', 'iccs', 'wasm']) {
      notices.push(...(await licenses(join(path, dir))).map((text) => dir + '/' + text))
    }
  if (name === 'libarchive.js') notices.push(await read('resources/notices/libarchive.txt'))
  if (name === 'isarray')
    notices.push(
      (await read(join(path, 'README.md')))
        .split('## License')
        .at(-1)
        .replaceAll('&lt;', '<')
        .replaceAll('&gt;', '>'),
    )
  if (name === 'format')
    notices.push(
      (await read('node_modules/foliate-js/LICENSE')).replace(
        'Copyright (c) 2022 John Factotum',
        'Copyright 2010 - 2014 Sami Samhuri sami@samhuri.net',
      ),
    )
  if (name === 'remark-math' || name === 'rehype-katex')
    notices.push(await read('resources/notices/remark-math.txt'))
  if (!notices.length) throw new Error('Review the notice for ' + key + ' before packaging.')
  sections.push([key, ...notices].join('\n\n'))
}
sections.push(
  'Electron ' +
    lock.packages['node_modules/electron'].version +
    '\n\n' +
    (await read('node_modules/electron/dist/LICENSE')) +
    '\nSee LICENSES.chromium.html for additional Chromium notices.',
)
await mkdir('dist', { recursive: true })
await writeFile('dist/Notices.txt', sections.join(divider))
