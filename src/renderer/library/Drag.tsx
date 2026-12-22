import { useEffect, useRef, useState } from 'react'
import type { PointerEvent as ReactPointerEvent } from 'react'
import type { Book, Folder } from '../../shared/model'
import { FolderIcon, useCurrent } from '../components/UI'
import { Cover } from './Cover'

export type DragSubject = { kind: 'book' | 'folder'; id: string }
export type Destination = { type: 'put' | 'reorder'; id: string; after: boolean }
export type Drag = { item: DragSubject; to?: Destination }
interface Start {
  x: number
  y: number
  subject: DragSubject
  started: boolean
  pointer: number
}
const sameTarget = (a?: Destination, b?: Destination) =>
  a?.id === b?.id && a?.type === b?.type && a?.after === b?.after

function targetAt(x: number, y: number, kind: DragSubject['kind']): Destination | undefined {
  const el = document.elementFromPoint(x, y)
  const zone = el?.closest<HTMLElement>('[data-drop-folder]')
  if (kind === 'book' && zone?.dataset.dropFolder)
    return { type: 'put', id: zone.dataset.dropFolder, after: false }
  const sibling = el?.closest<HTMLElement>(kind === 'book' ? '[data-book-id]' : '[data-folder-id]')
  if (!sibling) return
  const rect = sibling.getBoundingClientRect()
  const after =
    kind === 'folder' || sibling.matches('.book-row')
      ? y > rect.top + rect.height / 2
      : x > rect.left + rect.width / 2
  return {
    type: 'reorder',
    id: kind === 'book' ? sibling.dataset.bookId! : sibling.dataset.folderId!,
    after,
  }
}

/** Internal moves use a pointer threshold and hit testing. Native file drops
 * from Finder keep their own DataTransfer, even above a draggable cover. */
export function useDrag(onDrop: (drag: Drag) => void, onClickCancel: () => void) {
  const [drag, setDrag] = useState<Drag>()
  const started = useRef<Start | null>(null)
  const preview = useRef<HTMLDivElement>(null)
  const point = useRef({ x: 0, y: 0 })
  const drop = useCurrent(onDrop),
    cancel = useCurrent(onClickCancel)
  useEffect(() => {
    let frame = 0
    function update() {
      const start = started.current
      if (!start?.started) return
      const { x, y } = point.current
      if (preview.current)
        preview.current.style.transform =
          'translate3d(' + (x + 10) + 'px,' + (y - 28) + 'px,0) rotate(-6deg)'
      const to = targetAt(x, y, start.subject.kind)
      setDrag((old) => (old && sameTarget(old.to, to) ? old : { item: start.subject, to }))
      // Only scroll the column under the pointer. A folder stays on its own side.
      const tabs = document.querySelector<HTMLElement>('.shelf-tabs')
      const bounds = tabs?.getBoundingClientRect()
      if (tabs && bounds && x >= bounds.left && x <= bounds.right) {
        if (y >= bounds.top - 8 && y < bounds.top + 16) tabs.scrollTop -= 7
        if (y > bounds.bottom - 16 && y <= bounds.bottom + 8) tabs.scrollTop += 7
      } else if (start.subject.kind === 'book') {
        const viewport = document.querySelector<HTMLElement>('.shelf-scroll')
        if (viewport) {
          const rect = viewport.getBoundingClientRect()
          if (x >= rect.left && y > rect.bottom - 52) viewport.scrollTop += 12
          if (x >= rect.left && y < rect.top + 42 && y > rect.top - 8) viewport.scrollTop -= 12
        }
      }
      frame = requestAnimationFrame(update)
    }
    function finish(event?: PointerEvent) {
      const start = started.current
      if (!start || (event && event.pointerId !== start.pointer)) return
      started.current = null
      cancelAnimationFrame(frame)
      if (!start.started) return
      document.body.classList.remove('dragging')
      setDrag(undefined)
      cancel.current()
      if (event)
        drop.current({
          item: start.subject,
          to: targetAt(event.clientX, event.clientY, start.subject.kind),
        })
    }
    function move(e: PointerEvent) {
      const start = started.current
      if (!start || start.pointer !== e.pointerId) return
      point.current = { x: e.clientX, y: e.clientY }
      if (!start.started) {
        if (Math.hypot(start.x - e.clientX, start.y - e.clientY) < 6) return
        start.started = true
        document.body.classList.add('dragging')
        update()
      }
      e.preventDefault()
    }
    const key = (e: KeyboardEvent) => {
      if (e.key === 'Escape') finish()
    }
    const reset = () => finish()
    window.addEventListener('keydown', key)
    window.addEventListener('blur', reset)
    window.addEventListener('pointermove', move, { passive: false })
    window.addEventListener('pointerup', finish)
    window.addEventListener('pointercancel', reset)
    return () => {
      cancelAnimationFrame(frame)
      document.body.classList.remove('dragging')
      window.removeEventListener('keydown', key)
      window.removeEventListener('blur', reset)
      window.removeEventListener('pointermove', move)
      window.removeEventListener('pointerup', finish)
      window.removeEventListener('pointercancel', reset)
    }
  }, [drop, cancel])
  const begin = (e: ReactPointerEvent, subject: DragSubject) => {
    if (e.button !== 0 || e.ctrlKey || !e.isPrimary || e.metaKey || e.shiftKey) return
    started.current = { subject, x: e.clientX, y: e.clientY, pointer: e.pointerId, started: false }
  }
  return { drag, begin, preview, point }
}

export function DragPreview({
  book,
  folder,
  count,
  label,
}: {
  book?: Book
  folder?: Folder
  count: number
  label?: string
}) {
  return (
    <>
      {book && (
        <div className="drag-cover">
          <Cover book={book} />
          {count > 1 && <span>{count}</span>}
        </div>
      )}
      {folder && (
        <div className="drag-folder">
          <FolderIcon color={folder.color} />
          {folder.name}
        </div>
      )}
      {label && <div className="drag-caption">{label}</div>}
    </>
  )
}
