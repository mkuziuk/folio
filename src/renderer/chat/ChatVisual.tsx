import { memo, useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react'
import { Check, Copy, Maximize2, RefreshCcw } from 'lucide-react'
import { visualHeight, type ChatVisual as Visual, type VisualLayout } from '../../shared/model'
import { IconButton, Modal } from '../components/UI'
import { useApp } from '../state'
import './visual.css'

export function visualLayout(): VisualLayout {
  const log = document.querySelector<HTMLElement>('.chat-messages')
  const style = getComputedStyle(log ?? document.documentElement)
  // The frame extends 4px into each chat margin for focus rings and shadows.
  const width = log?.clientWidth
    ? log.clientWidth - parseFloat(style.paddingLeft) - parseFloat(style.paddingRight) + 8
    : 326
  return {
    width: Math.max(240, Math.round(width)),
    fontSize: parseFloat(style.getPropertyValue('--chat-font-size')) || 14,
    dark: style.colorScheme === 'dark',
  }
}

export const ChatVisual = memo(function ChatVisual({ visual }: { visual: Visual }) {
  const {
    error,
    library: {
      settings: { chatFontSize },
    },
  } = useApp()
  const host = useRef<HTMLDivElement>(null)
  const frame = useRef<HTMLIFrameElement>(null)
  const trigger = useRef<HTMLButtonElement>(null)
  const loaded = useRef('')
  const visibility = useRef<IntersectionObserver>(null)
  const [near, setNear] = useState(false)
  const [url, setURL] = useState('')
  const [failed, setFailed] = useState(false)
  const [height, setHeight] = useState(visualHeight(visual.height))
  const [expanded, setExpanded] = useState<number>()
  const [copied, setCopied] = useState(false)
  const close = useCallback(() => {
    setExpanded(undefined)
    setCopied(false)
  }, [])

  useEffect(() => {
    const node = host.current!
    // Keep only nearby figures running in a long discussion. Disconnect on
    // first use so scrolling away never resets a control the reader changed.
    visibility.current = new IntersectionObserver(([entry]) => setNear(entry.isIntersecting), {
      root: node.closest('.chat-log'),
      rootMargin: '400px',
    })
    visibility.current.observe(node)
    return () => visibility.current?.disconnect()
  }, [])

  useEffect(() => {
    if (!near || failed) {
      setURL('')
      return
    }
    let live = true
    void window.folio.visualURL(visual.html, visualLayout()).then(
      (src) => {
        if (live) setURL(src)
      },
      () => {
        if (live) setFailed(true)
      },
    )
    return () => {
      live = false
    }
  }, [near, failed, visual.html])

  const appearance = useCallback(() => {
    frame.current?.contentWindow?.postMessage(
      {
        fontSize: chatFontSize,
        dark: getComputedStyle(document.documentElement).colorScheme === 'dark',
      },
      '*',
    )
  }, [chatFontSize])
  useEffect(() => {
    if (!url) return
    appearance()
    const theme = new MutationObserver(appearance)
    theme.observe(document.documentElement, { attributeFilter: ['data-dark', 'data-paper'] })
    return () => theme.disconnect()
  }, [url, appearance])

  useLayoutEffect(() => {
    if (!url) return
    let update = 0
    const timeout = window.setTimeout(() => {
      close()
      setFailed(true)
    }, 8000)
    const receive = (event: MessageEvent) => {
      if (!frame.current || event.source !== frame.current.contentWindow || event.origin !== 'null')
        return
      const { type, height } = event.data ?? {}
      if (type === 'interaction') visibility.current?.disconnect()
      if (type === 'escape') {
        cancelAnimationFrame(update)
        close()
        return
      }
      if (type !== 'resize' || !Number.isSafeInteger(height) || height < 0) return
      window.clearTimeout(timeout)
      if (!height) return // The chat was hidden while this frame loaded.
      // Coalesce rapid updates while retaining the final size of an animation.
      const inline = frame.current.parentElement === host.current
      const size = visualHeight(height)
      cancelAnimationFrame(update)
      update = requestAnimationFrame(() => {
        if (inline) setHeight(size)
        // A resize queued just before close must not reopen the dialog.
        else setExpanded((current) => (current === undefined ? undefined : size))
      })
    }
    window.addEventListener('message', receive)
    return () => {
      window.clearTimeout(timeout)
      cancelAnimationFrame(update)
      window.removeEventListener('message', receive)
    }
  }, [url, close])

  // Chromium's state-preserving move keeps the same document, canvas and
  // controls alive when entering and leaving the reader's standard dialog.
  const enlarge = useCallback((target: HTMLDivElement | null) => {
    const node = frame.current
    const inline = host.current
    if (!target || !node || !inline) return
    target.moveBefore(node, null)
    return () => {
      if (!inline.isConnected || !node.isConnected) return
      inline.moveBefore(node, null)
      // The frame retains focus on its own. If a dialog button had focus,
      // restore the keyboard position once the dialog has left the DOM.
      requestAnimationFrame(() => {
        if (document.activeElement === document.body)
          trigger.current?.focus({ preventScroll: true })
      })
    }
  }, [])
  const copy = () => {
    void navigator.clipboard
      .writeText(visual.html)
      .then(() => {
        setCopied(true)
        window.setTimeout(() => setCopied(false), 1600)
      })
      .catch(error)
  }
  return (
    <div className="chat-visual">
      <div className="visual-space" ref={host} style={{ height: failed ? undefined : height }}>
        {failed ? (
          <div className="visual-error">
            <span>Couldn’t load {visual.title}.</span>
            <button type="button" className="text-btn" onClick={() => setFailed(false)}>
              <RefreshCcw size={14} /> Retry
            </button>
          </div>
        ) : (
          url && (
            <iframe
              title={visual.title}
              ref={frame}
              src={url}
              sandbox="allow-scripts"
              referrerPolicy="no-referrer"
              onLoad={() => {
                // Chromium replaces a frame with an error page if CSP blocks
                // a scripted navigation. Offer a fresh, single-use URL.
                if (loaded.current === url) {
                  close()
                  setFailed(true)
                  return
                }
                loaded.current = url
                appearance()
              }}
            />
          )
        )}
      </div>
      {url && !failed && (
        <IconButton
          ref={trigger}
          className="small expand-visual"
          label="Enlarge visual"
          aria-description={visual.title}
          aria-haspopup="dialog"
          onClick={() => {
            visibility.current?.disconnect()
            setExpanded(height)
          }}
          side="left"
        >
          <Maximize2 size={14} />
        </IconButton>
      )}
      {expanded && (
        <Modal
          title={visual.title}
          className="visual-dialog"
          onClose={close}
          headingActions={
            <button type="button" className="text-btn" onClick={copy}>
              {copied ? <Check size={15} /> : <Copy size={15} />}
              {copied ? 'Copied' : 'Copy HTML'}
            </button>
          }
        >
          <div className="visual-space" ref={enlarge} style={{ height: expanded }} />
        </Modal>
      )}
    </div>
  )
})
