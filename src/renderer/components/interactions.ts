import { useRef } from 'react'

export const cx = (...values: (string | false | null | undefined)[]) =>
  values.filter(Boolean).join(' ')
export function useCurrent<T>(value: T) {
  const current = useRef(value)
  current.current = value
  return current
}
export function isTyping(target: EventTarget | null) {
  return (
    target instanceof Element &&
    !!target.closest('input,textarea,[contenteditable=true],[role=textbox]')
  )
}
