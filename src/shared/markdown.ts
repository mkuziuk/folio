import { unified } from 'unified'
import remarkParse from 'remark-parse'
import remarkGfm from 'remark-gfm'
import remarkMath from 'remark-math'
import { remarkTex } from './tex'
import remarkFrontmatter from 'remark-frontmatter'
import { visit } from 'unist-util-visit'
import type { PhrasingContent, Root } from 'mdast'

const markdown = unified()
  .use(remarkParse)
  .use(remarkGfm)
  .use(remarkMath)
  .use(remarkTex)
  .use(remarkFrontmatter, ['yaml'])
  .freeze()

export function parseMarkdown(value: string): Root {
  const tree = markdown.runSync(markdown.parse(value), value)
  // Obsidian's inline image syntax is common in personal notes. Operate on
  // text nodes only so examples in inline code and fenced blocks stay literal.
  if (value.includes('![['))
    visit(tree, 'text', (node, index, parent) => {
      if (!parent || index === undefined || !node.value.includes('![[')) return
      const children: PhrasingContent[] = []
      let start = 0
      for (const result of node.value.matchAll(
        /!\[\[([^\]\n|]+\.(?:png|jpe?g|gif|webp|svg|bmp|avif))(?:\|([^\]\n]+))?\]\]/gi,
      )) {
        if (result.index > start)
          children.push({ type: 'text', value: node.value.slice(start, result.index) })
        const name = result[1].trim()
        const label = result[2]?.trim()
        children.push({
          type: 'image',
          url: name,
          alt: label && !/^\d+(?:x\d+)?$/.test(label) ? label : name.split('/').at(-1),
        })
        start = result.index + result[0].length
      }
      if (!start) return
      if (start < node.value.length) children.push({ type: 'text', value: node.value.slice(start) })
      parent.children.splice(index, 1, ...children)
      return index + children.length
    })
  return tree
}

export function markdownImages(text: string) {
  const paths = new Set<string>()
  if (!/!\[|<img\b/i.test(text)) return paths
  const refs = new Set<string>()
  const definitions = new Map<string, string>()
  visit(parseMarkdown(text), (node) => {
    if (node.type === 'image') paths.add(node.url)
    if (node.type === 'definition' && !definitions.has(node.identifier))
      definitions.set(node.identifier, node.url)
    if (node.type === 'imageReference') refs.add(node.identifier)
    if (node.type === 'html') {
      for (const img of node.value.matchAll(
        /<img\b[^>]*?\ssrc\s*=\s*(?:"([^"]+)"|'([^']+)'|([^\s>]+))/gi,
      )) {
        paths.add((img[1] || img[2] || img[3]).replaceAll('&amp;', '&'))
      }
    }
  })
  for (const key of refs) {
    const value = definitions.get(key)
    if (value) paths.add(value)
  }
  return paths
}
