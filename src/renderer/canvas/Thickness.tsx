import { useRef } from 'react'
import { defaultWidths, type WidthTool } from '../../shared/canvas'

export type ThicknessControl = {
  tool: WidthTool
  size: number
  preview: (size?: number) => void
  draft?: number
  color: string
  apply: (size: number) => void
  close: () => void
}

export function ThicknessIcon() {
  return (
    <svg
      aria-hidden="true"
      width="21"
      height="21"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeLinecap="round"
    >
      <path d="M3 5h18" strokeWidth="1.3" />
      <path d="M4 11h16" strokeWidth="2.8" />
      <path d="M5 18h14" strokeWidth="5" />
    </svg>
  )
}

export function Thickness({ tool, size, preview, draft, color, apply, close }: ThicknessControl) {
  const pointer = useRef<number | undefined>(undefined)
  const erasing = tool === 'eraser'
  const marking = tool === 'highlighter'
  const sizes = erasing
    ? [4, 8, 12, 22, 36]
    : marking
      ? [8, 14, 24, 36, 52]
      : [1, 2, defaultWidths[tool], 5, 8]
  const label = erasing ? 'Eraser size' : tool[0].toUpperCase() + tool.slice(1) + ' thickness'
  const value = draft ?? size
  return (
    <div className="canvas-thickness">
      <div className="width-label">
        <strong>{label}</strong>
        <span>{Number(value.toFixed(1))} px</span>
      </div>
      <div className="width-presets" role="group" aria-label="Quick sizes">
        {sizes.map((width) => (
          <button
            type="button"
            key={width}
            aria-label={width + ' px'}
            aria-pressed={width === value}
            onClick={() => {
              apply(width)
              close()
            }}
          >
            <span
              className={erasing ? 'eraser-sample' : 'stroke-sample'}
              style={
                erasing
                  ? { width: width * 0.7 + 2, height: width * 0.7 + 2 }
                  : {
                      height: marking ? width * 0.45 : width,
                      background: color,
                      opacity: marking ? 0.7 : 1,
                    }
              }
            />
          </button>
        ))}
      </div>
      <input
        type="range"
        min={1}
        max={Math.max(Math.ceil(size), marking || erasing ? 64 : 16)}
        step={erasing ? 1 : 0.1}
        value={value}
        aria-label={label}
        aria-valuetext={value + ' px'}
        onPointerDown={(e) => {
          if (!e.isPrimary || e.button !== 0) return
          pointer.current = e.pointerId
          e.currentTarget.setPointerCapture(e.pointerId)
          preview(size)
        }}
        onChange={(e) => {
          const next = e.currentTarget.valueAsNumber
          if (pointer.current === undefined) apply(next)
          else preview(next)
        }}
        onPointerUp={(e) => {
          if (pointer.current !== e.pointerId) return
          pointer.current = undefined
          apply(e.currentTarget.valueAsNumber)
        }}
        onLostPointerCapture={(e) => {
          if (pointer.current !== e.pointerId) return
          pointer.current = undefined
          preview()
        }}
      />
    </div>
  )
}
