import { describe, expect, it } from 'vitest'
import { distinctLabels, labelMap, lookupLabel } from '../src/shared/pageLabels'
import { pageRange } from '../src/renderer/chat/context'

describe('PDF page labels', () => {
  it('hides redundant or malformed metadata and normalizes text', () => {
    expect(distinctLabels(null, 3)).toBeUndefined()
    expect(distinctLabels(['1', '2'], 2)).toBeUndefined()
    expect(distinctLabels(['i', 'ii'], 5)).toBeUndefined()
    expect(distinctLabels([' i\x00 ', 'ii', ' 1 '], 3)).toEqual(['i', 'ii', '1'])
  })
  it('accepts roman numerals and hyphenated label ranges, rejects duplicates and later pages', () => {
    const labels = ['i', 'ii', '1', '2', '3', 'A-1', 'A-2', 'A-3', 'Appendix', 'Appendix']
    expect(lookupLabel(' II ', labels)).toEqual({ page: 2 })
    expect(lookupLabel('Appendix', labels).problem).toContain('repeats')
    expect(lookupLabel('3', labels, 4).page).toBeUndefined()
    expect(pageRange('1–3', 10, 3, labels).numbers).toEqual([3, 4, 5])
    expect(pageRange('A-1', 10, 3, labels).numbers).toEqual([6])
    expect(pageRange('A-1-A-3', 10, 3, labels).numbers).toEqual([6, 7, 8])
    expect(pageRange('A-1–A-3', 7, 3, labels).problem).toBeTruthy()
    expect(pageRange('A-1–A-3', 8, 2, labels).problem).toBeTruthy()
    expect(pageRange('ii–i', 10, 8, labels).problem).toBeTruthy()
  })
  it('keeps label maps compact and spoiler-limited', () => {
    const labels = [
      'i',
      'ii',
      ...Array.from({ length: 400 }, (_, i) => String(i + 1)),
      'Last secret',
    ]
    expect(labelMap(labels, 7)).toBe('PDF pages = printed labels: 1 = "i", 2 = "ii", 3–7 = "1–5"')
    expect(labelMap(labels, 402)).toMatch(/3–402 = "1–400"$/)
    expect(labelMap(labels, 403)).toContain('Last secret')
  })
})
