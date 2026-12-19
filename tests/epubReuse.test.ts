import { afterEach, describe, expect, it, vi } from 'vitest'
import type { Book, Library } from '../src/shared/model'
import type { FlowSource } from '../src/renderer/books/types'
import { readPagination, savePagination } from '../src/renderer/reader/paginationCache'
import { RecentBook } from '../src/renderer/reader/recentBook'

afterEach(() => {
  vi.useRealTimers()
  vi.unstubAllGlobals()
})

describe('EPUB pagination measurements', () => {
  function storage() {
    let value = ''
    const store = {
      getItem: () => value,
      setItem: (_key: string, text: string) => {
        value = text
      },
    }
    vi.stubGlobal('localStorage', store)
    return store
  }

  it('uses only matching content, geometry and chapter counts and bounds the history', () => {
    storage()
    const layout = { spans: [3, 1, 7], chapters: [1, 5] }
    savePagination('v1:wide', layout)
    expect(readPagination('v1:wide', 3, 2, 1)).toMatchObject(layout)
    expect(readPagination('v2:wide', 3, 2, 1)).toBeUndefined()
    expect(readPagination('v1:narrow', 3, 2, 1)).toBeUndefined()
    expect(readPagination('v1:wide', 2, 2, 1)).toBeUndefined()
    expect(readPagination('v1:wide', 3, 3, 1)).toBeUndefined()
    for (let i = 0; i < 20; i++) savePagination(String(i), layout)
    expect(readPagination('v1:wide', 3, 2, 1)).toBeUndefined()
    expect(readPagination('19', 3, 2, 1)).toMatchObject(layout)
    savePagination('19', { spans: [1, 1, 1], chapters: [1, 3] })
    expect(readPagination('19', 3, 2, 1)?.chapters).toEqual([1, 3])
  })

  it('discards broken, oversized and out-of-range data and tolerates disabled storage', () => {
    const store = storage()
    store.setItem('', 'not JSON')
    expect(readPagination('key', 2, 1, 1)).toBeUndefined()
    for (const spans of [
      [0, 2],
      [1, 1.5],
      [-3, 5],
      [1, 100001],
    ]) {
      savePagination('key', { spans, chapters: [1] })
      expect(readPagination('key', 2, 1, 1)).toBeUndefined()
    }
    savePagination('key', { spans: [38400, 38400], chapters: [3] })
    expect(readPagination('key', 2, 1, 38400)).toBeUndefined()
    savePagination('key', { spans: [38400, 38400], chapters: [2] })
    expect(readPagination('key', 2, 1, 38400)?.chapters).toEqual([2])
    vi.stubGlobal('localStorage', undefined)
    expect(() => savePagination('key', { spans: [2, 1], chapters: [2] })).not.toThrow()
    expect(readPagination('key', 2, 1, 1)).toBeUndefined()
  })
})

describe('Recently closed EPUB', () => {
  const book = { id: 'a', format: 'ebook', size: 1200 } as Book
  function resource() {
    vi.useFakeTimers()
    vi.stubGlobal('window', globalThis)
    const source = {
      kind: 'flow',
      sectioned: true,
      content: {
        getElementsByTagName: () => ({ length: 2000 }),
        querySelectorAll: () => Array(250).fill({ naturalWidth: 80, naturalHeight: 20 }),
      },
      deferred: { size: 1000 },
      dispose: vi.fn(),
    } as unknown as FlowSource
    const recent = new RecentBook()
    recent.release(book, source)
    return { source, recent }
  }
  it('has a single owner and cancels expiry when the book is reopened', () => {
    const { source, recent } = resource()
    expect(recent.take({ ...book, chatOpen: true })).toBe(source)
    expect(recent.take(book)).toBeUndefined()
    vi.advanceTimersByTime(60001)
    expect(source.dispose).not.toHaveBeenCalled()
    recent.release(book, source)
    vi.advanceTimersByTime(60001)
    expect(source.dispose).toHaveBeenCalledOnce()
    expect(recent.take(book)).toBeUndefined()
  })
  it('evicts the previous resource on switch, edit, removal or replacement', () => {
    for (const change of [{ id: 'b' }, { contentHash: 'new' }, { editId: 'replacement' }]) {
      const { source, recent } = resource()
      expect(recent.take({ ...book, ...change })).toBeUndefined()
      expect(source.dispose).toHaveBeenCalledOnce()
    }
    for (const books of [[], [{ ...book, contentHash: 'new' }]]) {
      const { source, recent } = resource()
      recent.check({ books } as Library)
      expect(source.dispose).toHaveBeenCalledOnce()
      expect(recent.take(book)).toBeUndefined()
    }
  })
  it('does not park large archives, unstable layouts or a large decoded image set', () => {
    const { source, recent } = resource()
    recent.take(book)
    recent.release({ ...book, size: 50 * 1024 * 1024 }, source)
    recent.release(book, { ...source, sectioned: false })
    recent.release(book, {
      ...source,
      content: {
        ...source.content,
        querySelectorAll: () => [{ naturalWidth: 4096, naturalHeight: 2160 }],
      } as unknown as HTMLElement,
    })
    expect(source.dispose).toHaveBeenCalledTimes(3)
    expect(recent.take(book)).toBeUndefined()
  })
})
