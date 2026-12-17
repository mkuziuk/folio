import { execFileSync } from 'node:child_process'
import { mkdir, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { PDFDocument, PDFName, PDFString, StandardFonts, rgb } from 'pdf-lib'
import { Resvg } from '@resvg/resvg-js'
import { strToU8, zipSync } from 'fflate'

function diagram(number = 1) {
  const svg = `<svg width="1000" height="1320" viewBox="0 0 1000 1320" xmlns="http://www.w3.org/2000/svg">
  <rect fill="#fffdf3" width="1000" height="1320"/>
  <rect x="54" y="52" stroke="#1b4142" fill="none" stroke-width="3" width="892" height="1216"/>
  <g font-family="Helvetica" text-anchor="middle" fill="#1b4142">
    <text x="500" y="177" font-size="29" letter-spacing="3">M A R I N E   S U R V E Y   /   ${number}</text>
    <text x="500" y="316" font-family="Georgia" font-size="76">The tide markers</text>
    <path d="M170 660 H820" fill="none" stroke-width="16" stroke="#4b8f94"/>
    <path d="M300 660 V473 M500 660 V536 M700 660 V415" stroke="#223f49" stroke-width="12"/>
    <circle cx="300" cy="456" r="52" fill="#ea702e"/>
    <circle cx="500" cy="519" r="52" fill="#ea702e"/>
    <circle cx="700" cy="399" r="52" fill="#ea702e"/>
    <text x="500" y="794" font-size="45" font-weight="bold">Survey station Delta</text>
    <text x="500" y="877" font-size="37">Nine gulls rested at the inlet.</text>
    <text x="500" y="938" font-size="37">One cormorant dived for fish.</text>
    <text x="500" y="1150" font-size="31">FIGURE 03</text>
  </g></svg>`
  return new Resvg(svg).render().asPng()
}

export async function makePdf(path: string, large = false, labeled = false) {
  const pdf = await PDFDocument.create()
  pdf.setTitle(large ? 'Atlas of Tides' : 'Harbor Almanac')
  pdf.setAuthor('Ada West')
  pdf.setCreationDate(new Date('2020-05-01'))
  pdf.setModificationDate(new Date('2020-05-01'))
  const serif = await pdf.embedFont(StandardFonts.TimesRoman)
  const sans = await pdf.embedFont(StandardFonts.Helvetica)
  const photo = await pdf.embedPng(diagram())
  const ink = rgb(0.07, 0.22, 0.24)
  const accent = rgb(0.76, 0.27, 0.12)
  const chapters = [
    [
      'Harbor Almanac',
      'This record describes a spring expedition near the coast.',
      'The crew studied sea birds and tidal pools.',
      'The first evening was cold and windless.',
    ],
    [
      'South jetty',
      'At sunrise Mira fastened a turquoise pennant to the gate.',
      'Her log recorded exactly seventeen seals near the jetty.',
      'A keeper collected the pennant at dusk.',
    ],
    ['The tide markers'],
    [
      'An evening crossing',
      'The lighthouse keeper lit an amber lamp at 8:09 pm.',
      'The crew crossed the channel in a boat called Petrel.',
    ],
    [
      'The return',
      'The survey ended on the seventh day.',
      'All members returned with their field notes.',
    ],
  ]
  const pages = chapters.map((lines, i) => {
    const sheet = pdf.addPage(i === 3 ? [725, 505] : [500, 660])
    if (i === 2) {
      sheet.drawImage(photo, { x: 0, y: 0, width: 500, height: 660 })
      return sheet
    }
    const height = sheet.getHeight()
    sheet.drawText('COASTAL FIELD NOTES     /     2020', {
      font: sans,
      x: 48,
      y: height - 66,
      size: 10,
      color: accent,
    })
    sheet.drawLine({
      start: { x: 48, y: height - 87 },
      end: { x: sheet.getWidth() - 48, y: height - 87 },
      color: ink,
      thickness: 0.8,
    })
    sheet.drawText(lines[0], { font: serif, x: 48, y: height - 165, size: 35, color: ink })
    for (const [j, l] of lines.slice(1).entries())
      sheet.drawText(l, { font: serif, x: 48, y: height - 223 - 25 * j, size: 15, color: ink })
    if (i === 0) {
      sheet.drawCircle({ x: 358, y: 201, size: 46, color: accent })
      for (let j = 0; j < 7; j++)
        sheet.drawLine({
          start: { x: 48, y: 181 - 13 * j },
          end: { x: 452, y: 181 - 13 * j },
          thickness: 6 - j * 0.68,
          color: ink,
        })
    }
    sheet.drawText('ADA WEST', { x: 48, y: 46, font: sans, size: 9, color: ink })
    sheet.drawText(labeled ? ['i', 'ii', '1', '2', '3'][i] : String(i + 1), {
      x: sheet.getWidth() - 55,
      y: 46,
      font: sans,
      size: 9,
      color: ink,
    })
    return sheet
  })
  const annotation = pdf.context.obj({
    Type: 'Annot',
    Subtype: 'Link',
    Rect: [48, 475, 315, 530],
    Border: [0, 0, 0],
    Dest: [pages[1].ref, 'Fit'],
  })
  pages[0].node.addAnnot(pdf.context.register(annotation))
  const root = pdf.context.nextRef()
  const items = pages.map(() => pdf.context.nextRef())
  for (const [i, sheet] of pages.entries()) {
    pdf.context.assign(
      items[i],
      pdf.context.obj({
        Title: PDFString.of(chapters[i][0]),
        Parent: root,
        Dest: [sheet.ref, 'Fit'],
        Prev: items[i - 1],
        Next: items[i + 1],
      }),
    )
  }
  pdf.context.assign(
    root,
    pdf.context.obj({ Type: 'Outlines', First: items[0], Last: items.at(-1), Count: pages.length }),
  )
  pdf.catalog.set(PDFName.of('Outlines'), root)
  if (labeled)
    pdf.catalog.set(
      PDFName.of('PageLabels'),
      pdf.context.obj({ Nums: [0, { S: 'r' }, 2, { S: 'D', St: 1 }] }),
    )
  if (large) {
    // A real unreferenced stream makes this a large, valid range-request fixture.
    pdf.context.register(pdf.context.stream(new Uint8Array(17 * 1024 * 1024)))
  }
  await writeFile(path, await pdf.save({ useObjectStreams: false }))
  return path
}

export async function otherFormats(dir: string) {
  await mkdir(dir, { recursive: true })
  const files: Record<string, string> = {}
  async function save(name: string, data: string | Uint8Array) {
    files[name] = join(dir, name)
    await writeFile(files[name], data)
  }
  const fb2 = `<?xml version="1.0" encoding="utf-8"?>
  <FictionBook xmlns="http://www.gribuser.ru/xml/fictionbook/2.0" xmlns:l="http://www.w3.org/1999/xlink">
   <description><title-info><genre>travel</genre><author><first-name>Полина</first-name><last-name>Белова</last-name></author><book-title>Тихий берег</book-title><lang>ru</lang></title-info></description>
   <body><section id="ch1"><title><p>Глава первая</p></title><p>На берегу стоял маяк. Утром не было ветра.</p><p>Рыбак привязал лодку к пристани.</p></section>
   <section id="ch2"><title><p>Возвращение</p></title><p>К вечеру они вернулись домой.</p></section></body></FictionBook>`
  await save('Shore.fb2', fb2)
  await save(
    'Bay.fb2.zip',
    zipSync({ 'book.fb2': strToU8(fb2.replace('Тихий берег', 'Тихая бухта')) }),
  )
  await save(
    'Mariner.txt',
    'Chapter 1\n\nWest wind in the morning.\n\nA red fox on the dune.\n\nChapter 2\n\nThe wind returned at night.',
  )
  await save(
    'Bookmarks.md',
    '# Evening Song\n\nA *small* boat near the **harbor**.\n\n## Prelude\n\nThe charts were safe.\n\n- Compass\n- Notebook\n',
  )
  await save(
    'Field.html',
    '<!doctype html><html><head><title>Field Notes</title><meta name="author" content="Ada West"><script>document.body.innerText="malformed"</script><style>body{display:none}</style></head><body><h1>Field Notes</h1><p>Twelve stars in a clear sky.</p><img src="https://invalid.invalid/remote.png"><iframe src="https://invalid.invalid/"></iframe><a href="javascript:alert(123)">Link</a></body></html>',
  )
  await save('Card.png', diagram())
  await save('Other.png', diagram(2))
  await save(
    'Volume.cbz',
    zipSync({
      'Star/2.png': diagram(2),
      'Star/10.png': diagram(10),
      'Star/1.png': diagram(),
      'Star/notes.txt': strToU8('A note'),
    }),
  )
  files['Seven.cb7'] = join(dir, 'Seven.cb7')
  execFileSync(
    '/usr/bin/tar',
    ['--format=7zip', '-cf', files['Seven.cb7'], '-C', dir, 'Card.png', 'Other.png'],
    { env: { ...process.env, COPYFILE_DISABLE: '1' } },
  )
  files['Archive.cbt'] = join(dir, 'Archive.cbt')
  execFileSync('/usr/bin/tar', ['-cf', files['Archive.cbt'], '-C', dir, 'Card.png', 'Other.png'], {
    env: { ...process.env, COPYFILE_DISABLE: '1' },
  })
  for (const format of ['docx', 'rtf', 'doc', 'odt']) {
    const name = 'Mariner.' + format
    files[name] = join(dir, name)
    execFileSync('/usr/bin/textutil', [
      '-convert',
      format,
      '-output',
      files[name],
      files['Mariner.txt'],
    ])
  }
  return files
}

export async function compressedBooks(dir: string) {
  const { palmFixture, tcrFixture } = await import('./legacy')
  await mkdir(dir, { recursive: true })
  const save = (name: string, data: Uint8Array) => writeFile(join(dir, name), data)
  await Promise.all([
    save('Light.pdb', palmFixture('Chapter One\rA red fox on the dune.')),
    save('Small.tcr', tcrFixture()),
    save(
      'Wind.txtz',
      zipSync({
        'Wind.txt': strToU8('A red fox in the wind.'),
        'metadata.opf': strToU8(
          '<package xmlns:dc="http://purl.org/dc/elements/1.1/"><metadata><dc:title>West Wind</dc:title><dc:creator>Max Rose</dc:creator></metadata></package>',
        ),
      }),
    ),
    save(
      'Plates.htmlz',
      zipSync({
        'index.html': strToU8(
          '<html><title>Seabirds</title><body><h1>Introduction</h1><a href="part/second.html#figure">See the diagram</a></body></html>',
        ),
        'part/second.html': strToU8(
          '<h2 id="figure">The three markers</h2><img src="../art/marker%20diagram.png"><p>Good for navigation.</p>',
        ),
        'art/marker diagram.png': diagram(),
      }),
    ),
    save(
      'Collection.zip',
      zipSync({
        'Library/Poem.md': strToU8('# The clouds\n\nHeavy rain on the shore.'),
        'Library/Book.epub': await import('node:fs/promises').then((fs) =>
          fs.readFile('resources/shelf/walden.epub'),
        ),
        '__MACOSX/._Test.epub': strToU8('Sidecar'),
      }),
    ),
  ])
}

export function replicaBook(pdf: Uint8Array, protectedBook = false) {
  const payload = Buffer.alloc(20 + pdf.length)
  payload.write('%MOP')
  payload.writeUInt32BE(1, 4)
  payload.writeUInt32BE(1, 8)
  payload.writeUInt32BE(20, 12)
  payload.writeUInt32BE(pdf.length, 16)
  payload.set(pdf, 20)
  const records = Math.ceil(payload.length / 4096)
  const first = 80 + (records + 1) * 8
  const head = Buffer.alloc(first + 248)
  head.write('Harbor Report')
  head.write('BOOKMOBI', 60)
  head.writeUInt16BE(records + 1, 76)
  head.writeUInt32BE(first, 78)
  for (let n = 0; n < records; n++) head.writeUInt32BE(first + 248 + n * 4096, 86 + n * 8)
  head.writeUInt16BE(1, first)
  head.writeUInt32BE(payload.length, first + 4)
  head.writeUInt16BE(records, first + 8)
  head.writeUInt16BE(4096, first + 10)
  head.writeUInt16BE(Number(protectedBook), first + 12)
  head.write('MOBI', first + 16)
  head.writeUInt32BE(232, first + 20)
  return Buffer.concat([head, payload])
}

export function plateBook() {
  const pages = ['second', 'first', 'last']
  return zipSync({
    mimetype: strToU8('application/epub+zip'),
    'META-INF/container.xml': strToU8(
      `<?xml version="1.0"?><container version="1.0" xmlns="urn:oasis:names:tc:opendocument:xmlns:container"><rootfiles><rootfile full-path="Book/content.opf" media-type="application/oebps-package+xml"/></rootfiles></container>`,
    ),
    'Book/content.opf':
      strToU8(`<?xml version="1.0"?><package xmlns="http://www.idpf.org/2007/opf" version="3.0" unique-identifier="id">
      <metadata xmlns:dc="http://purl.org/dc/elements/1.1/">
        <dc:identifier id="id">urn:folio:plates</dc:identifier>
        <dc:title>Three plates</dc:title>
        <dc:language>en</dc:language>
        <meta property="rendition:layout">pre-paginated</meta>
      </metadata>
      <manifest>
        ${pages.map((page, i) => `<item id="${page}" href="pages/${page}.xhtml" media-type="application/xhtml+xml"/><item id="img-${page}" href="${page}.png" media-type="image/png" ${i === 0 ? 'properties="cover-image"' : ''}/>`).join('')}
        <item id="toc" properties="nav" href="toc.xhtml" media-type="application/xhtml+xml"/>
      </manifest>
      <spine>${pages.map((page) => `<itemref idref="${page}"/>`).join('')}</spine>
    </package>`),
    'Book/toc.xhtml': strToU8(
      `<html xmlns="http://www.w3.org/1999/xhtml" xmlns:epub="http://www.idpf.org/2007/ops"><body><nav epub:type="toc"><ol><li><a href="pages/second.xhtml">The inlet</a></li><li><a href="pages/last.xhtml">The rocks</a></li></ol></nav></body></html>`,
    ),
    ...Object.fromEntries(
      pages.flatMap((page, i) => [
        [
          'Book/pages/' + page + '.xhtml',
          strToU8(
            `<html xmlns="http://www.w3.org/1999/xhtml"><body><img alt="Survey" src="../${page}.png"/></body></html>`,
          ),
        ],
        ['Book/' + page + '.png', diagram(i + 1)],
      ]),
    ),
  })
}

export function fictionBookPackage() {
  return zipSync({
    '[Content_Types].xml': strToU8(
      '<Types><Override PartName="/book/inner.xml" ContentType="application/fb3-body+xml"/><Default Extension="png" ContentType="image/png"/></Types>',
    ),
    '_rels/.rels': strToU8(
      '<Relationships><Relationship Id="rel1" Type="urn:/Book" Target="book/description.xml"/><Relationship Id="rel2" Type="urn:/thumbnail" Target="Pictures/FIG.PNG"/></Relationships>',
    ),
    'book/description.xml': strToU8(
      '<fb3-description><title><main>По реке</main></title><fb3-relations><subject link="author"><title><main>Ирина Северова</main></title></subject></fb3-relations><lang>ru</lang></fb3-description>',
    ),
    'book/inner.xml': strToU8(`<fb3-body xmlns="http://www.fictionbook.org/FictionBook3/body">
      <section><title><p>Белая ночь</p></title><p>Мы остановились у реки.<note href="a">1</note></p>
      <img src="diagram"/><img src="remote"/></section><section><title><p>Утро</p></title>
      <p>Первые лодки вышли на рассвете.</p></section>
      <notes><notebody id="a"><p>Возле старого моста.</p></notebody></notes>
    </fb3-body>`),
    'book/_rels/inner.xml.rels': strToU8(
      '<Relationships><Relationship Id="diagram" Type="urn:/image" Target="../pictures/fig.png"/><Relationship Id="remote" Type="urn:/image" Target="https://invalid.invalid/never.png" TargetMode="External"/></Relationships>',
    ),
    'pictures/fig.png': diagram(),
  })
}

// A small RAR 4 archive containing two uncompressed pages. Build it in memory
// so the test needs neither a proprietary archiver nor a downloaded comic.
export async function comicBooks(dir: string) {
  const { crc32 } = await import('node:zlib')
  const info = strToU8(
    '<ComicInfo><Title>The Chart Room</Title><Series>Sketchbook</Series><Number>8</Number><Writer>Ada West</Writer><Pages><Page Image="0" Type="FrontCover" Bookmark="Cover"/><Page Image="1" Bookmark="Tide markers"/></Pages></ComicInfo>',
  )
  const files = { 'Episode/1.png': diagram(), 'Episode/2.png': diagram(2), 'ComicInfo.xml': info }
  function block(type: number, flags: number, data: Buffer) {
    const header = Buffer.alloc(7 + data.length)
    header.writeUInt8(type, 2)
    header.writeUInt16LE(flags, 3)
    header.writeUInt16LE(header.length, 5)
    data.copy(header, 7)
    header.writeUInt16LE(crc32(header.subarray(2)) & 65535, 0)
    return header
  }
  const archive: Uint8Array[] = [
    Buffer.from('526172211a0700', 'hex'),
    block(0x73, 0, Buffer.alloc(6)),
  ]
  for (const [name, bytes] of Object.entries(files)) {
    const header = Buffer.alloc(25 + name.length)
    header.writeUInt32LE(bytes.length)
    header.writeUInt32LE(bytes.length, 4)
    header[8] = 3
    header.writeUInt32LE(crc32(bytes), 9)
    header.writeUInt32LE(0x54210000, 13)
    header[17] = 20
    header[18] = 0x30
    header.writeUInt16LE(name.length, 19)
    header.writeUInt32LE(0o100644, 21)
    header.write(name, 25)
    archive.push(block(0x74, 0x8000, header), bytes)
  }
  archive.push(block(0x7b, 0, Buffer.alloc(0)))
  const rar = join(dir, 'Cards.cbr'),
    zip = join(dir, 'Maps.cbz')
  await writeFile(rar, Buffer.concat(archive))
  await writeFile(zip, zipSync(files))
  return { rar, zip }
}
