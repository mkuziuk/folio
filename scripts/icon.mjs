import { Resvg } from '@resvg/resvg-js'
import { readFile, mkdir, writeFile } from 'node:fs/promises'
import { execFileSync } from 'node:child_process'
import { resolve } from 'node:path'

const svg = await readFile('resources/icon/Folio.svg', 'utf8')
function png(size) {
  return new Resvg(svg, { fitTo: { mode: 'width', value: size } }).render().asPng()
}

// ICO supports PNG payloads. Supply the actual display sizes so Explorer and
// the taskbar have a sharp icon even when fractional scaling is enabled.
function ico() {
  const sizes = [16, 20, 24, 32, 40, 48, 64, 128, 256]
  const header = Buffer.alloc(6 + sizes.length * 16)
  header.writeUInt16LE(1, 2)
  header.writeUInt16LE(sizes.length, 4)
  let offset = header.length
  const images = sizes.map((size, index) => {
    const data = png(size)
    const p = 6 + index * 16
    header[p] = header[p + 1] = size % 256
    header.writeUInt16LE(1, p + 4)
    header.writeUInt16LE(32, p + 6)
    header.writeUInt32LE(data.length, p + 8)
    header.writeUInt32LE(offset, p + 12)
    offset += data.length
    return data
  })
  return Buffer.concat([header, ...images])
}

await mkdir('dist', { recursive: true })
if (process.platform === 'win32') {
  await writeFile('dist/Folio.ico', ico())
} else if (process.platform === 'linux') {
  await writeFile('dist/Folio.png', png(512))
} else if (process.platform === 'darwin') {
  const dir = 'dist/Folio.iconset'
  await mkdir(dir, { recursive: true })
  for (const size of [16, 32, 128, 256, 512]) {
    for (const factor of [1, 2]) {
      await writeFile(
        dir + '/icon_' + size + 'x' + size + (factor === 2 ? '@2x' : '') + '.png',
        png(size * factor),
      )
    }
  }
  execFileSync('/usr/bin/iconutil', ['-c', 'icns', '-o', resolve('dist/Folio.icns'), resolve(dir)])
}
