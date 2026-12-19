import { strFromU8, strToU8, unzipSync, zipSync, type Zippable } from 'fflate'

// A deterministic, reflowable EPUB with real spine links. Keep the text varied
// so loading many chapters exercises both layout and decompression.
export function longEpub(
  title: string,
  count: number,
  paragraphs: number,
  pictures: boolean | 'large' | Uint8Array = false,
) {
  const chapters = Array.from({ length: count }, (_, i) => i + 1)
  const files: Zippable = {}
  const maps: Zippable = {}
  const large = pictures === 'large'
  const png = pictures instanceof Uint8Array
  const extension = png ? '.png' : '.svg'
  const media = png ? 'image/png' : 'image/svg+xml'
  const nouns =
    'channel lighthouse headland headwind archipelago water cove beach wharf passage inlet harbor'.split(
      ' ',
    )
  const adjectives =
    'distant lower quiet northern rocky sheltered southern narrow coastal inner hidden western'.split(
      ' ',
    )
  let seed = 1933
  const next = (words: string[]) => words[(seed = (seed * 16807) % 2147483647) % words.length]
  for (const n of chapters) {
    const size = large ? ' width="360" height="180"' : ''
    const figure = pictures
      ? `<figure><img${size} alt="Soundings ${n}" src="../maps/${n}${extension}"/></figure>`
      : ''
    if (png) {
      maps['Book/maps/' + n + extension] = [pictures, { level: 0 }]
    } else if (pictures) {
      // Store large illustrations uncompressed, as in media-heavy textbooks.
      const description = large ? '<desc>' + 'Sounding. '.repeat(65536) + '</desc>' : ''
      const chart = strToU8(
        '<svg width="360" height="180" xmlns="http://www.w3.org/2000/svg">' +
          description +
          '<rect fill="#ddd" width="360" height="180"/><text x="50" y="90">Chart ' +
          n +
          '</text></svg>',
      )
      maps['Book/maps/' + n + '.svg'] = large ? [chart, { level: 0 }] : chart
    }
    const text = Array.from(
      { length: paragraphs },
      (_, i) =>
        '<p>At the ' +
        next(adjectives) +
        ' ' +
        next(nouns) +
        ' we took a sounding and waited while <em>the tide</em> rose. The logbook records a ' +
        next(adjectives) +
        ' ' +
        next(nouns) +
        ' near the ' +
        next(nouns) +
        '. The last reading at station ' +
        n +
        ' was ' +
        (3 * i + n) +
        ' fathoms. We had brought the chart, but the ' +
        next(adjectives) +
        ' ' +
        next(nouns) +
        ' was unfamiliar.</p>',
    ).join('\n')
    files['Book/pages/' + n + '.xhtml'] = strToU8(
      '<html xmlns="http://www.w3.org/1999/xhtml"><head><title>Station ' +
        n +
        '</title></head><body>' +
        '<h2 id="start">Station ' +
        n +
        '</h2><p>Log entry ' +
        n +
        '. <a href="' +
        (n === 1 ? count : 1) +
        '.xhtml#start">' +
        (n === 1 ? 'Final station' : 'First station') +
        '</a></p>' +
        figure +
        text +
        '<p>Closing observation ' +
        n +
        '.</p></body></html>',
    )
  }
  return zipSync({
    mimetype: [strToU8('application/epub+zip'), { level: 0 }],
    'META-INF/container.xml': strToU8(
      '<container version="1.0" xmlns="urn:oasis:names:tc:opendocument:xmlns:container"><rootfiles><rootfile full-path="Book/content.opf" media-type="application/oebps-package+xml"/></rootfiles></container>',
    ),
    'Book/content.opf': strToU8(
      '<package xmlns="http://www.idpf.org/2007/opf" version="3.0" unique-identifier="id"><metadata xmlns:dc="http://purl.org/dc/elements/1.1/"><dc:identifier id="id">urn:folio:survey</dc:identifier><dc:title>' +
        title +
        '</dc:title><dc:language>en</dc:language></metadata><manifest>' +
        chapters
          .map(
            (n) =>
              '<item id="s' +
              n +
              '" href="pages/' +
              n +
              '.xhtml" media-type="application/xhtml+xml"/>' +
              (pictures
                ? `<item id="i${n}" href="maps/${n}${extension}" media-type="${media}"/>`
                : ''),
          )
          .join('') +
        '<item id="toc" properties="nav" href="toc.xhtml" media-type="application/xhtml+xml"/></manifest><spine>' +
        chapters.map((n) => '<itemref idref="s' + n + '"/>').join('') +
        '</spine></package>',
    ),
    'Book/toc.xhtml': strToU8(
      '<html xmlns="http://www.w3.org/1999/xhtml" xmlns:epub="http://www.idpf.org/2007/ops"><body><nav epub:type="toc"><ol>' +
        chapters
          .map((n) => '<li><a href="pages/' + n + '.xhtml#start">Station ' + n + '</a></li>')
          .join('') +
        '</ol></nav></body></html>',
    ),
    ...files,
    ...maps,
  })
}

// Hundreds of little compressed JPEGs with no width/height, like the
// formulas in older textbooks. Include one repeated reference per section.
export function illustratedEpub(title: string, jpeg: Uint8Array<ArrayBuffer>) {
  const files = unzipSync(longEpub(title, 48, 2))
  const manifest: string[] = []
  for (let n = 1; n <= 48; n++) {
    const pictures: string[] = []
    for (let i = 1; i <= 12; i++) {
      const name = `f-${n}-${i}`
      files['Book/maps/' + name + '.jpg'] = jpeg
      manifest.push(`<item id="${name}" href="maps/${name}.jpg" media-type="image/jpeg"/>`)
      pictures.push(`<img src="../maps/${name}.jpg" alt="Expression ${n}.${i}"/>`)
    }
    const path = 'Book/pages/' + n + '.xhtml'
    files[path] = strToU8(
      strFromU8(files[path]).replace('</p>', '</p>' + pictures.join('') + pictures[0]),
    )
  }
  const opf = 'Book/content.opf'
  files[opf] = strToU8(
    strFromU8(files[opf]).replace('</manifest>', manifest.join('') + '</manifest>'),
  )
  return zipSync(files)
}
