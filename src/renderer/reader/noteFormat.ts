const lines = { heading: '## ', list: '- ', quote: '> ', task: '- [ ] ' }
const pairs = {
  bold: ['**', '**', 'bold text'],
  italic: ['_', '_', 'italic text'],
  code: ['`', '`', 'code'],
  math: ['$', '$', 'x'],
  link: ['[', '](https://)', 'link'],
}
export type NoteFormat = keyof typeof lines | keyof typeof pairs

// Return one replacement so a formatting action is a single undo step.
// The selection stays on the contents, ready to type or toggle off.
export function noteChange(value: string, start: number, end: number, kind: NoteFormat) {
  if (kind in lines) {
    const prefix = lines[kind as keyof typeof lines]
    const from = value.slice(0, start).lastIndexOf('\n') + 1
    const to = value.indexOf('\n', end > start ? end - 1 : end)
    const stop = to < 0 ? value.length : to
    const rows = value.slice(from, stop).split('\n')
    const remove = rows.every((row) => row.startsWith(prefix))
    const text = rows.map((row) => (remove ? row.slice(prefix.length) : prefix + row)).join('\n')
    const cursor = from + Math.max(0, start - from + (remove ? -1 : 1) * prefix.length)
    return {
      from,
      to: stop,
      text,
      select: start === end ? cursor : from,
      until: start === end ? cursor : from + text.length,
    }
  }

  let [open, close, placeholder] = pairs[kind as keyof typeof pairs]
  const selected = value.slice(start, end)
  if (selected.includes('\n')) {
    if (kind === 'math') [open, close] = ['$$\n', '\n$$']
    if (kind === 'code') [open, close] = ['```\n', '\n```']
  }
  if (value.slice(0, start).endsWith(open) && value.startsWith(close, end)) {
    const from = start - open.length
    return {
      from,
      to: end + close.length,
      text: selected,
      select: from,
      until: from + selected.length,
    }
  }
  const body = selected || placeholder
  const text = open + body + close
  const select = start + open.length
  if (kind === 'link' && selected) {
    return {
      from: start,
      to: end,
      text,
      select: start + text.length - 9,
      until: start + text.length - 1,
    }
  }
  return { from: start, to: end, text, select, until: select + body.length }
}
