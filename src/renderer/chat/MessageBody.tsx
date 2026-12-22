import { memo, useEffect, useLayoutEffect, useRef, useState } from 'react'
import { labeledPage } from '../../shared/pageLabels'
import type { ReactNode } from 'react'
import { MarkdownView } from '../components/MarkdownView'
import {
  ArrowUpRight,
  BookOpen,
  BookOpenCheck,
  Check,
  Copy,
  FileText,
  FolderOpen,
  Image,
  Pin,
  PinOff,
  Plus,
  Quote,
  Search,
  X,
} from 'lucide-react'
import type { BookLookup, Clip, Location, Message } from '../../shared/model'
import { isBookClip } from '../../shared/model'
import { QuotePreview, quoteCaption, showReply } from './ReplyQuote'
import { ChatVisual } from './ChatVisual'
import { Busy, cx, IconButton, Pop } from '../components/UI'
import { useApp } from '../state'
import type { ViewPort } from '../reader/viewer'
export type ReferenceActions = { go: (location: Location) => void; zoom: (clip: Clip) => void }

export function ClipIcon({ clip }: { clip: Clip }) {
  return clip.image ? (
    <Image size={14} />
  ) : clip.kind === 'text' || clip.kind === 'reply' ? (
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
          <img
            src={clip.image}
            alt={clip.kind === 'file' ? clip.label : 'Attached book illustration'}
          />
        </button>
      )}
      {clip.document && (
        <small>
          {clip.document.pages}{' '}
          {clip.document.kind === 'pdf'
            ? clip.document.pages === 1
              ? 'PDF page'
              : 'PDF pages'
            : clip.document.pages === 1
              ? 'text section'
              : 'text sections'}{' '}
          · {clip.document.kind === 'pdf' ? 'First page preview' : 'Text preview'}
        </small>
      )}
      {clip.kind === 'reply' ? (
        <QuotePreview clip={clip} />
      ) : (
        text && (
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
        )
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
            <span className="ellipsis">
              {clip.kind === 'reply' ? quoteCaption(clip) : clip.label}
            </span>
          </button>
        }
      >
        <div className="ref-title">
          <ClipIcon clip={clip} />
          <strong className="ellipsis">{clip.label}</strong>
          <span className="grow" />
          {clip.kind === 'reply' && clip.reply && (
            <button
              type="button"
              className="text-btn"
              onClick={() => {
                setOpen(false)
                showReply(clip)
              }}
            >
              Show reply <ArrowUpRight size={13} />
            </button>
          )}
          {isBookClip(clip) && (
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
          )}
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
      <MarkdownView text={message.text} />
      <CopyMessage label="Copy question" text={message.text} />
    </article>
  )
})

function CopyMessage({ label, text }: { label: string; text: string }) {
  const [done, setDone] = useState(false)
  const { error } = useApp()
  return (
    <IconButton
      className="small"
      label={done ? 'Copied' : label}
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

export const Answer = memo(function Answer({
  message,
  go,
  changes,
  footer,
  progress,
}: {
  message: Pick<
    Message,
    | 'id'
    | 'text'
    | 'visuals'
    | 'citations'
    | 'model'
    | 'interrupted'
    | 'lookups'
    | 'referenceSources'
  >
  go: ReferenceActions['go']
  changes?: ReactNode
  footer?: ReactNode
  progress?: string
}) {
  return (
    <article
      className={cx('chat-answer', progress && 'stream-answer')}
      aria-label="Codex reply"
      data-reply-id={message.id}
      aria-busy={!!progress}
    >
      {message.visuals?.map((visual, i) => (
        <ChatVisual key={i} visual={visual} />
      ))}
      {message.text && (
        <MarkdownView
          className="chat-markdown"
          text={message.text}
          citations={message.citations}
          go={go}
        />
      )}
      {progress && (
        <div className="codex-progress" role="status">
          <Busy size={13} />
          {progress}
        </div>
      )}
      {!!message.referenceSources?.length && (
        <div
          className="folder-sources"
          aria-label={
            message.referenceSources.some((s) => s.attachment)
              ? 'Document sources'
              : 'Folder sources'
          }
        >
          {message.referenceSources.map(({ name, pages, attachment }) => (
            <div key={JSON.stringify([name, attachment])}>
              {attachment ? <FileText size={13} /> : <FolderOpen size={13} />}
              <span>
                {name} · {/\.pdf$/i.test(name) ? 'PDF page' : 'Section'}
                {pages.length === 1 ? '' : 's'} {pages.join(', ')}
              </span>
            </div>
          ))}
        </div>
      )}
      {changes}
      {message.model && (
        <div className="answer-actions">
          {message.text && <CopyMessage label="Copy answer" text={message.text} />}
          {message.text && footer}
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
