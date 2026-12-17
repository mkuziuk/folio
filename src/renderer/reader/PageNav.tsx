import { useEffect, useRef, useState } from 'react'
import { ArrowRight, ChevronLeft, ChevronRight, MoveLeft, MoveRight } from 'lucide-react'
import { clamp } from '../../shared/model'
import type { Location } from '../../shared/model'
import { IconButton, Pop } from '../components/UI'
import { RangeControl } from './Appearance'
import type { ReadingState } from './viewer'
import { chapterAt } from './viewer'

export function PageNav({
  reading,
  open,
  setOpen,
  turn,
  jump,
}: {
  reading?: ReadingState
  open: boolean
  setOpen: (v: boolean) => void
  turn: (delta: number) => void
  jump: (loc: Location) => void
}) {
  const { page = 1, pages = 1 } = reading?.position ?? {}
  const chapters = reading?.chapters ?? []
  const [input, setInput] = useState('')
  const field = useRef<HTMLInputElement>(null)
  const spread = reading?.spread ?? 1
  const label = spread === 2 && page < pages ? page + '–' + (page + 1) : page
  const next = chapters.find((c) => c.page > page)
  const previous = chapters.findLast((c) => c.page < page)
  const target = clamp(parseInt(input) || page, 1, pages)
  useEffect(() => {
    if (!open) return
    setInput(String(page))
    const id = requestAnimationFrame(() => {
      field.current?.focus()
      field.current?.select()
    })
    return () => cancelAnimationFrame(id)
  }, [open, page])
  const go = (dest: Location) => {
    jump(dest)
    setOpen(false)
  }
  return (
    <>
      <IconButton
        label="Previous page"
        shortcut="←"
        disabled={reading?.scrolling ? !reading.scrolling.canPrev : page <= 1}
        onClick={() => turn(-1)}
      >
        <ChevronLeft size={17} />
      </IconButton>
      <Pop
        trigger={
          <button className="page-number" aria-label="Go to page">
            {reading && label + ' of ' + pages}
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
            go({ page: target })
          }}
        >
          <div className="page-entry">
            <span>Page</span>
            <input
              aria-label="Page number"
              ref={field}
              value={input}
              inputMode="numeric"
              onChange={(e) => setInput(e.target.value.replace(/\D/g, '').slice(0, 7))}
            />
            <span>of {pages}</span>
            <button className="go-page" aria-label="Go" type="submit">
              <ArrowRight size={16} />
            </button>
          </div>
          <RangeControl
            label="Page"
            min={1}
            max={pages}
            step={1}
            value={target}
            change={(n) => setInput(String(n))}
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
        disabled={reading?.scrolling ? !reading.scrolling.canNext : page + spread > pages}
        onClick={() => turn(1)}
      >
        <ChevronRight size={17} />
      </IconButton>
    </>
  )
}
