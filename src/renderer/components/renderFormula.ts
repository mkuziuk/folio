import katex from 'katex'
import { mathOptions } from '../../shared/tex'

// Render literal TeX without interpreting the surrounding note or quote as HTML.
export function renderFormula(node: HTMLElement, tex: string, displayMode: boolean) {
  try {
    katex.render(tex, node, {
      ...mathOptions,
      displayMode,
      throwOnError: false,
      errorColor: 'var(--danger)',
    })
  } catch {
    node.textContent = tex
  }
}
