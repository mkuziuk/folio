import { unified } from 'unified'
import remarkParse from 'remark-parse'
import remarkGfm from 'remark-gfm'
import remarkMath from 'remark-math'
import { remarkTex } from '../../shared/tex'

// Match the actual Markdown renderer. In particular a blank line in a
// display equation or code block is not a paragraph break.
const markdown = unified().use(remarkParse).use(remarkGfm).use(remarkMath).use(remarkTex)

export function completeBlocks(text: string, idle = false): string {
  // The TeX extension falls back to prose until a bracket fence closes.
  // Parse with a provisional closer, but test completeness on the real text.
  const pendingMath = text.lastIndexOf('\\[') > text.lastIndexOf('\\]')
  const block = markdown.parse(pendingMath ? text + '\n\\]' : text).children.at(-1)
  if (!block) return ''
  const tail = block.type === 'list' ? block.children.at(-1) : block
  const start = tail?.position?.start.offset ?? 0
  const before = text.slice(0, start).trimEnd()
  const last = tail?.type === 'listItem' ? tail.children.at(-1) : tail
  if (last?.type === 'code' || last?.type === 'math') {
    // At EOF the Markdown parser also accepts an unclosed fence.
    const source = text.slice(last.position?.start.offset ?? start).trimEnd()
    const lines = source.split(/\r?\n/)
    const opening = lines[0].match(/^(~{3,}|`{3,}|\${2,}|\\\[)/)?.[0]
    if (opening) {
      const close = opening === '\\[' ? '\\]' : opening
      const end = lines.at(-1)!.trim()
      if (
        lines.length < 2 ||
        !(
          end === close ||
          (last.type === 'code' &&
            end.startsWith(close) &&
            end.split('').every((c) => c === close[0]))
        )
      )
        return before
      return text.trimEnd()
    }
  }
  if (/\r?\n[ \t]*\r?\n\s*$/.test(text) || (block.type === 'heading' && text.endsWith('\n')))
    return text.trimEnd()
  // For a pause after a complete thought there may not yet be a blank
  // line. Do not reveal half a sentence, a dangling bullet or partial math.
  if (
    idle &&
    last?.type === 'paragraph' &&
    /(?:[.!?…。！？]|(?:\[p\.\s*\d+\]))[”’»)]*\s*$/u.test(text)
  ) {
    const rest = text.slice(start)
    if (!/\\[[(](?![\s\S]*\\[\])])/.test(rest) && (rest.match(/(?<!\\)\$/g)?.length ?? 0) % 2 === 0)
      return text.trimEnd()
  }
  return before
}

// Only parse when there may be a new block or the stream pauses. The caller
// keeps the complete raw text separately for Stop, retry and persistence.
export function streamBlocks(signal: AbortSignal, show: (text: string) => void) {
  let latest = '',
    shown = ''
  let frame: number | undefined, idle: number | undefined
  function publish(quiet: boolean) {
    if (signal.aborted) return
    const next = completeBlocks(latest, quiet)
    if (next === shown || (shown.startsWith(next) && latest.startsWith(shown))) return
    shown = next
    show(next)
  }
  signal.addEventListener(
    'abort',
    () => {
      window.clearTimeout(frame)
      window.clearTimeout(idle)
    },
    { once: true },
  )
  return (text: string) => {
    const replaced = !text.startsWith(latest)
    const added = replaced ? text : text.slice(latest.length)
    latest = text
    if (
      frame === undefined &&
      (replaced ||
        added.includes('\n') ||
        /(?:\n|^)[ \t]*([-+*]|\d+[.)])\s/.test(latest.slice(-18)))
    ) {
      frame = window.setTimeout(() => {
        frame = undefined
        publish(false)
      }, 65)
    }
    window.clearTimeout(idle)
    idle = window.setTimeout(() => publish(true), 500)
  }
}
