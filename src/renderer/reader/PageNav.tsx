import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import { ArrowRight, ChevronLeft, ChevronRight, MoveLeft, MoveRight } from 'lucide-react'
import { clamp } from '../../shared/model'
import { formatLabelRange, lookupLabel } from '../../shared/pageLabels'
import type { Location } from '../../shared/model'
import { IconButton, Pop } from '../components/UI'
import { RangeControl } from './Appearance'
import { PageNumbering } from './PageNumbering'
import type { ReadingState, ViewPort } from './viewer'
import { chapterAt } from './viewer'

function PagePreview({
  port,
  fixed,
  reading,
  page,
}: {
  port: ViewPort
  fixed: boolean
  reading: ReadingState
  page: number
}) {
  const box = useRef<HTMLDivElement>(null)
  // A reflow can change the excerpt without changing the selected page number.
  useLayoutEffect(() => {
    const host = box.current!
    const controller = new AbortController()
    const { signal } = controller
    void port.preview(page, signal).then(
      (content) => {
        if (!signal.aborted) host.replaceChildren(content)
      },
      () => {
        if (!signal.aborted) host.textContent = 'Preview unavailable'
      },
    )
    return () => {
      controller.abort()
      host.replaceChildren()
    }
  }, [port, page, reading])
  return <div ref={box} className={'page-preview ' + (fixed ? 'fixed' : 'flow')} />
}

export function PageNav({
  port,
  fixed,
  reading,
  paginating,
  open,
  setOpen,
  turn,
  jump,
}: {
  port: ViewPort | null
  fixed: boolean
  reading?: ReadingState
  paginating: boolean
  open: boolean
  setOpen: (v: boolean) => void
  turn: (delta: number) => void
  jump: (loc: Location) => void
}) {
  const { page = 1, pages = 1 } = reading?.position ?? {}
  const chapters = reading?.chapters ?? []
  // A slider selection is always a file position, even for blank or repeated PDF labels.
  const [input, setInput] = useState<string | number>(page)
  const [pending, setPending] = useState<number>()
  const lastSample = useRef(0)
  const [useLabels, setUseLabels] = useState(false)
  const labels = reading?.pageLabels
  const field = useRef<HTMLInputElement>(null)
  const spread = reading?.spread ?? 1
  const label = spread === 2 && page < pages ? page + '–' + (page + 1) : page
  const next = chapters.find((c) => c.page > page)
  const previous = chapters.findLast((c) => c.page < page)
  const named =
    typeof input === 'string' && useLabels && labels ? lookupLabel(input, labels) : undefined
  const numeric = typeof input === 'number' ? input : parseInt(input)
  const target = named ? (named.page ?? page) : clamp(numeric || page, 1, pages)
  const value = typeof input === 'number' && useLabels && labels ? labels[target - 1] : input
  const printed = labels ? formatLabelRange(page, Math.min(pages, page + spread - 1), labels) : ''
  useLayoutEffect(() => {
    if (!open) return
    setPending(undefined)
    setUseLabels(false)
    setInput(page)
  }, [open, page])
  useEffect(() => {
    if (!open) return
    const id = requestAnimationFrame(() => {
      field.current?.focus()
      field.current?.select()
    })
    return () => cancelAnimationFrame(id)
  }, [open, page, useLabels])
  // Follow every thumb movement, but sample the number and preview together
  // so a continuous drag gives the renderer time to finish intermediate pages.
  useEffect(() => {
    if (!open || pending === undefined) return
    const timer = window.setTimeout(
      () => {
        lastSample.current = performance.now()
        setInput(pending)
        setPending(undefined)
      },
      Math.max(0, lastSample.current + 85 - performance.now()),
    )
    return () => clearTimeout(timer)
  }, [pending, open])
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
            disabled={paginating}
            aria-busy={paginating}
          >
            {paginating && '…'}
            {reading && label + ' of ' + pages}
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
          onPointerUp={() => {
            if (pending === undefined) return
            setInput(pending)
            setPending(undefined)
          }}
          onSubmit={(e) => {
            e.preventDefault()
            if (!named?.problem || pending !== undefined) go({ page: pending ?? target })
          }}
        >
          {named?.problem ? (
            <div className="page-preview">
              <p role="status" className="number-error">
                {named.problem}
              </p>
            </div>
          ) : (
            port &&
            reading && <PagePreview port={port} fixed={fixed} reading={reading} page={target} />
          )}
          {labels && (
            <PageNumbering
              labels={useLabels}
              change={(mode) => {
                if (mode === useLabels) return
                setInput(pending ?? target)
                setPending(undefined)
                setUseLabels(mode)
              }}
            />
          )}
          <div className="page-entry">
            <span>{useLabels ? 'Label' : 'Page'}</span>
            <input
              aria-label={useLabels ? 'Page label' : 'Page number'}
              ref={field}
              value={value}
              inputMode={useLabels ? 'text' : 'numeric'}
              onChange={(e) => {
                setPending(undefined)
                setInput(
                  useLabels
                    ? e.target.value.slice(0, 64)
                    : e.target.value.replace(/\D/g, '').slice(0, 7),
                )
              }}
            />
            <span>{useLabels ? (named?.problem ? 'PDF —' : 'PDF ' + target) : 'of ' + pages}</span>
            <button className="go-page" aria-label="Go" type="submit" disabled={!!named?.problem}>
              <ArrowRight size={16} />
            </button>
          </div>
          <RangeControl
            label="Page"
            min={1}
            max={pages}
            step={1}
            value={pending ?? target}
            change={setPending}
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
