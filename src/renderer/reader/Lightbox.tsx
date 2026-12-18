import { useEffect, useRef, useState } from 'react'
import { Minus, Plus, Sparkles } from 'lucide-react'
import type { Box, Clip } from '../../shared/model'
import { fullImage, moveImage, zoomImage } from '../../shared/geometry'
import { IconButton, Modal, Tip, cx, useMenu } from '../components/UI'
import { useApp } from '../state'
import './lightbox.css'

type Drag = { x: number; y: number; start: Box; moved: boolean }

function detail(image: HTMLImageElement, view: Box, clip: Clip): Clip {
  const { naturalWidth: w, naturalHeight: h } = image
  const canvas = document.createElement('canvas')
  canvas.width = Math.max(1, Math.round(view.w * w))
  canvas.height = Math.max(1, Math.round(view.h * h))
  const ctx = canvas.getContext('2d', { alpha: false })!
  ctx.fillStyle = 'white'
  ctx.fillRect(0, 0, canvas.width, canvas.height)
  ctx.drawImage(
    image,
    Math.round(view.x * w),
    Math.round(view.y * h),
    canvas.width,
    canvas.height,
    0,
    0,
    canvas.width,
    canvas.height,
  )
  const data = canvas.toDataURL('image/jpeg', 0.97)
  canvas.width = 0
  return {
    ...clip,
    pinned: false,
    kind: clip.kind === 'file' ? 'file' : 'area',
    text: '',
    image: data,
    label: clip.kind === 'file' ? 'Detail · ' + clip.label : 'Detail · p. ' + clip.page,
  }
}

export function Lightbox({
  clip,
  onClose,
  ask,
}: {
  clip: Clip
  onClose: () => void
  ask: (clip: Clip) => void
}) {
  const [aspect, setAspect] = useState(1)
  const [view, setView] = useState(fullImage)
  const [dragging, setDragging] = useState(false)
  const frame = useRef<HTMLDivElement>(null)
  const image = useRef<HTMLImageElement>(null)
  const drag = useRef<Drag | undefined>(undefined)
  const wasDrag = useRef(false)
  const { error } = useApp()
  const zoomed = view.w < 1
  const change = (factor: number) => setView((old) => zoomImage(old, factor))
  const reset = () => setView(fullImage)
  const useImage = () => {
    if (!image.current?.naturalWidth) return
    try {
      const attachment = zoomed ? detail(image.current, view, clip) : clip
      onClose()
      ask(attachment)
    } catch (e) {
      error(e)
    }
  }

  useMenu((cmd) => {
    if (cmd === 'bigger') change(1.5)
    if (cmd === 'smaller') change(1 / 1.5)
    if (cmd === 'resetZoom') reset()
    if (cmd === 'chat') useImage()
  })
  useEffect(() => {
    const panel = frame.current!
    const wheel = (e: WheelEvent) => {
      e.preventDefault()
      const rect = panel.getBoundingClientRect()
      const x = (e.clientX - rect.x) / rect.width,
        y = (e.clientY - rect.y) / rect.height
      const amount = e.deltaY * (e.deltaMode === 1 ? 18 : 1)
      const factor = Math.exp(
        Math.max(-0.55, Math.min(0.55, -amount * (e.ctrlKey ? 0.014 : 0.004))),
      )
      setView((old) => zoomImage(old, factor, x, y))
    }
    const key = (e: KeyboardEvent) => {
      if (e.metaKey || e.ctrlKey || e.altKey || e.defaultPrevented) return
      switch (e.key) {
        case '0':
          reset()
          break
        case '+':
        case '=':
          change(1.5)
          break
        case '-':
          change(1 / 1.5)
          break
        case 'ArrowLeft':
          setView((old) => moveImage(old, 0.12, 0))
          break
        case 'ArrowRight':
          setView((old) => moveImage(old, -0.12, 0))
          break
        case 'ArrowUp':
          setView((old) => moveImage(old, 0, 0.12))
          break
        case 'ArrowDown':
          setView((old) => moveImage(old, 0, -0.12))
          break
        default:
          return
      }
      e.preventDefault()
    }
    panel.addEventListener('wheel', wheel, { passive: false })
    window.addEventListener('keydown', key)
    return () => {
      panel.removeEventListener('wheel', wheel)
      window.removeEventListener('keydown', key)
    }
  }, [])
  const release = () => {
    drag.current = undefined
    setDragging(false)
  }
  return (
    <Modal title="Image" className="lightbox" onClose={onClose}>
      <div
        className={cx('image-frame', zoomed && 'zoomed', dragging && 'dragging')}
        ref={frame}
        style={{ width: 'min(90vw, (90vh - 68px) * ' + aspect + ')', aspectRatio: aspect }}
        onPointerDown={(e) => {
          if (e.button !== 0) return
          e.currentTarget.setPointerCapture(e.pointerId)
          drag.current = { x: e.clientX, y: e.clientY, start: view, moved: false }
          setDragging(zoomed)
        }}
        onPointerMove={(e) => {
          const origin = drag.current
          if (!origin) return
          const dx = e.clientX - origin.x,
            dy = e.clientY - origin.y
          if (!origin.moved && Math.hypot(dx, dy) < 3) return
          origin.moved = true
          setView(
            moveImage(
              origin.start,
              dx / e.currentTarget.clientWidth,
              dy / e.currentTarget.clientHeight,
            ),
          )
        }}
        onPointerUp={() => {
          wasDrag.current = !!drag.current?.moved
          release()
        }}
        onClick={(e) => {
          if (wasDrag.current || e.detail > 1) return
          const rect = e.currentTarget.getBoundingClientRect()
          const x = (e.clientX - rect.left) / rect.width,
            y = (e.clientY - rect.top) / rect.height
          setView(zoomed ? fullImage : zoomImage(view, 2.5, x, y))
        }}
        onPointerCancel={release}
        onLostPointerCapture={release}
      >
        <img
          ref={image}
          alt="Enlarged book illustration"
          src={clip.image}
          draggable={false}
          onLoad={(e) => setAspect(e.currentTarget.naturalWidth / e.currentTarget.naturalHeight)}
          style={{
            transform:
              'translate(' +
              (-100 * view.x) / view.w +
              '%,' +
              (-100 * view.y) / view.h +
              '%) scale(' +
              1 / view.w +
              ')',
          }}
        />
      </div>
      <div className="image-controls">
        <IconButton
          label="Zoom out of image"
          shortcut="−"
          disabled={!zoomed}
          onClick={() => change(1 / 1.5)}
        >
          <Minus size={16} />
        </IconButton>
        <Tip label="Fit image" shortcut="0">
          <button className="image-fit" aria-label="Fit image" onClick={reset}>
            {Math.round(100 / view.w)}%
          </button>
        </Tip>
        <IconButton
          label="Zoom into image"
          shortcut="+"
          disabled={view.w <= 1 / 8}
          onClick={() => change(1.5)}
        >
          <Plus size={16} />
        </IconButton>
        <span className="grow" />
        <button className="ask-selection" onClick={useImage}>
          <Sparkles size={15} />
          {zoomed ? 'Ask about detail' : 'Ask about image'}
        </button>
      </div>
    </Modal>
  )
}
