import { useLayoutEffect, useRef, useState } from 'react'
import type { Ink, Plot } from '../../shared/canvas'
import { errorMessage } from '../../shared/model'
import { paint } from './paint'

export function PlotForm({
  dark,
  existing,
  color,
  onPlot,
}: {
  dark: boolean
  existing?: Plot
  color: Ink
  onPlot: (plot: Plot) => void
}) {
  const [expression, setExpression] = useState(existing?.expression ?? 'sin(x)')
  const [from, setFrom] = useState(String(existing?.from ?? -6))
  const [to, setTo] = useState(String(existing?.to ?? 6))
  const [error, setError] = useState('')
  const preview = useRef<HTMLCanvasElement>(null)
  function value(): Plot {
    return {
      type: 'plot',
      x: 0,
      y: 0,
      width: 440,
      height: 290,
      color,
      ...existing,
      expression: expression.trim().replace(/^y\s*=\s*/i, ''),
      from: from.trim() ? Number(from) : NaN,
      to: to.trim() ? Number(to) : NaN,
    }
  }
  useLayoutEffect(() => {
    const canvas = preview.current!
    const ctx = canvas.getContext('2d')!
    ctx.resetTransform()
    ctx.clearRect(0, 0, canvas.width, canvas.height)
    ctx.scale(2, 2)
    try {
      paint(ctx, [{ ...value(), x: 0, y: 0, width: 264, height: 152 }], new Map(), dark)
      setError('')
    } catch (e) {
      setError(errorMessage(e))
    }
  }, [expression, from, to, color, existing, dark])
  return (
    <form
      className="plot-form"
      onSubmit={(e) => {
        e.preventDefault()
        if (!error) onPlot(value())
      }}
    >
      <label className="plot-equation">
        <span>y =</span>
        <input
          aria-label="Function of x"
          value={expression}
          maxLength={140}
          spellCheck={false}
          placeholder="sin(x)"
          onChange={(e) => setExpression(e.target.value)}
          onFocus={(e) => e.currentTarget.select()}
          aria-invalid={!!error}
        />
      </label>
      <div className="plot-preview">
        <canvas ref={preview} width={528} height={304} aria-label="Plot preview" />
        {error && <span role="status">{error}</span>}
      </div>
      <div className="plot-range">
        <span>x</span>
        <input
          value={from}
          aria-label="Minimum x"
          inputMode="decimal"
          onChange={(e) => setFrom(e.target.value)}
        />
        <span>to</span>
        <input
          value={to}
          aria-label="Maximum x"
          inputMode="decimal"
          onChange={(e) => setTo(e.target.value)}
        />
        <span className="grow" />
        <button type="submit" className="btn primary" disabled={!!error}>
          {existing ? 'Update' : 'Plot'}
        </button>
      </div>
    </form>
  )
}
