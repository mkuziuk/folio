import { Check, ChevronLeft, ChevronRight, PenLine, Plus } from 'lucide-react'
import { pageSize, type CanvasList as Choices } from '../../shared/tablet'
import './canvas-list.css'

export function CanvasList({
  list,
  choose,
  load,
}: {
  list?: Choices
  choose: (key: string) => void
  load: (offset: number) => void
}) {
  if (!list)
    return (
      <div className="canvas-list-loading" role="status">
        Loading canvases…
      </div>
    )
  const { choices, blank, offset, more } = list
  return (
    <div className="canvas-list">
      <div className="canvas-list-heading">
        <strong>Canvas notes</strong>
        {(!!offset || more) && (
          <div>
            <button
              aria-label="Previous canvases"
              disabled={!offset}
              onClick={() => load(Math.max(0, offset - pageSize))}
            >
              <ChevronLeft size={17} />
            </button>
            <button
              aria-label="More canvases"
              disabled={!more}
              onClick={() => load(offset + pageSize)}
            >
              <ChevronRight size={17} />
            </button>
          </div>
        )}
      </div>
      {blank && (
        <button className="canvas-list-new" onClick={() => choose(blank.key)}>
          <Plus size={18} />
          New canvas on p. {blank.page}
        </button>
      )}
      <div className="canvas-choices" key={offset}>
        {choices.map(({ key, page, label, preview, active }) => (
          <button key={key} aria-current={active ? 'true' : undefined} onClick={() => choose(key)}>
            <span className="canvas-thumb">
              {preview ? <img alt="" src={preview} /> : <PenLine size={17} />}
            </span>
            <span className="canvas-caption">
              <strong>{label}</strong>
              <small>Page {page}</small>
            </span>
            {active && <Check size={17} strokeWidth={2.2} />}
          </button>
        ))}
      </div>
    </div>
  )
}
