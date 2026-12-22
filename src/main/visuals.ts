import { randomUUID } from 'node:crypto'
import { chatFontRange, clean, clamp, type ChatVisual, type VisualLayout } from '../shared/model'

export const visualInstructions =
  'When the reader asks to see a chart, diagram, interactive example or rendered HTML in chat, use html_render. Also use it when a visual would make a comparison or mathematical idea substantially clearer. Keep code samples in ordinary Markdown fences. For complex visuals first check html_preview, then publish by previewId. Use responsive, self-contained HTML with inline CSS, SVG, canvas, MathML and optional inline JavaScript. No network, external libraries, files, navigation, storage or Rillo APIs. Use a transparent background, no outer card or heading, and fluid widths that fit a narrow reading sidebar. Label axes and controls. Let content set the height. Avoid vh and percentage heights on the page. Rillo supplies text, font, and theme variables --background, --foreground, --muted-foreground, --border, --accent and --chart-1 through --chart-6. Keep the final explanation short, with LaTeX and page citations in the reply outside the visual.'

export function visualSource(value: unknown): string {
  if (typeof value !== 'string' || value.length > 128000 || !value.trim())
    throw new Error('Supply self-contained HTML up to 128,000 characters.')
  return value
}

export type PreviewVisual = (
  html: string,
  layout: VisualLayout,
  signal: AbortSignal,
  screenshot: boolean,
) => Promise<{ height: number; image?: string; warnings: string[] }>

// A preview belongs to one turn. Publishing it should not require Codex to
// reproduce the document, or put a second copy in its context.
export class TurnVisuals {
  private preview?: { id: string; html: string; height: number }
  private checking = false
  private readonly controller = new AbortController()
  count = 0

  constructor(
    private layout: VisualLayout | undefined,
    private check: PreviewVisual,
    private show: (visual: ChatVisual) => void,
  ) {}

  close() {
    this.controller.abort()
    this.preview = undefined
  }

  async run(name: 'html_render' | 'html_preview', args: Record<string, unknown>, images: boolean) {
    const { signal } = this.controller
    signal.throwIfAborted()
    if (this.checking) throw new Error('Wait for the current visual to finish.')
    if (this.count >= 3) throw new Error('Up to three visuals can be shown in a reply.')
    const render = name === 'html_render'
    const title = typeof args.title === 'string' ? clean(args.title) : ''
    if (render && (!title || title.length > 160))
      throw new Error('Give the visual a short, descriptive title up to 160 characters.')
    if (render && args.previewId !== undefined) {
      if (args.html !== undefined || !this.preview || args.previewId !== this.preview.id)
        throw new Error('Supply either the latest previewId from this turn or new inline HTML.')
      const { html, height } = this.preview
      this.preview = undefined
      this.show({ title, html, height })
    } else {
      const html = visualSource(args.html)
      const width = args.width ?? this.layout?.width ?? 326
      if (typeof width !== 'number' || !Number.isInteger(width) || width < 240 || width > 1200)
        throw new Error('Choose a preview width from 240 to 1200 CSS pixels.')
      this.checking = true
      try {
        const { height, image, warnings } = await this.check(
          html,
          {
            width,
            fontSize: clamp(this.layout?.fontSize ?? 14, chatFontRange.min, chatFontRange.max),
            dark: this.layout?.dark === true,
          },
          signal,
          !render && images,
        )
        signal.throwIfAborted()
        if (!render) {
          const id = randomUUID()
          this.preview = { id, html, height }
          return { text: JSON.stringify({ previewId: id, width, height, warnings }), image }
        }
        this.show({ title, html, height })
      } finally {
        this.checking = false
      }
    }
    this.count++
    return { text: 'Shown above your reply. Give only the explanation and relevant citations.' }
  }
}
