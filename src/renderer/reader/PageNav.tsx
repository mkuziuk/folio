import { useEffect, useRef, useState } from 'react'
import { ArrowRight, ChevronLeft, ChevronRight, MoveLeft, MoveRight } from 'lucide-react'
import { clamp } from '../../shared/model'
import { formatLabelRange, lookupLabel } from '../../shared/pageLabels'
import type { Location } from '../../shared/model'
import { IconButton, Pop } from '../components/UI'
import { RangeControl } from './Appearance'
import { PageNumbering } from './PageNumbering'
import type { ReadingState } from './viewer'
import { chapterAt } from './viewer'

export function PageNav({
  reading,
  showChapterTitle,
  paginating,
  open,
  setOpen,
  turn,
  jump,
}: {
  reading?: ReadingState
  showChapterTitle: boolean
  paginating: boolean
  open: boolean
  setOpen: (v: boolean) => void
  turn: (delta: number) => void
  jump: (loc: Location) => void
}) {
  const { page = 1, pages = 1 } = reading?.position ?? {}
  const chapters = reading?.chapters ?? []
  const [input, setInput] = useState('')
  const [useLabels, setUseLabels] = useState(false)
  const labels = reading?.pageLabels
  const field = useRef<HTMLInputElement>(null)
  const spread = reading?.spread ?? 1
  const label = spread === 2 && page < pages ? page + '–' + (page + 1) : page
  // Standard Ebooks prefixes named chapters with a Roman numeral, e.g. “I: Loomings”.
  const title = showChapterTitle
    ? reading?.position.chapter.trim().replace(/^[IVXLCDM]+:\s+/, '')
    : ''
  const count = reading && label + ' of ' + pages
  const next = chapters.find((c) => c.page > page)
  const previous = chapters.findLast((c) => c.page < page)
  const named = useLabels && labels ? lookupLabel(input, labels) : undefined
  const target = named ? (named.page ?? page) : clamp(parseInt(input) || page, 1, pages)
  const printed = labels ? formatLabelRange(page, Math.min(pages, page + spread - 1), labels) : ''
  useEffect(() => {
    if (!open) return
    setUseLabels(false)
    setInput(String(page))
  }, [open, page])
  useEffect(() => {
    if (!open) return
    const id = requestAnimationFrame(() => {
      field.current?.focus()
      field.current?.select()
    })
    return () => cancelAnimationFrame(id)
  }, [open, page, useLabels])
  const go = (dest: Location) => {
    jump(dest)
    setOpen(false)
  }
  return (
    <>
      <IconButton
        label="Previous page"
        shortcut="←"
        disabled={!paginating && (reading?.scrolling ? !reading.scrolling.canPrev : page <= 1)}
        onClick={() => turn(-1)}
      >
        <ChevronLeft size={17} />
      </IconButton>
      <Pop
        trigger={
          <button
            className="page-number"
            aria-label="Go to page"
            aria-description={title ? title + ' · ' + count : count}
            disabled={paginating}
            aria-busy={paginating}
          >
            {paginating && '…'}
            {title && (
              <>
                <bdi className="page-chapter ellipsis" title={title}>
                  {title}
                </bdi>
                <span className="page-separator"> · </span>
              </>
            )}
            {count && <span>{count}</span>}
            {printed && printed !== String(label) && (
              <span className="book-page-label ellipsis" title={'Page label ' + printed}>
                {' '}
                · {printed}
              </span>
            )}
          </button>
        }
        open={open}
        onOpenChange={setOpen}
        align="center"
        side="top"
        className="page-pop"
        label="Go to page"
      >
        <form
          onSubmit={(e) => {
            e.preventDefault()
            if (!named?.problem) go({ page: target })
          }}
        >
          {labels && (
            <PageNumbering
              labels={useLabels}
              change={(mode) => {
                if (mode === useLabels) return
                setInput(mode ? labels[target - 1] : String(target))
                setUseLabels(mode)
              }}
            />
          )}
          <div className="page-entry">
            <span>{useLabels ? 'Label' : 'Page'}</span>
            <input
              aria-label={useLabels ? 'Page label' : 'Page number'}
              ref={field}
              value={input}
              inputMode={useLabels ? 'text' : 'numeric'}
              onChange={(e) =>
                setInput(
                  useLabels
                    ? e.target.value.slice(0, 64)
                    : e.target.value.replace(/\D/g, '').slice(0, 7),
                )
              }
            />
            <span>{useLabels ? (named?.page ? 'PDF ' + target : 'PDF —') : 'of ' + pages}</span>
            <button className="go-page" aria-label="Go" type="submit" disabled={!!named?.problem}>
              <ArrowRight size={16} />
            </button>
          </div>
          {named?.problem && (
            <p role="status" className="number-error">
              {named.problem}
            </p>
          )}
          <RangeControl
            label="Page"
            min={1}
            max={pages}
            step={1}
            value={target}
            change={(n) => setInput(useLabels && labels ? labels[n - 1] : String(n))}
          />
          <div className="chapter-preview">
            <span className="ellipsis">
              {chapterAt(chapters, { page: target }) || 'Page ' + target}
            </span>
            <span>{Math.round((target / pages) * 100)}%</span>
          </div>
          {chapters.length > 1 && (
            <div className="jump-chapters">
              <button type="button" disabled={!previous} onClick={() => previous && go(previous)}>
                <MoveLeft size={15} />
                Previous chapter
              </button>
              <button type="button" disabled={!next} onClick={() => next && go(next)}>
                Next chapter
                <MoveRight size={15} />
              </button>
            </div>
          )}
        </form>
      </Pop>
      <IconButton
        label="Next page"
        shortcut="→"
        disabled={
          !paginating && (reading?.scrolling ? !reading.scrolling.canNext : page + spread > pages)
        }
        onClick={() => turn(1)}
      >
        <ChevronRight size={17} />
      </IconButton>
    </>
  )
}
