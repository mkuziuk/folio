import { memo, useCallback, useLayoutEffect, useRef, useState } from 'react'
import { Check, Copy, Maximize2 } from 'lucide-react'
import type { ReactNode } from 'react'
import Markdown, { type Components } from 'react-markdown'
import remarkGfm from 'remark-gfm'
import remarkMath from 'remark-math'
import rehypeKatex from 'rehype-katex'
import type { Root, RootContent, Text } from 'mdast'
import type { Citation } from '../../shared/model'
import { mathOptions, remarkTex } from '../../shared/tex'
import { pageReferences } from '../chat/context'
import { useApp } from '../state'
import { cx, Tip, IconButton, Modal } from './UI'
import 'katex/dist/katex.min.css'
import './markdown.css'

function linkedText(text: Text): RootContent[] {
  const parts: RootContent[] = []
  let start = 0
  for (const { index, end, pages } of pageReferences(text.value)) {
    if (start < index) parts.push({ type: 'text', value: text.value.slice(start, index) })
    for (const { page, separator } of pages) {
      if (separator) parts.push({ type: 'text', value: separator })
      parts.push({
        type: 'link',
        url: '#folio-page-' + page,
        children: [{ type: 'text', value: 'p. ' + page }],
      })
    }
    start = end
  }
  if (!start) return [text]
  if (start < text.value.length) parts.push({ type: 'text', value: text.value.slice(start) })
  return parts
}

// Only link prose. A page label in a code block or existing link stays literal.
function pageLinks() {
  return (root: Root) => {
    function visit(node: Root | RootContent) {
      if (!('children' in node) || node.type === 'link' || node.type === 'linkReference') return
      node.children = node.children.flatMap((item): RootContent[] => {
        if (item.type === 'text') return linkedText(item)
        visit(item)
        return [item]
      }) as typeof node.children
    }
    visit(root)
  }
}

function ExternalLink({ url, children }: { url: string; children: ReactNode }) {
  const { error } = useApp()
  return (
    <a
      href={url}
      title={url}
      onClick={(event) => {
        event.preventDefault()
        void window.folio.openLink(url).catch(error)
      }}
    >
      {children}
    </a>
  )
}

function DisplayEquation({ children }: { children: ReactNode }) {
  const [open, setOpen] = useState(false)
  const [copied, setCopied] = useState(false)
  const equation = useRef<HTMLSpanElement>(null)
  const close = useCallback(() => {
    setOpen(false)
    setCopied(false)
  }, [])
  // A note is itself a dialog. During the first frame of the equation
  // dialog, Radix may still have the note registered as the top layer.
  // Escape should dismiss only the equation, including during that frame.
  useLayoutEffect(() => {
    if (!open) return
    const dismiss = (e: KeyboardEvent) => {
      if (e.key !== 'Escape' || e.isComposing || e.defaultPrevented) return
      e.preventDefault()
      e.stopPropagation()
      close()
    }
    window.addEventListener('keydown', dismiss, true)
    return () => window.removeEventListener('keydown', dismiss, true)
  }, [open, close])
  const { error } = useApp()
  const copy = async () => {
    const tex = equation.current?.querySelector('annotation')?.textContent
    if (!tex) return
    try {
      await navigator.clipboard.writeText(tex.trim())
      setCopied(true)
    } catch (e) {
      error(e)
    }
  }
  return (
    <span className="equation-block">
      <span
        className="katex-display"
        ref={equation}
        onClick={(event) => {
          if (window.getSelection()?.isCollapsed && !event.currentTarget.closest('a')) setOpen(true)
        }}
      >
        {children}
      </span>
      <IconButton label="Enlarge equation" className="small" onClick={() => setOpen(true)}>
        <Maximize2 size={13} />
      </IconButton>
      {open && (
        <Modal
          title="Equation"
          className="equation-view"
          onKeyDown={(e) => e.stopPropagation()}
          onClose={close}
          headingActions={
            <button type="button" className="text-btn" onClick={() => void copy()}>
              {copied ? <Check size={15} /> : <Copy size={15} />}
              {copied ? 'Copied' : 'Copy LaTeX'}
            </button>
          }
        >
          <div className="rich-text">
            <span
              className="katex-display"
              tabIndex={0}
              role="region"
              aria-label="Enlarged equation"
            >
              {children}
            </span>
          </div>
        </Modal>
      )}
    </span>
  )
}

// Reuse the typeset nodes at a larger size so the expression, accessibility
// tree and source annotation in the detail view are always identical.
const mathSpan: Components['span'] = ({ node: _node, ...props }) =>
  props.className === 'katex-display' ? (
    <DisplayEquation>{props.children}</DisplayEquation>
  ) : (
    <span {...props} />
  )

// Keep completed answers stable during streaming and typing. A compact
// preview lives inside a button, so it must have no interactive children.
export const MarkdownView = memo(function MarkdownView({
  text,
  className,
  citations,
  go,
  preview = false,
}: {
  text: string
  className?: string
  citations?: Citation[]
  go?: (location: Citation) => void
  preview?: boolean
}) {
  return (
    <div className={cx('rich-text', className)} inert={preview}>
      <Markdown
        skipHtml
        remarkPlugins={
          go ? [remarkGfm, remarkMath, remarkTex, pageLinks] : [remarkGfm, remarkMath, remarkTex]
        }
        rehypePlugins={[[rehypeKatex, mathOptions]]}
        components={{
          span: preview ? 'span' : mathSpan,
          a: ({ children, href }) => {
            if (preview) return <>{children}</>
            if (href?.startsWith('#folio-page-')) {
              const page = Number(href.slice(12))
              const location = citations?.find((c) => c.page === page)
              return location && go ? (
                <Tip label={'Open cited passage from page ' + page}>
                  <button
                    type="button"
                    className="page-link"
                    aria-label={'Go to cited page ' + page}
                    onClick={() => go(location)}
                  >
                    {children}
                  </button>
                </Tip>
              ) : (
                <span>[{children}]</span>
              )
            }
            return href && /^https?:\/\//i.test(href) ? (
              <ExternalLink url={href}>{children}</ExternalLink>
            ) : (
              <>{children}</>
            )
          },
          img: ({ alt }) => <span>{alt}</span>,
          table: ({ children }) => (
            <div className="answer-table">
              <table>{children}</table>
            </div>
          ),
          input: ({ checked }) =>
            preview ? (
              <span>{checked ? '☑' : '☐'}</span>
            ) : (
              <input type="checkbox" checked={!!checked} readOnly disabled />
            ),
        }}
      >
        {preview && text.length > 1500 ? text.slice(0, 1500) + '…' : text}
      </Markdown>
    </div>
  )
})
