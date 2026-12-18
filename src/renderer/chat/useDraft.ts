import { useCallback, useEffect, useRef, useState } from 'react'
import type { ChatDraft, ChatOptions } from '../../shared/model'
import { useApp } from '../state'

const empty: ChatDraft = { text: '', sharePage: true }

// Keep the draft and conversation options across restarts without silently
// sharing a file, screenshot or selection when the reader returns.
export function useDraft(bookId: string) {
  const { error } = useApp()
  const chat = useRef('')
  const saved = useRef(empty)
  const [draft, setDraft] = useState(empty)
  const current = useRef(empty)
  const timer = useRef<number | undefined>(undefined)
  const flush = useCallback(() => {
    clearTimeout(timer.current)
    if (!chat.current || current.current === saved.current) return
    const next = current.current
    saved.current = next
    void window.folio.saveChatDraft(bookId, chat.current, next).catch(error)
  }, [bookId, error])
  useEffect(() => {
    window.addEventListener('beforeunload', flush)
    return () => {
      window.removeEventListener('beforeunload', flush)
      flush()
    }
  }, [flush])
  const restore = useCallback((id: string, value: ChatDraft = empty) => {
    clearTimeout(timer.current)
    chat.current = id
    saved.current = current.current = value
    setDraft(value)
  }, [])
  const change = (patch: Partial<ChatDraft>) => {
    current.current = { ...current.current, ...patch }
    setDraft(current.current)
    clearTimeout(timer.current)
    if (!current.current.text || patch.sharePage !== undefined || patch.options) flush()
    else timer.current = window.setTimeout(flush, 240)
  }
  return {
    flush,
    restore,
    options: draft.options,
    setOptions: (options: ChatOptions) => change({ options }),
    value: draft.text,
    setValue: (text: string | ((value: string) => string)) =>
      change({ text: typeof text === 'string' ? text : text(current.current.text) }),
    sharePage: draft.sharePage,
    setSharePage: (sharePage: boolean) => change({ sharePage }),
  }
}
