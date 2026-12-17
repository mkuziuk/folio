import { copyFile, mkdir } from 'node:fs/promises'
import { join } from 'node:path'

const dir = process.argv[2] || 'dist/native'
await mkdir(dir, { recursive: true })
await copyFile('src/native/recognize.cjs', join(dir, 'recognize.cjs'))
await copyFile(
  'node_modules/tesseract.js-core/tesseract-core-simd-lstm.wasm.js',
  join(dir, 'tesseract-core.cjs'),
)
for (const language of ['eng', 'rus']) {
  const file = language + '.traineddata.gz'
  await copyFile(
    join('node_modules/@tesseract.js-data', language, '4.0.0_best_int', file),
    join(dir, file),
  )
}
