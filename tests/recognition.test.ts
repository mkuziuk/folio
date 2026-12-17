import { it, expect } from 'vitest'
import { Resvg } from '@resvg/resvg-js'
import { execFileSync } from 'node:child_process'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { Recognition } from '../src/main/recognition'

it('recognizes printed pages in order offline and returns relative text bounds', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'folio ocr-'))
  const engine = new Recognition(join(dir, 'recognize.cjs'))
  try {
    execFileSync(process.execPath, ['scripts/ocr.mjs', dir])
    const page = (text: string) => {
      const img = new Resvg(
        '<svg xmlns="http://www.w3.org/2000/svg" width="1000" height="250">' +
          '<rect width="1000" height="250" fill="white"/>' +
          '<text x="50" y="130" font-family="Liberation Sans" font-size="54">' +
          text +
          '</text></svg>',
        {
          font: {
            loadSystemFonts: false,
            fontFiles: ['node_modules/pdfjs-dist/standard_fonts/LiberationSans-Regular.ttf'],
          },
        },
      )
      return 'data:image/png;base64,' + img.render().asPng().toString('base64')
    }
    const [one, two] = await Promise.all(
      ['Folio reads a printed page.', 'Chapter number two.'].map((text) =>
        engine.recognize(page(text), () => {}),
      ),
    )
    expect(one[0].text).toContain('printed page')
    expect(two[0].text).toContain('Chapter number two')
    for (const { box } of [...one, ...two]) {
      expect(box.x).toBeGreaterThan(0)
      expect(box.y).toBeGreaterThan(0)
      expect(box.w).toBeGreaterThan(0)
      expect(box.h).toBeGreaterThan(0)
      expect(box.x + box.w).toBeLessThanOrEqual(1)
      expect(box.y + box.h).toBeLessThanOrEqual(1)
    }
  } finally {
    engine.close()
    await rm(dir, { recursive: true, force: true, maxRetries: 3 })
  }
}, 30000)
