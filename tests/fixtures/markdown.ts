import { mkdir, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { Resvg } from '@resvg/resvg-js'

export const harborJournal = [
  '---',
  'title: An Atlas of Tides',
  'author: [Ada West, Mira Woods]',
  'lang: en',
  '---',
  '',
  '# An Atlas of Tides',
  '',
  'A tide table is a map of the hours. At the end of the pier, we kept a ledger of every change in the water.[^datum]',
  '',
  '## Measuring the shore',
  '',
  'The **height of the tide** is measured against a fixed point. Compare the [field sketch](#the-field-sketch) with our morning readings.',
  '',
  '| Station | Time | Level |',
  '| :--- | :---: | ---: |',
  '| North pier | 06:12 | 2.4 m |',
  '| Barrow quay | 08:04 | 1.8 m |',
  '',
  'For each pair of measurements we used $h = (a + b)/2$.',
  '',
  '```typescript',
  'function meanTide(a: number, b: number) {',
  '  return (a + b) / 2',
  '}',
  '```',
  '',
  '- [x] Record the high-water mark',
  '- [ ] Check the ebb at dusk',
  '',
  '## The field sketch',
  '',
  '![The path to the beacon](images/shores%20and%20seas.png)',
  '',
  '> The beacon appeared above the waves in the first light of dawn.',
  '',
  '### Equations',
  '',
  '$$',
  'y = \\frac{a+b}{2} + \\sqrt{c}',
  '$$',
  '',
  '## A second reading',
  '',
  'Monday was overcast. Tuesday the wind changed.',
  '',
  '![Another chart][station]',
  '',
  '[station]: images/second.png',
  '',
  '![[images/third.png|The last sketch]]',
  '',
  '[^datum]: The datum here is the low-water mark on a stone at the end of the pier.',
].join('\n')

export async function makeNotes(folder: string) {
  const paths = join(folder, 'images')
  await mkdir(paths, { recursive: true })
  const md = join(folder, 'original-journal.md')
  await writeFile(md, harborJournal)
  for (const [index, name] of ['shores and seas.png', 'second.png', 'third.png'].entries()) {
    const src = `<svg width="1000" height="575" viewBox="0 0 1000 575" xmlns="http://www.w3.org/2000/svg">
      <rect width="1000" height="575" fill="#efe9d2"/>
      <circle cx="744" cy="169" r="95" fill="#dd6b40"/>
      <path d="M0 315 Q320 180 560 302 T1000 302 V575 H0Z" fill="#9ababc"/>
      <path d="M0 382 Q240 257 580 369 T1000 347 V575 H0Z" fill="#45767b"/>
      <path d="M0 468 Q300 351 660 463 T1000 425 V575 H0Z" fill="#294750"/>
      <g transform="translate(${210 + index * 130} 68)">
        <path d="M-50 337 L-26 72 H26 L50 337 Z" fill="#fffbed" stroke="#203845" stroke-width="5"/>
        <path d="M-42 242 H42 L38 188 H-38Z" fill="#bd512e"/>
        <rect x="-32" y="23" width="64" height="46" fill="#ecbd6c" stroke="#203845" stroke-width="8"/>
        <path d="M-53 22 L0 -18 L53 22Z M-62 65 H62 V80 H-62Z M-82 335 H82 V363 H-82Z" fill="#203845"/>
      </g>
    </svg>`
    await writeFile(join(paths, name), new Resvg(src).render().asPng())
  }
  return md
}
