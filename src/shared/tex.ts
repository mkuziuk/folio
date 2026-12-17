import type { Root } from 'mdast'
import type {} from 'micromark-extension-math'
import { markdownLineEnding, markdownSpace } from 'micromark-util-character'
import type { Construct, State, Token, Tokenizer } from 'micromark-util-types'
import type { Plugin } from 'unified'
import { visit } from 'unist-util-visit'

export const mathOptions = { strict: false, trust: false, maxSize: 20, maxExpand: 700 } as const

// Recognize TeX before Markdown consumes the slashes in \(x\), \{...\} and
// matrix rows. Text constructs stay out of fenced code, inline code, link
// destinations and dollar math. Emit the same tokens as remark-math.
const slash = 92
const tokenize: Tokenizer = (effects, ok, nok) => {
  let close: number
  let data: Token
  const start: State = (code) => {
    effects.enter('mathText')
    effects.enter('mathTextSequence')
    effects.consume(code)
    return delimiter
  }
  const delimiter: State = (code) => {
    if (code !== 40 && code !== 91) return nok(code)
    close = code === 40 ? 41 : 93
    effects.consume(code)
    effects.exit('mathTextSequence')
    return body
  }
  const body: State = (code) => {
    if (code === null) return nok(code)
    if (markdownLineEnding(code)) {
      // micromark requires a separate event for every line of a container.
      effects.enter('lineEnding')
      effects.consume(code)
      effects.exit('lineEnding')
      return body
    }
    data = effects.enter('mathTextData')
    effects.consume(code)
    return code === slash ? escape : run
  }
  const run: State = (code) => {
    if (code === null || code === slash || markdownLineEnding(code)) {
      effects.exit('mathTextData')
      return body(code)
    }
    effects.consume(code)
    return run
  }
  const escape: State = (code) => {
    if (code === close) {
      effects.consume(code)
      effects.exit('mathTextData')
      data.type = 'mathTextSequence'
      effects.exit('mathText')
      return ok
    }
    // An unfinished opening delimiter must not swallow a later formula.
    if (code === 40 || code === 91) return nok(code)
    if (code === slash) {
      effects.consume(code)
      return run
    }
    return run(code)
  }
  return start
}

// Display delimiters on their own lines are block fences. Treating the body as
// raw math prevents a leading +, -, > or blank line from starting Markdown.
function fence(bracket: number): Construct {
  const tokenize: Tokenizer = (effects, ok, nok) => {
    const start: State = (code) => {
      effects.enter('mathFlowFence')
      return prefix(code)
    }
    const prefix: State = (code) => {
      if (markdownSpace(code)) {
        effects.consume(code)
        return prefix
      }
      if (code !== slash) return nok(code)
      effects.consume(code)
      return marker
    }
    const marker: State = (code) => {
      if (code !== bracket) return nok(code)
      effects.consume(code)
      return tail
    }
    const tail: State = (code) => {
      if (markdownSpace(code)) {
        effects.consume(code)
        return tail
      }
      if (code !== null && !markdownLineEnding(code)) return nok(code)
      effects.exit('mathFlowFence')
      return ok(code)
    }
    return start
  }
  return { tokenize, partial: true }
}
const openFence = fence(91)
const closeFence = fence(93)
const block: Tokenizer = function (effects, ok, nok) {
  const start: State = (code) => {
    effects.enter('mathFlow')
    return effects.attempt(openFence, this.interrupt ? ok : next, nok)(code)
  }
  const next: State = (code) => {
    if (code === null) return nok(code)
    effects.enter('lineEnding')
    effects.consume(code)
    effects.exit('lineEnding')
    return effects.attempt(closeFence, done, line)
  }
  const line: State = (code) => {
    if (code === null || markdownLineEnding(code)) return next(code)
    effects.enter('mathFlowValue')
    return content(code)
  }
  const content: State = (code) => {
    if (code === null || markdownLineEnding(code)) {
      effects.exit('mathFlowValue')
      return next(code)
    }
    effects.consume(code)
    return content
  }
  const done: State = (code) => {
    effects.exit('mathFlow')
    return ok(code)
  }
  return start
}

export const remarkTex: Plugin<[], Root> = function () {
  const data = this.data()
  const extensions = (data.micromarkExtensions ??= [])
  extensions.push({
    flow: { [slash]: { name: 'texBlock', tokenize: block, concrete: true } },
    text: { [slash]: { name: 'texDelimiters', tokenize } },
  })
  // Dollar pairs on one line and bracket delimiters can occur in a
  // paragraph. Keep their place in prose, but typeset them in display mode.
  return (tree, file) => {
    const source = String(file)
    visit(tree, 'inlineMath', (node, index, parent) => {
      const offset = node.position?.start.offset
      const end = node.position?.end.offset
      if (offset === undefined || end === undefined) return
      // Paired prices such as "$5 and $10" aren't a TeX expression.
      if (
        index !== undefined &&
        parent &&
        source[offset] === '$' &&
        ((/^\d/.test(node.value) && /\d/.test(source[end] || '')) ||
          (/^\s/.test(node.value) && /\d/.test(source[offset - 1] || '') && /\d$/.test(node.value)))
      ) {
        parent.children[index] = {
          type: 'text',
          value: source.slice(offset, end),
          position: node.position,
        }
        return
      }
      if (
        (source.startsWith('$$', offset) || source.startsWith('\\[', offset)) &&
        node.data?.hProperties
      )
        node.data.hProperties.className = ['language-math', 'math-display']
    })
  }
}
