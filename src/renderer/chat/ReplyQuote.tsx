import { useCallback, useEffect, useRef, useState, type ReactNode, type RefObject } from 'react'
import { Quote } from 'lucide-react'
import { clamp, type Clip } from '../../shared/model'
import { overlayOpen } from '../components/UI'
import { renderFormula } from '../components/renderFormula'
import { shortcutLabel } from '../platform'
import { addHighlight, TextIndex } from '../reader/text'
import { emptySelection, selectedRange } from '../reader/viewer'
import { useApp } from '../state'

// KaTeX renders both MathML and visual glyphs. Include the original TeX once,
// even when a selection starts or ends inside the expression.
function replyIndex(body: HTMLElement) {
  return new TextIndex(body, {
    selector: '.katex, .page-link',
    text(node) {
      if (node.matches('.page-link')) return '[' + node.textContent + ']'
      const delimiter = node.closest('.katex-display') ? '$$' : '$'
      const tex = node.querySelector('annotation')?.textContent
      return tex ? delimiter + tex.trim() + delimiter : node.innerText
    },
  })
}

function selectedQuote(log: HTMLElement) {
  const range = selectedRange(log)
  if (!range) return
  const root = range.commonAncestorContainer
  const body = (root instanceof Element ? root : root.parentElement)?.closest<HTMLElement>(
    '.chat-answer > .chat-markdown',
  )
  const id = body?.parentElement?.dataset.replyId
  if (!body || !id || overlayOpen()) return
  const index = replyIndex(body)
  const span = index.span(range)
  const raw = index.text.slice(span.start, span.end)
  const text = raw.trim()
  if (!text) return
  const start = span.start + raw.length - raw.trimStart().length
  const math = Array.from(body.querySelectorAll('.katex'), (node) => ({
    start: index.start(node) - start,
    end: index.end(node) - start,
  })).filter((part) => part.start >= 0 && part.end <= text.length)
  const clip: Clip = {
    kind: 'reply',
    label: 'Codex quote',
    text,
    page: 0,
    reply: { id, start, ...(math.length && { math }) },
  }
  const rect = range.getBoundingClientRect()
  const bounds = log.getBoundingClientRect()
  if (rect.bottom <= bounds.top || rect.top >= bounds.bottom) return
  const above = rect.top - bounds.top >= 46
  const top = clamp(above ? rect.top - 42 : rect.bottom + 8, bounds.top + 4, bounds.bottom - 38)
  const left = clamp(rect.left + rect.width / 2, bounds.left + 72, bounds.right - 72)
  const pane = log.parentElement!.getBoundingClientRect()
  return { clip, top: top - pane.top, left: left - pane.left }
}

export function quoteCaption({ text, reply }: Clip) {
  const first = text
    .slice(0, Math.min(100, reply?.math?.[0]?.start ?? 100))
    .split('\n', 1)[0]
    .trim()
  if (!first) return 'Codex equation'
  const caption = first.length < text.length ? first.replace(/[,.:;!?…]+$/, '') + '…' : first
  return '“' + caption + '”'
}

// Keep prose and code literal. Only typeset expressions that appeared as math
// in the selected reply, so a dollar amount or a code sample stays intact.
export function QuotePreview({ clip }: { clip: Clip }) {
  const { chatFontSize } = useApp().library.settings
  const parts: ReactNode[] = []
  let cursor = 0
  for (const { start, end } of clip.reply?.math ?? []) {
    const source = clip.text.slice(start, end)
    const display = source.startsWith('$$')
    const tex = display ? source.slice(2, -2) : source.slice(1, -1)
    parts.push(clip.text.slice(cursor, start))
    parts.push(
      <span
        key={start}
        ref={(node) => {
          if (node) renderFormula(node, tex, display)
        }}
      />,
    )
    cursor = end
  }
  return (
    <blockquote className="rich-text quoted-reply" style={{ fontSize: chatFontSize }}>
      {parts}
      {clip.text.slice(cursor)}
    </blockquote>
  )
}

export function showReply(clip: Clip) {
  if (!clip.reply) return
  const { id, start } = clip.reply
  const body = document.querySelector<HTMLElement>(
    '.chat-answer[data-reply-id="' + CSS.escape(id) + '"] > .chat-markdown',
  )
  const log = body?.closest<HTMLElement>('.chat-log')
  if (!body || !log) return
  const index = replyIndex(body)
  // A streaming answer may have gained formatting since the quote was made.
  // Never highlight a different occurrence of a repeated sentence.
  const end = start + clip.text.length
  if (index.text.slice(start, end) !== clip.text) {
    body.scrollIntoView({ block: 'start' })
    return
  }
  const range = index.range({ start, end })
  const rect = range.getBoundingClientRect()
  log.scrollTop +=
    rect.top - log.getBoundingClientRect().top - Math.max(12, (log.clientHeight - rect.height) / 2)
  addHighlight('folio-reply', [range])
  const active = CSS.highlights.get('folio-reply')
  window.setTimeout(() => {
    if (CSS.highlights.get('folio-reply') === active) CSS.highlights.delete('folio-reply')
  }, 2400)
}

export function ReplyQuote({
  log,
  attach,
}: {
  log: RefObject<HTMLDivElement | null>
  attach: (clip: Clip) => void
}) {
  const { alert } = useApp()
  const [quote, setQuote] = useState<ReturnType<typeof selectedQuote>>()
  const button = useRef<HTMLButtonElement>(null)
  useEffect(() => {
    const host = log.current!
    const controller = new AbortController()
    const options = { signal: controller.signal, capture: true }
    let dragging = false
    const hide = () => setQuote(undefined)
    const update = () => {
      if (!dragging) setQuote(selectedQuote(host))
    }
    document.addEventListener(
      'pointerdown',
      (event) => {
        if (button.current?.contains(event.target as Node)) return
        dragging = host.contains(event.target as Node)
        hide()
      },
      options,
    )
    document.addEventListener(
      'pointerup',
      () => {
        if (!dragging) return
        dragging = false
        update()
      },
      options,
    )
    document.addEventListener(
      'pointercancel',
      () => {
        dragging = false
      },
      options,
    )
    document.addEventListener('selectionchange', update, options)
    host.addEventListener('scroll', hide, options)
    window.addEventListener('resize', hide, options)
    return () => {
      controller.abort()
      CSS.highlights.delete('folio-reply')
    }
  }, [log])

  const cite = useCallback(() => {
    if (!quote) return
    if (quote.clip.text.length > 16000) {
      alert({ message: 'Select up to 16,000 characters for a quote.', error: true })
      return
    }
    emptySelection()
    setQuote(undefined)
    attach(quote.clip)
  }, [alert, attach, quote])
  useEffect(() => {
    if (!quote) return
    const key = (event: KeyboardEvent) => {
      if (event.defaultPrevented || event.isComposing || overlayOpen()) return
      if (event.key === 'Escape') {
        emptySelection()
        setQuote(undefined)
      } else if (event.key === 'Enter' && (event.metaKey || event.ctrlKey)) cite()
      else return
      event.preventDefault()
      event.stopPropagation()
    }
    window.addEventListener('keydown', key, true)
    return () => window.removeEventListener('keydown', key, true)
  }, [cite, quote])
  if (!quote) return null
  return (
    <button
      ref={button}
      type="button"
      className="panel quote-reply"
      style={{ top: quote.top, left: quote.left }}
      title={'Quote in chat · ' + shortcutLabel('⌘↩')}
      aria-keyshortcuts="Meta+Enter Control+Enter"
      onMouseDown={(e) => e.preventDefault()}
      onClick={cite}
    >
      <Quote size={14} /> Quote in chat
    </button>
  )
}
