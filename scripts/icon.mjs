import { Resvg } from '@resvg/resvg-js'
import { readFile, mkdir, writeFile } from 'node:fs/promises'
import { execFileSync } from 'node:child_process'
import { resolve } from 'node:path'

const dir = 'dist/Folio.iconset'
await mkdir(dir, { recursive: true })
const svg = await readFile('resources/icon/Folio.svg', 'utf8')
for (const size of [16, 32, 128, 256, 512]) {
  for (const factor of [1, 2]) {
    const image = new Resvg(svg, { fitTo: { mode: 'width', value: size * factor } }).render()
    await writeFile(
      dir + '/icon_' + size + 'x' + size + (factor === 2 ? '@2x' : '') + '.png',
      image.asPng(),
    )
  }
}
execFileSync('/usr/bin/iconutil', ['-c', 'icns', '-o', resolve('dist/Folio.icns'), resolve(dir)])
