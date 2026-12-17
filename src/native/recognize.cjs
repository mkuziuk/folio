// Windows and Linux use a local WebAssembly worker. Keep the same line-based
// request/response protocol as the Vision helper, with no network or disk cache.
const { readFileSync } = require('node:fs')
const { join } = require('node:path')
const { createInterface } = require('node:readline')
const { gunzipSync } = require('node:zlib')
const createTesseract = require('./tesseract-core.cjs')

function textLines(tsv) {
  const lines = []
  let width, height, line
  for (const row of tsv.split('\n')) {
    const columns = row.split('\t')
    const [left, top, w, h] = columns.slice(6, 10).map(Number)
    if (columns[0] === '1') {
      width = w
      height = h
    } else if (columns[0] === '4' && width > 0 && height > 0) {
      line = {
        text: '',
        box: { x: left / width, y: top / height, w: w / width, h: h / height },
      }
      lines.push(line)
    } else if (columns[0] === '5' && line) {
      const word = columns[11]?.trim()
      if (word) line.text += (line.text ? ' ' : '') + word
    }
  }
  return lines.filter((item) => item.text && item.box.w > 0 && item.box.h > 0)
}

async function start() {
  const t = await createTesseract({ print: () => {}, printErr: () => {} })
  const languages = ['eng', 'rus']
  for (const language of languages) {
    const name = language + '.traineddata'
    t.FS.writeFile(name, gunzipSync(readFileSync(join(__dirname, name + '.gz'))))
  }
  const api = new t.TessBaseAPI()
  if (api.Init(null, languages.join('+'), 1, null) !== 0) throw new Error('Cannot initialize OCR')
  api.SetVariable('tessedit_pageseg_mode', '3')
  for await (const input of createInterface({ input: process.stdin })) {
    try {
      t.FS.writeFile('/input', Buffer.from(input, 'base64'))
      if (api.SetImageFile(1, 0) !== 0 || api.Recognize(null) < 0) throw new Error('Invalid image')
      const lines = textLines(api.GetTSVText(0))
      process.stdout.write(JSON.stringify({ lines }) + '\n')
    } catch {
      process.stdout.write('{"failed":true}\n')
    } finally {
      api.Clear()
      t.FS.unlink('/input')
    }
  }
  api.End()
  t.destroy(api)
}
void start()
