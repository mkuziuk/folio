import { describe, expect, it } from 'vitest'
import { visit } from 'unist-util-visit'
import { parseMarkdown } from '../src/shared/markdown'
import { noteChange } from '../src/renderer/reader/noteFormat'

function equations(value: string) {
  const result: { display: boolean; tex: string }[] = []
  visit(parseMarkdown(value), (node) => {
    if (node.type === 'math' || node.type === 'inlineMath') {
      result.push({
        display:
          node.type === 'math' ||
          String(node.data?.hProperties?.className).includes('math-display'),
        tex: node.value.trim(),
      })
    }
  })
  return result
}

describe('Markdown equations', () => {
  it('preserves commands, escaped braces and aligned rows before Markdown handles escapes', () => {
    const source = String.raw`\begin{aligned}
A &= \{J\in\mathcal J:J\subseteq I\}\\[3pt]
  &= \left[\frac{x}{y}\right].
\end{aligned}`
    expect(equations('For \\(j\\), let\n\\[\n' + source + '\n\\]\nSee [p. 2].')).toEqual([
      { display: false, tex: 'j' },
      { display: true, tex: source },
    ])
  })
  it('supports both dollar forms and same-line bracketed displays', () => {
    expect(equations('A $x$ and $$y$$ or \\[z\\].\n\n$$\nu+v\n$$')).toEqual([
      { display: false, tex: 'x' },
      { display: true, tex: 'y' },
      { display: true, tex: 'z' },
      { display: true, tex: 'u+v' },
    ])
  })
  it('honors Markdown containers, line endings and operators that could open lists', () => {
    const value = ['> \\[', '> a', '> + b', '> - c', '> \\]'].join('\r\n')
    expect(equations(value).map((e) => e.tex.replaceAll('\r', ''))).toEqual(['a\n+ b\n- c'])
  })
  it('leaves examples, normal brackets, escapes, prices and links alone', () => {
    expect(
      equations(
        [
          '`\\(x\\)` and `$cost$`',
          '```tex\n\\[example\\]\n```',
          'Pay $5 for a $10 item. See [p. 3].',
          'Escaped \\\\(x\\\\) and \\$5',
          '[text](https://example.com/a?q=1)',
        ].join('\n\n'),
      ),
    ).toEqual([])
  })
  it('accepts each prefix of a streaming answer and recovers after missing delimiters', () => {
    const reply = 'Step 2\n\\[\n\\sum_{j=1}^n j\n\\]\nA \\(\\square\\)'
    for (let i = 0; i < reply.length; i++)
      expect(() => parseMarkdown(reply.slice(0, i))).not.toThrow()
    expect(equations('unfinished \\(xx and \\(y\\)')).toEqual([{ display: false, tex: 'y' }])
  })
})

describe('Markdown formatting commands', () => {
  it('selects the unwrapped expression and allows toggling it back', () => {
    const edit = noteChange('let x^2', 4, 7, 'math')
    expect(edit).toMatchObject({ text: '$x^2$', select: 5, until: 8 })
    expect(noteChange('let ' + edit.text, edit.select, edit.until, 'math')).toMatchObject({
      text: 'x^2',
      from: 4,
      to: 9,
    })
  })
  it('uses a display for multiline selections and leaves the next unselected line alone', () => {
    expect(noteChange('x\ny', 0, 3, 'math').text).toBe('$$\nx\ny\n$$')
    expect(noteChange('x\ny\nz', 0, 4, 'list').text).toBe('- x\n- y')
  })
})
