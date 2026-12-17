import { useEffect, useState } from 'react'
import { ChevronDown, ChevronUp, X } from 'lucide-react'
import { clean } from '../../shared/model'
import { Busy, IconButton } from '../components/UI'
import { useApp } from '../state'
import { isCancelled, type Hit, type ViewPort } from './viewer'

export function useFind(port: ViewPort | null, panelOpen: boolean, pages: number, version: number) {
  const [query, changeQuery] = useState('')
  const [hits, setHits] = useState<Hit[]>([])
  const [index, select] = useState<number>()
  const [busy, setBusy] = useState(false)
  const { error } = useApp()
  const enabled = panelOpen || index !== undefined
  useEffect(() => {
    // Keep an in-progress search running after following an early match.
    if (!enabled || !port || !clean(query)) {
      setBusy(false)
      setHits([])
      return
    }
    const controller = new AbortController()
    setBusy(true)
    const update = (value: Hit[]) => {
      if (!controller.signal.aborted) setHits(value)
    }
    const handle = setTimeout(() => {
      void port
        .search(query, { signal: controller.signal, partial: update })
        .then(update)
        .catch((e) => {
          if (!isCancelled(e) && !controller.signal.aborted) error(e)
        })
        .finally(() => {
          if (!controller.signal.aborted) setBusy(false)
        })
    }, 140)
    return () => {
      clearTimeout(handle)
      controller.abort()
    }
  }, [port, enabled, query, error, pages, version])
  const close = () => {
    port?.clearFind()
    select(undefined)
  }
  const setQuery = (value: string) => {
    if (query === value) return
    close()
    setHits([])
    setBusy(!!clean(value))
    changeQuery(value)
  }
  return { query, setQuery, hits, index, select, close, busy }
}
export type FindState = ReturnType<typeof useFind>

export function FindBar({
  find,
  step,
  open,
}: {
  find: FindState
  step: (delta: number) => void
  open: () => void
}) {
  const { index, hits, query, busy, close } = find
  if (index === undefined) return null
  return (
    <div className="find-strip no-drag" role="group" aria-label="Search navigation">
      <button
        className="find-position"
        onClick={open}
        aria-label="Show search results"
        title={query}
      >
        <span className="ellipsis">{query}</span>
        <span>
          {hits.length
            ? Math.min(index + 1, hits.length) +
              ' of ' +
              hits.length +
              (hits.length >= 200 ? '+' : '')
            : busy
              ? 'Finding…'
              : 'No results'}
        </span>
        {busy && <Busy size={12} />}
      </button>
      <IconButton
        className="small"
        side="bottom"
        label="Previous match"
        shortcut="⇧ ↵"
        disabled={hits.length < 2}
        onClick={() => step(-1)}
      >
        <ChevronUp size={15} />
      </IconButton>
      <IconButton
        className="small"
        side="bottom"
        label="Next match"
        shortcut="↵"
        disabled={hits.length < 2}
        onClick={() => step(1)}
      >
        <ChevronDown size={15} />
      </IconButton>
      <IconButton
        className="small"
        side="bottom"
        label="Close search results"
        shortcut="Esc"
        onClick={close}
      >
        <X size={14} />
      </IconButton>
    </div>
  )
}
