import { describe, expect, it } from 'vitest'
import { completeBlocks } from '../src/renderer/chat/stream'

describe('Codex block streaming', () => {
  it('holds a trailing paragraph, displays complete headings and list items, and respects CRLF', () => {
    expect(completeBlocks('A part')).toBe('')
    expect(completeBlocks('First paragraph.\r\n\r\nSecond para')).toBe('First paragraph.')
    expect(completeBlocks('## Chapter two\n')).toBe('## Chapter two')
    expect(completeBlocks('Before\n\n- One\n- Tw')).toBe('Before\n\n- One')
    expect(completeBlocks('1. First\n2. Second\n3. Th')).toBe('1. First\n2. Second')
    expect(completeBlocks('## Heading\n\nNext bit\n\n')).toBe('## Heading\n\nNext bit')
  })
  it('does not split code, display math or a table at an incomplete boundary', () => {
    for (const [open, close] of [
      ['~~~js', '~~~'],
      ['```ts', '```'],
      ['$$', '$$'],
      ['\\[', '\\]'],
    ]) {
      const head = 'Proof.\n\n' + open + '\na+b\n\n'
      expect(completeBlocks(head)).toBe('Proof.')
      expect(completeBlocks(head + 'c.', true)).toBe('Proof.')
      expect(completeBlocks(head + close + '\n')).toBe(head + close)
    }
    const table = 'Intro\n\n| A | B |\n| --- | --- |\n| 12 | 34 |\n| 5'
    expect(completeBlocks(table)).toBe('Intro')
    expect(completeBlocks(table + '6 | 7 |\n\n')).toBe(table + '6 | 7 |')
  })
  it('reveals finished prose during a pause, retaining unfinished formulas and phrases', () => {
    expect(completeBlocks('Partial evidence [p. 1]', true)).toBe('Partial evidence [p. 1]')
    expect(completeBlocks('Текст готов.', true)).toBe('Текст готов.')
    expect(completeBlocks('Partial ev', true)).toBe('')
    expect(completeBlocks('Proof with \\(x.', true)).toBe('')
    expect(completeBlocks('Proof with \\(x\\).', true)).toBe('Proof with \\(x\\).')
    expect(completeBlocks('Proof with $x.', true)).toBe('')
  })
})
