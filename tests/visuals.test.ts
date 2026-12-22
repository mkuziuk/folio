import { describe, expect, it, vi } from 'vitest'
import { TurnVisuals, type PreviewVisual } from '../src/main/visuals'
import { conversationMarkdown } from '../src/renderer/notes'
import type { Book, Chat, Message } from '../src/shared/model'

const layout = { width: 335, fontSize: 16, dark: true }
const html = '<p>Figure 1</p>'
const title = 'The first figure'

function setup() {
  const check = vi.fn<PreviewVisual>().mockResolvedValue({ height: 85, warnings: [] })
  const show = vi.fn()
  return { turn: new TurnVisuals(layout, check, show), show, check }
}

describe('HTML visuals', () => {
  it('only publishes the latest checked source once, in the same turn', async () => {
    const { turn, show, check } = setup()
    const first = await turn.run('html_preview', { html: '<p>Draft</p>' }, false)
    expect(check).toHaveBeenCalledWith('<p>Draft</p>', layout, expect.any(AbortSignal), false)
    check.mockResolvedValueOnce({ height: 100, warnings: ['Check width'], image: 'screenshot' })
    const preview = await turn.run('html_preview', { html, width: 280 }, true)
    const { previewId } = JSON.parse(preview.text)
    expect(preview.image).toBe('screenshot')
    expect(JSON.parse(preview.text)).toEqual({
      previewId,
      width: 280,
      height: 100,
      warnings: ['Check width'],
    })
    expect(check).toHaveBeenLastCalledWith(
      html,
      { ...layout, width: 280 },
      expect.any(AbortSignal),
      true,
    )
    expect(show).not.toHaveBeenCalled()
    const publish = () => turn.run('html_render', { title, previewId }, true)
    await expect(setup().turn.run('html_render', { title, previewId }, true)).rejects.toThrow(
      'previewId',
    )
    await expect(
      turn.run('html_render', { title, previewId: JSON.parse(first.text).previewId }, true),
    ).rejects.toThrow('previewId')
    await expect(turn.run('html_render', { title, html, previewId }, true)).rejects.toThrow(
      'previewId',
    )
    await publish()
    await expect(publish()).rejects.toThrow('previewId')
    expect(show).toHaveBeenCalledExactlyOnceWith({ title, html, height: 100 })
    expect(check).toHaveBeenCalledTimes(2)
  })

  it('validates input before creating a preview and limits published figures', async () => {
    const { turn, show, check } = setup()
    for (const args of [
      { title, path: 'example.html' },
      { title, html: ' ' },
      { title, html: 'a'.repeat(128001) },
      { html },
      { html, title: '  ' },
      { html, title: 'a'.repeat(161) },
    ])
      await expect(turn.run('html_render', args, true)).rejects.toThrow()
    for (const width of [239, 1201, 330.5, '400'])
      await expect(turn.run('html_preview', { html, width }, true)).rejects.toThrow('width')
    expect(check).not.toHaveBeenCalled()
    const publish = () => turn.run('html_render', { html, title }, true)
    check.mockRejectedValueOnce(new Error('Bad script'))
    await expect(publish()).rejects.toThrow('Bad script')
    expect(show).not.toHaveBeenCalled()
    for (let i = 0; i < 3; i++) await publish()
    await expect(publish()).rejects.toThrow('three')
    expect(check).toHaveBeenLastCalledWith(html, layout, expect.any(AbortSignal), false)
    expect(show).toHaveBeenCalledTimes(3)
  })

  it('cancels the offscreen check on stop and discards late results', async () => {
    const { turn, check, show } = setup()
    const { promise, resolve } = Promise.withResolvers<Awaited<ReturnType<PreviewVisual>>>()
    check.mockReturnValue(promise)
    const publish = () => turn.run('html_render', { html, title }, false)
    const pending = publish()
    await expect(publish()).rejects.toThrow('Wait')
    turn.close()
    expect(check.mock.calls[0][2].aborted).toBe(true)
    resolve({ height: 50, warnings: [] })
    await expect(pending).rejects.toMatchObject({ name: 'AbortError' })
    await expect(publish()).rejects.toMatchObject({ name: 'AbortError' })
    expect(show).not.toHaveBeenCalled()
  })

  it('keeps embedded Markdown fences inside the HTML source on export', () => {
    const ticks = '`'.repeat(5)
    const source = '<pre>\n' + ticks + '\n<script>draw()</script>\n</pre>'
    const message = {
      role: 'assistant',
      text: 'My explanation.',
      visuals: [{ html: source, title, height: 100 }],
    } as Message
    const markdown = conversationMarkdown({ title: 'Book' } as Book, { title: 'Chat' } as Chat, [
      message,
    ])
    const fence = '`'.repeat(6)
    expect(markdown).toContain([fence + 'html', source, fence, '', message.text].join('\n'))
  })
})
