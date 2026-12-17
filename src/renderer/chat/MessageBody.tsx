import { memo, useEffect, useLayoutEffect, useRef, useState } from 'react'
import { labeledPage } from '../../shared/pageLabels'
import type { ReactNode } from 'react'
import Markdown from 'react-markdown'
import remarkGfm from 'remark-gfm'
import remarkMath from 'remark-math'
import rehypeKatex from 'rehype-katex'
import type { Root, RootContent, Text } from 'mdast'
import {
  ArrowUpRight,
  BookOpen,
  BookOpenCheck,
  Check,
  Copy,
  FileText,
  Image,
  Pin,
  PinOff,
  Plus,
  Quote,
  Search,
  X,
} from 'lucide-react'
import type { BookLookup, Clip, Location, Message } from '../../shared/model'
import { Busy, cx, IconButton, Pop, Tip } from '../components/UI'
import { useApp } from '../state'
import { pageReferences } from './context'
import type { ViewPort } from '../reader/viewer'
import 'katex/dist/katex.min.css'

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

export type ReferenceActions = { go: (location: Location) => void; zoom: (clip: Clip) => void }

export function ClipIcon({ clip }: { clip: Clip }) {
  return clip.image ? (
    <Image size={14} />
  ) : clip.kind === 'text' ? (
    <Quote size={13} />
  ) : (
    <FileText size={13} />
  )
}

function ReferenceBody({ clip, show }: { clip: Clip; show: (clip: Clip) => void }) {
  const mark = useRef<HTMLElement>(null)
  const text = clip.text.slice(0, 16000)
  const match = clip.match
  useLayoutEffect(() => {
    const word = mark.current
    const preview = word?.closest<HTMLElement>('.ref-body')
    if (!word || !preview) return
    const bounds = word.getBoundingClientRect()
    preview.scrollTop +=
      bounds.top - preview.getBoundingClientRect().top + (bounds.height - preview.clientHeight) / 2
  }, [clip])
  return (
    <>
      {clip.image && (
        <button className="ref-img" onClick={() => show(clip)} aria-label="Enlarge reference">
          <img src={clip.image} alt="Attached book illustration" />
        </button>
      )}
      {text && (
        <blockquote>
          {match ? (
            <>
              {text.slice(0, match.start)}
              <mark ref={mark}>{text.slice(match.start, match.end)}</mark>
              {text.slice(match.end)}
            </>
          ) : (
            text
          )}
        </blockquote>
      )}
      {clip.text.length > 16000 && <small>Only the first 16,000 characters are shared.</small>}
      {!clip.image && !clip.text && <p>No text on this page.</p>}
    </>
  )
}

export function CurrentPages({
  page,
  pageLabels,
  end,
  port,
  zoom,
  pin,
  remove,
  scan,
}: {
  page: number
  pageLabels?: string[]
  end: number
  port: ViewPort
  zoom: (clip: Clip) => void
  pin: (clips: Clip[]) => void
  remove: () => void
  scan: boolean
}) {
  const [open, setOpen] = useState(false)
  const [pages, setPages] = useState<Clip[]>([])
  const label = end === page ? labeledPage(page, pageLabels) : 'Pages ' + page + '–' + end
  const { error } = useApp()
  useEffect(() => {
    if (!open) return
    let visible = true
    setPages([])
    const first = port.getPage(page)
    void Promise.all(page === end ? [first] : [first, port.getPage(end)])
      .then((result) => {
        if (visible) setPages(result)
      })
      .catch((e) => {
        if (visible) {
          error(e)
          setOpen(false)
        }
      })
    return () => {
      visible = false
    }
  }, [open, page, end, port, scan, error])
  return (
    <div className="chat-reference current-ref" aria-label="Current page included">
      <Pop
        open={open}
        onOpenChange={setOpen}
        label="Current page"
        side="top"
        className="ref-preview"
        align="start"
        trigger={
          <button
            type="button"
            className="ref-button"
            title="Preview or pin the current page"
            aria-label="Preview current page"
          >
            {scan ? <Image size={13} /> : <FileText size={13} />}
            <span className="ellipsis">{label}</span>
          </button>
        }
      >
        <div className="ref-title">
          <strong className="ellipsis">{label}</strong>
          <span className="grow" />
          <button
            className="text-btn"
            disabled={!pages.length}
            onClick={() => {
              setOpen(false)
              pin(pages)
            }}
          >
            <Pin size={13} />
            Pin {page === end ? 'page' : 'pages'}
          </button>
        </div>
        <div className="ref-body">
          {pages.length ? (
            pages.map((clip) => (
              <div key={clip.page}>
                {pages.length > 1 && <small>{clip.label}</small>}
                <ReferenceBody
                  clip={clip}
                  show={(image) => {
                    setOpen(false)
                    zoom(image)
                  }}
                />
              </div>
            ))
          ) : (
            <Busy />
          )}
        </div>
        <p className="ref-caption">
          This reference follows you as you read. Pin it to keep it across page turns and follow-up
          questions.
        </p>
      </Pop>
      <button
        type="button"
        aria-label="Remove current page"
        className="remove-ref"
        onClick={remove}
      >
        <X size={12} />
      </button>
    </div>
  )
}
type Reuse = (clip: Clip) => void
export function Reference({
  clip,
  go,
  zoom,
  remove,
  reuse,
  pin,
}: ReferenceActions & { clip: Clip; remove?: () => void; reuse?: Reuse; pin?: () => void }) {
  const [open, setOpen] = useState(false)
  return (
    <div className={cx('chat-reference', remove && 'removable')}>
      <Pop
        open={open}
        onOpenChange={setOpen}
        label={clip.label}
        side="top"
        className="ref-preview"
        align="start"
        trigger={
          <button type="button" className="ref-button" aria-label={'Preview ' + clip.label}>
            {clip.image ? (
              <img loading="lazy" src={clip.image} alt="" />
            ) : (
              !clip.pinned && <ClipIcon clip={clip} />
            )}
            {clip.pinned && (
              <Pin className="pin-symbol" size={12} aria-label="Pinned" fill="currentColor" />
            )}
            <span className="ellipsis">{clip.label}</span>
          </button>
        }
      >
        <div className="ref-title">
          <ClipIcon clip={clip} />
          <strong className="ellipsis">{clip.label}</strong>
          <span className="grow" />
          <button
            className="text-btn"
            aria-label={'Go to reference page ' + clip.page}
            onClick={() => {
              setOpen(false)
              go(clip)
            }}
          >
            Go to page <ArrowUpRight size={13} />
          </button>
        </div>
        <div className="ref-body">
          <ReferenceBody
            clip={clip}
            show={(image) => {
              setOpen(false)
              zoom(image)
            }}
          />
        </div>
        {pin && (
          <div className="ref-caption">
            <button
              className="text-btn"
              type="button"
              onClick={() => {
                setOpen(false)
                pin()
              }}
            >
              {clip.pinned ? (
                <>
                  <PinOff size={14} />
                  Unpin after next question
                </>
              ) : (
                <>
                  <Pin size={14} />
                  Keep for follow-ups
                </>
              )}
            </button>
          </div>
        )}
        {reuse && (
          <div className="ref-caption">
            <button
              className="text-btn"
              onClick={() => {
                setOpen(false)
                reuse(clip)
              }}
            >
              <Plus size={14} />
              Use in next question
            </button>
          </div>
        )}
      </Pop>
      {remove && (
        <button
          type="button"
          aria-label={'Remove ' + clip.label}
          className="remove-ref"
          onClick={remove}
        >
          <X size={12} />
        </button>
      )}
    </div>
  )
}

export const UserMessage = memo(function UserMessage({
  message,
  go,
  zoom,
  reuse,
}: ReferenceActions & { message: Message; reuse: Reuse }) {
  return (
    <article className="chat-question" aria-label="Your question">
      {!!message.clips?.length && (
        <div className="chat-references">
          {message.clips.map((clip, i) => (
            <Reference key={i} clip={clip} go={go} zoom={zoom} reuse={reuse} />
          ))}
        </div>
      )}
      <div>{message.text}</div>
    </article>
  )
})

function CopyAnswer({ text }: { text: string }) {
  const [done, setDone] = useState(false)
  const { error } = useApp()
  return (
    <IconButton
      className="small"
      label={done ? 'Copied' : 'Copy answer'}
      onClick={() => {
        navigator.clipboard
          .writeText(text)
          .then(() => {
            setDone(true)
            window.setTimeout(() => setDone(false), 1600)
          })
          .catch(error)
      }}
    >
      {done ? <Check size={14} /> : <Copy size={14} />}
    </IconButton>
  )
}

export function BookLookups({
  lookups,
  go,
}: {
  lookups: BookLookup[]
  go: ReferenceActions['go']
}) {
  const [open, setOpen] = useState(false)
  const icons = { contents: BookOpen, text: FileText, visual: Image, search: Search }
  const labels = {
    contents: 'Table of contents',
    text: 'Read text',
    visual: 'Viewed image',
    search: 'Searched',
  }
  return (
    <Pop
      open={open}
      onOpenChange={setOpen}
      label="Book lookups"
      className="lookup-pop"
      side="top"
      align="start"
      trigger={
        <IconButton className="small" label="Book lookups">
          <BookOpenCheck size={15} />
        </IconButton>
      }
    >
      <h3>Book lookups</h3>
      <div className="lookup-rows">
        {lookups.map(({ kind, locations, query }, i) => {
          const Icon = icons[kind]
          return (
            <div key={i} className="lookup-row">
              <Icon size={15} />
              <div className="grow">
                <div className="lookup-name">
                  {labels[kind]}
                  {query ? ' “' + query + '”' : ''}
                </div>
                {locations.length > 0 ? (
                  <div className="lookup-pages">
                    {locations.map((loc) => (
                      <button
                        type="button"
                        key={loc.page}
                        aria-label={'Go to lookup on page ' + loc.page}
                        onClick={() => {
                          setOpen(false)
                          go(loc)
                        }}
                      >
                        p. {loc.page}
                      </button>
                    ))}
                  </div>
                ) : (
                  kind === 'search' && <small>No matches</small>
                )}
              </div>
            </div>
          )
        })}
      </div>
      <p>These are the lookups Codex made in this book while answering.</p>
    </Pop>
  )
}

// Keep completed answers stable while a new question is being typed. Saving
// a note can change the footer without re-parsing every Markdown reply.
const AnswerText = memo(function AnswerText({
  message,
  go,
  error,
}: {
  message: Pick<Message, 'text' | 'citations'>
  go: ReferenceActions['go']
  error: (e: unknown) => void
}) {
  return (
    <div className="chat-markdown">
      <Markdown
        skipHtml
        remarkPlugins={[remarkGfm, remarkMath, pageLinks]}
        rehypePlugins={[
          [rehypeKatex, { strict: false, trust: false, maxSize: 20, maxExpand: 700 }],
        ]}
        components={{
          a: ({ children, href }) => {
            if (href?.startsWith('#folio-page-')) {
              const page = Number(href.slice(12))
              const location = message.citations?.find((c) => c.page === page)
              return location ? (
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
              <a
                href={href}
                title={href}
                onClick={(e) => {
                  e.preventDefault()
                  void window.folio.openLink(href).catch(error)
                }}
              >
                {children}
              </a>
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
          input: ({ checked }) => <input type="checkbox" checked={!!checked} readOnly disabled />,
        }}
      >
        {message.text}
      </Markdown>
    </div>
  )
})

export const Answer = memo(function Answer({
  message,
  go,
  footer,
}: {
  message: Pick<Message, 'text' | 'citations' | 'model' | 'interrupted' | 'lookups'>
  go: ReferenceActions['go']
  footer?: ReactNode
}) {
  const { error } = useApp()
  return (
    <article className="chat-answer" aria-label="Codex reply">
      <AnswerText message={message} go={go} error={error} />
      {message.model && (
        <div className="answer-actions">
          <CopyAnswer text={message.text} />
          {footer}
          {!!message.lookups?.length && <BookLookups lookups={message.lookups} go={go} />}
          <span className="grow" />
          <span className="ellipsis">
            {message.interrupted ? 'Partial reply · ' : ''}
            {message.model}
          </span>
        </div>
      )}
    </article>
  )
})
