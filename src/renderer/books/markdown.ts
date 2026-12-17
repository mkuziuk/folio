import { unified } from 'unified'
import remarkRehype from 'remark-rehype'
import rehypeRaw from 'rehype-raw'
import rehypeSlug from 'rehype-slug'
import rehypeHighlight from 'rehype-highlight'
import rehypeKatex from 'rehype-katex'
import rehypeStringify from 'rehype-stringify'
import { parseDocument } from 'yaml'
import { parseMarkdown } from '../../shared/markdown'
import { mathOptions } from '../../shared/tex'
import { clean } from '../../shared/model'

const format = unified()
  .use(remarkRehype, { allowDangerousHtml: true, footnoteLabel: 'Notes' })
  .use(rehypeRaw)
  .use(rehypeSlug)
  .use(rehypeKatex, { output: 'mathml', ...mathOptions })
  .use(rehypeHighlight, {
    detect: false,
    plainText: ['text', 'txt', 'plain', 'plaintext', 'mermaid'],
  })
  .use(rehypeStringify)
  .freeze()

function metadata(text: string): Record<string, unknown> {
  if (text.length > 100_000) return {}
  try {
    const doc = parseDocument(text, { schema: 'core', logLevel: 'silent', uniqueKeys: false })
    if (doc.errors.length) return {}
    const data = doc.toJS({ maxAliasCount: 0 })
    return typeof data === 'object' && data && !Array.isArray(data) ? data : {}
  } catch {
    return {}
  }
}
function name(value: unknown): string {
  if (typeof value === 'string') return clean(value)
  if (Array.isArray(value)) return value.map(name).filter(Boolean).join(', ')
  if (value && typeof value === 'object' && 'name' in value) return name(value.name)
  return ''
}

export async function markdownDocument(text: string) {
  const tree = parseMarkdown(text)
  const front = tree.children[0]
  const fields = front?.type === 'yaml' ? metadata(front.value) : {}
  const output = await format.run(tree)
  // Decode the result into an inert document. It still goes through the
  // reader's element allowlist, local resource resolver and link validation.
  const doc = new DOMParser().parseFromString(format.stringify(output), 'text/html')
  const title = name(fields.title),
    authors = name(fields.author ?? fields.authors)
  if (title) doc.title = title
  if (authors) {
    const author = doc.createElement('meta')
    author.name = 'author'
    author.content = authors
    doc.head.append(author)
  }
  if (title && !doc.body.querySelector('h1')) {
    const heading = doc.createElement('h1')
    heading.id = 'title'
    heading.textContent = title
    doc.body.prepend(heading)
  }
  const lang = name(fields.lang ?? fields.language)
  if (lang) doc.documentElement.lang = lang
  if (fields.dir === 'rtl' || fields.dir === 'ltr') doc.body.dir = fields.dir
  for (const checkbox of doc.querySelectorAll<HTMLInputElement>(
    'li.task-list-item input[type="checkbox"]',
  )) {
    const label = doc.createElement('span')
    label.dataset.task = checkbox.checked ? 'done' : 'open'
    label.textContent = checkbox.checked ? '☑' : '☐'
    checkbox.replaceWith(label)
  }
  return doc
}
