import { Resvg } from '@resvg/resvg-js'
import { readFile, writeFile } from 'node:fs/promises'

// The original Rest artwork is square. Only app launchers need the outer
// padding and shadow. The small in-app tile keeps the same corner curve.
const art = await readFile(new URL('../resources/icon/Rest.png', import.meta.url), 'base64')
const mask = await readFile(new URL('../resources/icon/rest-mask.svg', import.meta.url), 'utf8')
const rest = mask.match(/<path d="([^"]+)"/)[1]
const shape =
  'M50 0C73.5 0 83.1-.4 91.14 6.55C100.1 14.08 100 25.49 100 50C100 74.51 100.1 85.92 91.14 93.45C83.1 100.4 73.5 100 50 100C26.5 100 16.9 100.4 8.86 93.45C-.1 85.92 0 74.51 0 50C0 25.49-.1 14.08 8.86 6.55C16.9-.4 26.5 0 50 0Z'

export function darkIconPng(size) {
  return iconPng(size, true, true)
}

export function iconPng(size, padded = true, dark = false) {
  const box = padded ? '-12.136 -12.136 124.272 124.272' : '0 0 100 100'
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${size}" height="${size}" viewBox="${box}">
    <defs>
      <clipPath id="tile"><path d="${shape}"/></clipPath>
      <clipPath id="rest"><path transform="scale(${100 / 1278}) translate(12 12)" d="${rest}"/></clipPath>
      <linearGradient id="night" x2="0" y2="1">
        <stop stop-color="#424344"/><stop offset="1" stop-color="#1b1b1c"/>
      </linearGradient>
      <filter id="shadow" x="-20%" y="-20%" width="140%" height="140%"><feGaussianBlur stdDeviation="1.8"/></filter>
    </defs>
    ${padded ? `<path d="${shape}" transform="translate(0 1.65)" fill="#1b1525" opacity=".23" filter="url(#shadow)"/>` : ''}
    ${dark ? `<path d="${shape}" fill="url(#night)" stroke="#525253" stroke-width=".45"/>` : ''}
    <image width="100" height="100" clip-path="url(#${dark ? 'rest' : 'tile'})" href="data:image/png;base64,${art}"/>
  </svg>`
  return new Resvg(svg, { font: { loadSystemFonts: false } }).render().asPng()
}

// Run `node scripts/icon-art.mjs` after replacing the source artwork.
if (import.meta.main) await writeFile('resources/icon/Rillo.png', iconPng(256, false))
