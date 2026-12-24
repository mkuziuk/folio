import { describe, expect, it } from 'vitest'
import type { Book, Library } from '../src/shared/model'
import { defaultSettings, extensionOf, identify, titleFromName } from '../src/shared/model'
import {
  percent,
  reduceLibrary,
  reorderInScope,
  restoreSettings,
  sortBooks,
} from '../src/shared/library'
import { findInText, passageExcerpt } from '../src/renderer/reader/text'
import {
  bookPageLimits,
  chatPanelWidth,
  horizontalPosition,
  pageSwipe,
} from '../src/renderer/reader/viewer'

function book(id: string, properties: Partial<Book> = {}): Book {
  return {
    id,
    title: id,
    author: '',
    name: id + '.epub',
    format: 'ebook',
    extension: 'epub',
    folder: null,
    size: 4,
    added: 1,
    opened: 0,
    cover: 0,
    favorite: false,
    finished: false,
    ...properties,
  }
}
const books = [book('A'), book('B'), book('C')]
const library: Library = {
  books,
  folders: [{ id: 'desk', name: 'Desk', color: 'ocean' }],
  settings: defaultSettings,
}

describe('shelf', () => {
  it('moves a group without touching unselected books or changing their order', () => {
    const result = reduceLibrary(library, { type: 'move', ids: ['A', 'C'], folder: 'desk' })
    expect(result.books.map((b) => b.folder)).toEqual(['desk', null, 'desk'])
    expect(result.books[1]).toBe(books[1])
    expect(library.books.every((b) => b.folder === null)).toBe(true)
    const emptied = reduceLibrary(result, { type: 'deleteFolder', id: 'desk' })
    expect(emptied.folders).toEqual([])
    expect(emptied.books).toEqual(books)
    expect(() => reduceLibrary(emptied, { type: 'move', ids: ['B'], folder: 'desk' })).toThrow(
      'no longer exists',
    )
  })
  it('normalizes names and prevents ambiguous folders', () => {
    const add = (name: string) =>
      reduceLibrary(library, { type: 'folder', folder: { id: 'another', name, color: 'sage' } })
    expect(add('  For\nlater  ').folders[1].name).toBe('For later')
    expect(() => add(' dESk ')).toThrow('already')
    expect(() => add(' \t ')).toThrow('name')
  })
  it('reorders only visible slots in a folder and respects the original selection order', () => {
    const all = ['a', 'other1', 'b', 'c', 'other2', 'd'],
      visible = ['a', 'b', 'c', 'd']
    expect(reorderInScope(all, visible, ['d', 'b'], 'a', false)).toEqual([
      'b',
      'other1',
      'd',
      'a',
      'other2',
      'c',
    ])
    expect(reorderInScope(all, visible, ['a'], 'c', true)).toEqual([
      'b',
      'other1',
      'c',
      'a',
      'other2',
      'd',
    ])
    expect(reorderInScope(all, visible, ['b', 'a'], 'a', true)).toBe(all)
    expect(reorderInScope(all, visible, ['a'], 'missing', true)).toBe(all)
  })
  it('uses numeric sorting, preserves the manual order, and reports finished status', () => {
    const a = book('Volume 12', { opened: 9, finished: true }),
      b = book('Volume 3', {
        opened: 4,
        position: { page: 5, pages: 10, fraction: 0.4, chapter: 'Part I' },
      })
    const list = [a, b]
    expect(sortBooks(list, 'title')).toEqual([b, a])
    expect(sortBooks(list, 'recent')).toEqual([a, b])
    expect(sortBooks(list, 'progress')).toEqual([a, b])
    expect(sortBooks(list, 'manual')).toBe(list)
    expect(percent(a)).toBe('Finished')
    expect(percent(b)).toBe('40%')
  })
  it('keeps new reader defaults when loading a saved partial settings record', () => {
    expect(
      restoreSettings({
        appearance: 'dark',
        chat: { effort: 'max', model: 'test', speed: 'default' },
      }),
    ).toMatchObject({
      appearance: 'dark',
      reader: { mode: 'single', fontSize: 21, showChapterTitle: true },
      chatFontSize: 14,
      chat: { model: 'test', effort: 'max' },
    })
  })
  it('bounds chat type independently from book typography', () => {
    expect(restoreSettings({ chatFontSize: NaN }).chatFontSize).toBe(14)
    expect(restoreSettings({ chatFontSize: 3 }).chatFontSize).toBe(11)
    expect(restoreSettings({ chatFontSize: 16.8 }).chatFontSize).toBe(17)
    expect(restoreSettings({ chatFontSize: 100 }).chatFontSize).toBe(28)
  })
  it('discards the legacy spoiler setting without changing book search', () => {
    const legacy = { preventSpoilers: false, allowBookSearch: false }
    const restored = restoreSettings(legacy)
    expect(restored).not.toHaveProperty('preventSpoilers')
    expect(restored.allowBookSearch).toBe(false)
    const updated = reduceLibrary(library, { type: 'settings', settings: legacy })
    expect(updated.settings).toEqual(restored)
  })
  it('limits lookups to the visible spread unless this book allows spoilers', () => {
    const position = { page: 4, pages: 10, fraction: 0.4, chapter: '' }
    const reading = { position, spread: 2, chapters: [] }
    const result = reduceLibrary(library, {
      type: 'edit',
      ids: ['A'],
      changes: { preventSpoilers: false },
    })
    expect(bookPageLimits(result.books[0], reading)).toEqual({
      preventSpoilers: false,
      toPage: 5,
      limit: 10,
    })
    expect(bookPageLimits(result.books[1], reading)).toEqual({
      preventSpoilers: true,
      toPage: 5,
      limit: 5,
    })
  })
})

describe('book files and text search', () => {
  it.each([
    ['Volume.FB2.ZIP', 'ebook'],
    ['story.EpUb', 'ebook'],
    ['Kindle.Azw3', 'ebook'],
    ['essay.DOCX', 'word'],
    ['scan.DJV', 'djvu'],
    ['book.zip', 'zip'],
    ['plate.tiff', 'image'],
    ['part.CB7', 'comic'],
    ['paper.PDF', 'pdf'],
    ['HTML.txt', 'text'],
    ['novel.unknown', undefined],
  ])('recognizes %s', (name, kind) => expect(identify(name)).toBe(kind))
  it('handles multi-part extensions', () => {
    expect(extensionOf('One.FB2.Zip')).toBe('fb2.zip')
    expect(titleFromName('The_River.FB2.Zip')).toBe('The River')
  })
  it('searches literally with curly quotes, Unicode, and wrapped lines', () => {
    const text = 'The curator’s [note] said “Привет\n мир!” Next: C++?'
    const hits = Array.from(findInText(text, "curator's [note]"))
    expect(hits[0].match).toBe('curator’s [note]')
    expect(Array.from(findInText(text, 'привет мир'))[0].match).toBe('Привет\n мир')
    expect(Array.from(findInText(text, 'C++?'))).toHaveLength(1)
    expect(Array.from(findInText(text, '[.*]'))).toHaveLength(0)
    expect(Array.from(findInText(text, ' '))).toHaveLength(0)
    expect(Array.from(findInText('a'.repeat(1000), 'a'.repeat(513)))).toHaveLength(0)
  })
})

describe('search anchors in typeset text', () => {
  it('finds words across optional hyphens, wrapped lines, and ligatures', () => {
    const source = 'one\u00adtwo can-\n  dle “ma\u2060rine” oﬃce; cafe\u0301. 👋'
    for (const [query, original] of [
      ['onetwo', 'one\u00adtwo'],
      ['two', 'two'],
      ['one', 'one'],
      ['candle', 'can-\n  dle'],
      ['"marine"', '“ma\u2060rine”'],
      ['office', 'oﬃce'],
      ['café', 'cafe\u0301'],
      ['👋', '👋'],
    ]) {
      const [hit] = findInText(source, query)
      expect(hit.match).toBe(original)
      expect(source.slice(hit.span.start, hit.span.end)).toBe(original)
    }
  })
  it('keeps the original position for both sides of expanded or removed text', () => {
    const source = 'ﬀ\u00ad\u2060traces and ﬁgures'
    expect([...findInText(source, 'traces')][0]?.span).toEqual({ start: 3, end: 9 })
    expect([...findInText(source, 'figures')][0]?.match).toBe('ﬁgures')
    expect([...findInText('non‑fiction', 'non-fiction')]).toHaveLength(1)
  })
})

it('cuts search excerpts at paragraph and spoiler boundaries without losing the match', () => {
  const text = 'First section\nThe boat floats here. Next comes the secret.\nLast note'
  const start = text.indexOf('boat')
  const match = { start, end: start + 4 }
  const limit = text.indexOf(' Next')
  const excerpt = passageExcerpt(text, match)!
  expect(excerpt.text.slice(excerpt.match.start, excerpt.match.end)).toBe('boat')
  expect(passageExcerpt(text, match)?.text).toBe('The boat floats here. Next comes the secret.')
  expect(passageExcerpt(text, match, limit)?.text).toBe('The boat floats here.')
  expect(passageExcerpt(text, match, start + 2)).toBeUndefined()
  expect(passageExcerpt(text, match, text.length, true)?.text).toContain('First section')
})

describe('desktop layout', () => {
  it('normalizes saved scale and clamps changes independently of reading preferences', () => {
    for (const [value, expected] of [
      [undefined, 100],
      [NaN, 100],
      [0, 80],
      [107, 110],
      [999, 150],
    ] as const) {
      expect(restoreSettings({ appScale: value }).appScale).toBe(expected)
      const next = reduceLibrary(library, { type: 'settings', settings: { appScale: value } })
      expect(next.settings).toEqual({ ...defaultSettings, appScale: expected })
    }
  })
})

describe('reader gestures and layout', () => {
  it('keeps the PDF center, edges and reading column through a second page fit', () => {
    const position = (left: number, range: number) =>
      horizontalPosition({ scrollWidth: 910 + range, clientWidth: 910, scrollLeft: left })
    expect(position(0, 0)).toBe(0.5)
    expect(position(200, 399)).toBe(0.5)
    expect(position(0, 399)).toBe(0)
    expect(position(399, 399)).toBe(1)
    expect(position(1, 1)).toBe(1)
    expect(position(100, 400)).toBe(0.25)
    expect(position(-3, 399)).toBe(0)
    expect(position(402, 399)).toBe(1)
  })

  it('reserves one turn per swipe and ignores momentum after a pan', () => {
    const swipe = pageSwipe()
    expect(swipe(100, 0, true)).toBe('pan')
    expect(swipe(120, 45, false)).toBe('pan')
    expect(swipe(24, 240, false)).toBe(0)
    expect(swipe(32, 260, false)).toBe(1)
    expect(swipe(150, 280, true)).toBe(0)
    expect(swipe(-3, 300, true)).toBe(0)
    expect(swipe(-80, 320, false)).toBe(-1)
  })
  it('uses the entire window when requested and keeps the preferred split on larger screens', () => {
    expect(chatPanelWidth('full', 1900)).toBe(1900)
    expect(chatPanelWidth(1090, 770)).toBe(770)
    expect(chatPanelWidth(1090, 1600)).toBe(1090)
    expect(chatPanelWidth(-1, 980)).toBe(318)
    expect(chatPanelWidth(NaN, 980)).toBe(370)
  })
})
