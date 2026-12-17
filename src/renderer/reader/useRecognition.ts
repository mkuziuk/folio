import { useEffect, useRef, useState } from 'react'
import type { RefObject } from 'react'
import { useApp } from '../state'
import { isCancelled, type ScanProgress, type ViewPort } from './viewer'

export type ScanJob = {
  progress?: ScanProgress
  active: boolean
  stopping: boolean
  version: number
  start: () => void
  stop: () => void
}

export function useRecognition(port: RefObject<ViewPort | null>, page?: number) {
  const { alert, error } = useApp()
  const [progress, setProgress] = useState<ScanProgress>()
  const [active, setActive] = useState(false)
  const [stopping, setStopping] = useState(false)
  const [version, setVersion] = useState(0)
  const [pages, setPages] = useState<number[]>([])
  const controller = useRef<AbortController | null>(null)
  useEffect(
    () => () => {
      controller.current?.abort()
    },
    [],
  )
  const recognizing = !!page && pages.includes(page)
  const recognize = async () => {
    if (!port.current?.recognize || recognizing || !page || controller.current) return
    setPages((jobs) => [...jobs, page])
    try {
      const lines = await port.current.recognize()
      if (port.current)
        alert(
          lines
            ? 'Text on page ' + page + ' is ready to select and search.'
            : 'No text found on page ' + page + '.',
        )
      setVersion((v) => v + 1)
    } catch (e) {
      if (port.current) error(e)
    } finally {
      setPages((jobs) => jobs.filter((p) => p !== page))
    }
  }
  async function start() {
    if (!port.current?.recognizeAll || controller.current) return
    const handle = (controller.current = new AbortController())
    setActive(true)
    setStopping(false)
    setProgress(undefined)
    try {
      const result = await port.current.recognizeAll(handle.signal, setProgress)
      if (!handle.signal.aborted && port.current) {
        setProgress(result)
        alert(
          result.found === 0
            ? 'All pages checked. No new text found.'
            : result.found +
                ' scanned ' +
                (result.found === 1 ? 'page is' : 'pages are') +
                ' now searchable.',
        )
      }
    } catch (e) {
      if (port.current) {
        if (!isCancelled(e)) error(e)
        else alert('Text recognition stopped. Completed pages are saved.')
      }
    } finally {
      if (handle.signal.aborted) setProgress(undefined)
      controller.current = null
      setVersion((v) => v + 1)
      setActive(false)
      setStopping(false)
    }
  }
  function stop() {
    if (controller.current) {
      setStopping(true)
      controller.current.abort()
    }
  }
  const scan: ScanJob = { progress, active, stopping, start, stop, version }
  return { recognize, recognizing, scan }
}
