import { describe, it, expect } from 'vitest'
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { unzipSync } from 'fflate'
import { markdownImages, parseMarkdown } from '../src/shared/markdown'
import { packMarkdown } from '../src/main/markdown'
import { identify } from '../src/shared/model'

describe('Markdown resources', () => {
  it('recognizes alternative Markdown extensions without executing their contents', () => {
    for (const extension of ['MD', 'mdown', 'markdown', 'mdtext', 'mkd', 'rmd', 'qmd'])
      expect(identify('file.' + extension)).toBe('markdown')
    expect(
      parseMarkdown('---\ntitle: Notebook\n---\n\n# Notes').children.map((n) => n.type),
    ).toEqual(['yaml', 'heading'])
  })
  it('only treats actual images as illustration references', () => {
    const input = [
      '![One](diagram.png) and ![[cutaway.jpg|300]] and ![[file with spaces.svg|An illustration]]',
      '![Two][Ref]',
      '[ref]: ./drawings/vector.svg',
      '[unused]: ./ignored.jpg',
      '<img alt="Three" src="A&amp;B.png">',
      '`![sample](literal.png)` and `![[sample.jpg]]`',
      '```md\n![example](example.jpg)\n```',
    ].join('\n\n')
    expect([...markdownImages(input)].sort()).toEqual([
      './drawings/vector.svg',
      'A&B.png',
      'cutaway.jpg',
      'diagram.png',
      'file with spaces.svg',
    ])
  })
  it('packs just the required tree and deduplicates standalone and folder imports', async () => {
    const root = await mkdtemp(join(tmpdir(), 'rillo-markdown-'))
    try {
      const base = join(root, 'Personal', 'Journal')
      const img = join(base, 'charts', 'moon.png')
      const file = join(base, 'paper.md')
      await mkdir(join(base, 'charts'), { recursive: true })
      await writeFile(file, '# Tides\n\n![Moon](charts/moon.png)')
      await writeFile(img, 'asset')
      const pack = async (name: string, scope?: string) => {
        const output = join(root, name)
        const usedImages = new Set<string>()
        expect(await packMarkdown(file, file, output, { root: scope, usedImages })).toBe(true)
        expect([...usedImages]).toContain(img)
        return readFile(output)
      }
      const direct = await pack('single')
      expect(await pack('folder', root)).toEqual(direct)
      await writeFile(join(root, 'Personal', 'sea.jpg'), 'sea')
      await writeFile(file, '![Moon](charts/moon.png)\n\n![Sea](../sea.jpg)')
      expect(Object.keys(unzipSync(await pack('relative', root))).sort()).toEqual([
        'Journal/charts/moon.png',
        'Journal/index.md',
        'sea.jpg',
      ])
      expect(Object.keys(unzipSync(await pack('isolated'))).sort()).toEqual([
        'charts/moon.png',
        'index.md',
      ])
    } finally {
      await rm(root, { force: true, recursive: true })
    }
  })
})
