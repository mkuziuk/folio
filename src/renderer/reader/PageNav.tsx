import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import { ArrowRight, ChevronLeft, ChevronRight, MoveLeft, MoveRight } from 'lucide-react'
import { clamp } from '../../shared/model'
import { formatLabelRange, labeledPage, lookupLabel } from '../../shared/pageLabels'
import type { Location, ReaderSettings } from '../../shared/model'
import { IconButton, Pop, useCurrent } from '../components/UI'
import { RangeControl } from './Appearance'
import { fontStack } from './FlowView'
import { papers } from './Paper'
import { PageNumbering } from './PageNumbering'
import type { ReadingState, ViewPort } from './viewer'
import { pageChapter } from './viewer'

type PreviewProps = {
  port: ViewPort
  reading: ReadingState
  fixed: boolean
  settings: ReaderSettings
}

function PagePreview({
  port,
  reading,
  fixed,
  settings,
  page,
  dragging,
  problem,
}: PreviewProps & { page: number; dragging: boolean; problem?: string }) {
  const content = useRef<HTMLDivElement>(null)
  const rotation = port.pageRotation?.(page)
  useLayoutEffect(() => {
    const host = content.current
    if (!host || problem) return
    const controller = new AbortController()
    const { signal } = controller
    host.setAttribute('aria-busy', 'true')
    // Keep the last complete frame during a drag. A renderer may finish
    // after cancellation, so it only ever draws into a detached surface.
    if (!dragging) host.replaceChildren()
    const show = (result: Node | string) => {
      if (signal.aborted) return
      host.replaceChildren(result)
      host.setAttribute('aria-busy', 'false')
    }
    void port.preview(page, signal).then(show, () => show('Preview unavailable'))
    return () => controller.abort()
  }, [port, reading, page, rotation, problem, dragging])
  const paper = papers[settings.theme]
  const available = Math.min(200, window.innerHeight - 240)
  const lines = clamp(Math.floor(available / (settings.fontSize * settings.lineHeight)), 1, 4)
  return (
    <div
      className="page-preview"
      data-kind={fixed ? 'fixed' : 'flow'}
      style={
        fixed
          ? undefined
          : {
              height: 'calc(' + lines + 'lh + 24px)',
              background: paper.bg,
              color: paper.ink,
              fontFamily: fontStack(settings.font),
              fontSize: settings.fontSize,
              lineHeight: settings.lineHeight,
              letterSpacing: settings.spacing + 'em',
              hyphens: settings.hyphenate ? 'auto' : 'manual',
            }
      }
    >
      {problem ? (
        <p role="status" className="number-error">
          {problem}
        </p>
      ) : (
        <div
          ref={content}
          className="preview-content"
          dir={fixed ? undefined : 'auto'}
          style={fixed ? undefined : { WebkitLineClamp: lines }}
          role={fixed ? 'img' : 'group'}
          aria-label={'Preview of ' + labeledPage(page, reading.pageLabels)}
        />
      )}
    </div>
  )
}

function PageForm({
  reading,
  port,
  settings,
  fixed,
  go,
}: PreviewProps & { go: (loc: Location) => void }) {
  const {
    position: { page, pages },
    chapters,
    pageLabels: labels,
  } = reading
  // A slider position is unambiguous even if its printed label repeats.
  const [input, setInput] = useState<number | string>(page)
  const [thumb, setThumb] = useState<number>()
  const latest = useCurrent(thumb)
  const dragging = thumb !== undefined
  const [useLabels, setUseLabels] = useState(false)
  const field = useRef<HTMLInputElement>(null)
  const next = chapters.find((c) => c.page > page)
  const previous = chapters.findLast((c) => c.page < page)
  const named =
    useLabels && labels && typeof input === 'string' ? lookupLabel(input, labels) : undefined
  const target = named ? (named.page ?? page) : clamp(Number(input), 1, pages)
  const problem = named?.problem ?? (input === '' ? 'Enter a page number.' : undefined)
  // PDF.js paints on an animation frame. Cancelling on every pointer event
  // can starve it for the entire drag. Sample destinations independently of
  // the thumb and always flush the exact position on release.
  useLayoutEffect(() => {
    if (!dragging) return
    const sample = () => {
      if (latest.current !== undefined) setInput(latest.current)
    }
    const timer = window.setInterval(sample, 65)
    const finish = () => {
      sample()
      setThumb(undefined)
    }
    window.addEventListener('blur', finish)
    window.addEventListener('pointerup', finish)
    window.addEventListener('pointercancel', finish)
    return () => {
      clearInterval(timer)
      window.removeEventListener('blur', finish)
      window.removeEventListener('pointerup', finish)
      window.removeEventListener('pointercancel', finish)
    }
  }, [dragging, latest])
  useEffect(() => {
    const id = requestAnimationFrame(() => {
      field.current?.focus()
      field.current?.select()
    })
    return () => cancelAnimationFrame(id)
  }, [useLabels])
  return (
    <form
      onPointerDown={(e) => {
        if (e.button === 0 && e.target instanceof HTMLInputElement && e.target.type === 'range')
          setThumb(e.target.valueAsNumber)
      }}
      onKeyDown={(e) => {
        if (
          e.key === 'Enter' &&
          e.target instanceof HTMLInputElement &&
          e.target.type === 'range'
        ) {
          e.preventDefault()
          e.currentTarget.requestSubmit()
        }
      }}
      onSubmit={(e) => {
        e.preventDefault()
        if (!problem) go({ page: thumb ?? target })
      }}
    >
      <PagePreview
        port={port}
        reading={reading}
        fixed={fixed}
        settings={settings}
        page={target}
        dragging={dragging}
        problem={problem}
      />
      {labels && (
        <PageNumbering
          labels={useLabels}
          change={(mode) => {
            if (mode === useLabels) return
            setInput(target)
            setUseLabels(mode)
          }}
        />
      )}
      <div className="page-entry">
        <span>{useLabels ? 'Label' : 'Page'}</span>
        <input
          aria-label={useLabels ? 'Page label' : 'Page number'}
          ref={field}
          value={
            typeof input === 'string' ? input : useLabels && labels ? labels[target - 1] : target
          }
          onKeyDown={(e) => {
            if (e.nativeEvent.isComposing || (e.key !== 'ArrowUp' && e.key !== 'ArrowDown')) return
            e.preventDefault()
            setInput(clamp(target + (e.key === 'ArrowUp' ? 1 : -1), 1, pages))
          }}
          inputMode={useLabels ? 'text' : 'numeric'}
          onChange={(e) =>
            setInput(
              useLabels
                ? e.target.value.slice(0, 64)
                : e.target.value.replace(/\D/g, '').slice(0, 7),
            )
          }
        />
        <span>{useLabels ? (problem ? 'PDF —' : 'PDF ' + target) : 'of ' + pages}</span>
        <button className="go-page" aria-label="Go" type="submit" disabled={!!problem}>
          <ArrowRight size={16} />
        </button>
      </div>
      <RangeControl
        label="Page"
        min={1}
        max={pages}
        step={1}
        value={thumb ?? target}
        change={dragging ? setThumb : setInput}
      />
      <div className="chapter-preview">
        <span className="ellipsis">
          {pageChapter(chapters, port.locationFor(target)) || 'Page ' + target}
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
  )
}

export function PageNav({
  port,
  fixed,
  settings,
  reading,
  chapter,
  paginating,
  open,
  setOpen,
  turn,
  jump,
}: {
  port: ViewPort | null
  reading?: ReadingState
  chapter?: string
  settings: ReaderSettings
  fixed: boolean
  paginating: boolean
  open: boolean
  setOpen: (v: boolean) => void
  turn: (delta: number) => void
  jump: (loc: Location) => void
}) {
  const { page = 1, pages = 1 } = reading?.position ?? {}
  const labels = reading?.pageLabels
  const spread = reading?.spread ?? 1
  const label = spread === 2 && page < pages ? page + '–' + (page + 1) : page
  const count = reading ? label + ' of ' + pages : '…'
  const printed = labels ? formatLabelRange(page, Math.min(pages, page + spread - 1), labels) : ''
  const pageLabel = printed !== String(label) ? printed : ''
  const go = (dest: Location) => {
    jump(dest)
    setOpen(false)
  }
  return (
    <div className="page-nav">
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
            aria-description={[chapter, count, pageLabel].filter(Boolean).join(' · ')}
            disabled={paginating || !reading}
            aria-busy={paginating}
          >
            {chapter && (
              <>
                <span className="page-chapter ellipsis" title={chapter} dir="auto">
                  {chapter}
                </span>
                <span className="page-separator"> · </span>
              </>
            )}
            <span className="page-count">{count}</span>
            {pageLabel && (
              <span className="book-page-label ellipsis" title={'Page label ' + pageLabel}>
                {' '}
                · {pageLabel}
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
        {reading && port && (
          <PageForm reading={reading} port={port} settings={settings} fixed={fixed} go={go} />
        )}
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
    </div>
  )
}
