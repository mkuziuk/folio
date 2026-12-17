import { describe, it, expect } from 'vitest'
import { palmText, tcrText, decodeBytes } from '../src/renderer/books/text'
import { palmFixture, tcrFixture } from './fixtures/legacy'
describe('legacy books', () => {
  it('handles simple PalmDOC text and compressed runs', () => {
    expect(palmText(palmFixture('A clear sky.'))).toEqual({
      title: 'The Lighthouse',
      text: 'A clear sky.',
    })
    expect(
      palmText(palmFixture('ABCABCABC a!', [3, 65, 66, 67, 0x80, 3 * 8 + 3, 0xe1, 33])).text,
    ).toBe('ABCABCABC a!')
  })
  it('blocks invalid offsets and backreferences without walking outside a record', () => {
    expect(() => palmText(palmFixture('aa', [0x80, 0x09]))).toThrow()
    expect(() => palmText(palmFixture('abc', [3, 65]))).toThrow()
    const bad = palmFixture('Sky')
    bad[86] = 1
    expect(() => palmText(bad)).toThrow()
    expect(() => palmText(new Uint8Array(0))).toThrow('PalmDOC')
  })
  it('decodes an 8-bit TCR dictionary and rejects incomplete streams', () => {
    const bytes = tcrFixture()
    expect(tcrText(bytes)).toBe('A red fox on the dune.')
    expect(() => tcrText(bytes.slice(0, 200))).toThrow('incomplete')
    expect(() => tcrText(new Uint8Array(300))).toThrow('invalid')
  })
  it('recognizes UTF-16, UTF-8, Windows Latin and Cyrillic', () => {
    expect(decodeBytes(Uint8Array.of(255, 254, 65, 0, 233, 0))).toBe('Aé')
    expect(decodeBytes(new TextEncoder().encode('静かな港'))).toBe('静かな港')
    expect(decodeBytes(Uint8Array.of(67, 97, 102, 233))).toBe('Café')
    expect(decodeBytes(Uint8Array.of(207, 240, 232, 226, 229, 242, 32, 236, 232, 240))).toBe(
      'Привет мир',
    )
  })
})
