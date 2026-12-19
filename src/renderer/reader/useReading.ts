import { useCallback, useLayoutEffect, useRef, useState, type RefObject } from 'react'
import type { Book, Position } from '../../shared/model'
import { useApp } from '../state'
import type { ReadingState, ViewPort } from './viewer'

/** One saved text offset per book. Coalesce wheel events but flush on navigation
 * and on window close so that the last visible passage survives a relaunch. */
export function useReading(book: Book, port: RefObject<ViewPort | null>) {
  const [reading, setReading] = useState<ReadingState>()
  const { update } = useApp()
  const pending = useRef<Position | null>(null)
  const timer = useRef<number | undefined>(undefined)
  const flush = useCallback(() => {
    clearTimeout(timer.current)
    if (!pending.current) return
    const position = pending.current
    pending.current = null
    void update({ type: 'edit', ids: [book.id], changes: { position, opened: Date.now() } })
  }, [update, book.id])
  const report = useCallback(
    (state: ReadingState) => {
      setReading(state)
      pending.current = state.position
      clearTimeout(timer.current)
      timer.current = window.setTimeout(flush, 450)
    },
    [flush],
  )
  useLayoutEffect(() => {
    const leave = () => {
      port.current?.finishNavigation?.()
      flush()
    }
    window.addEventListener('beforeunload', leave)
    return () => {
      window.removeEventListener('beforeunload', leave)
      leave()
    }
  }, [flush, port])
  return { reading, report }
}
