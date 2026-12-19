import { describe, expect, it, vi } from 'vitest'
import type { Ask, Clip, Model } from '../src/shared/model'
import { isSelectedText } from '../src/shared/model'
import { makeInput, normalizeModels, validateTool } from '../src/main/codex'
import { noteRequest } from '../src/main/writing'
import {
  citationsFor,
  clipAt,
  consultBook,
  contentsFor,
  pageRange,
  priorTurns,
  resolveOptions,
  withinLimit,
} from '../src/renderer/chat/context'
import type { ViewPort } from '../src/renderer/reader/viewer'

const models: Model[] = normalizeModels([
  {
    model: 'one',
    displayName: 'One',
    isDefault: true,
    defaultReasoningEffort: 'high',
    supportedReasoningEfforts: [{ reasoningEffort: 'high' }, { reasoningEffort: 'low' }],
    inputModalities: ['image', 'text'],
    serviceTiers: [{ id: 'priority', name: 'Fast', description: 'Additional usage' }],
  },
  {
    model: 'text',
    displayName: 'Text',
    isDefault: false,
    defaultReasoningEffort: 'medium',
    supportedReasoningEfforts: [{ reasoningEffort: 'medium' }],
    inputModalities: ['text'],
  },
  {
    model: 'old',
    displayName: 'Old',
    isDefault: false,
    defaultReasoningEffort: 'high',
    supportedReasoningEfforts: [],
    hidden: true,
  },
])
const page: Clip = {
  kind: 'page',
  label: 'Page 2',
  page: 2,
  text: 'The limestone at the edge of the bay.',
  chapter: 'The coast',
}
const ask: Ask = {
  id: 'request',
  bookId: 'book',
  options: { model: 'one', effort: 'low', speed: 'default' },
  question: 'What is this?',
  clips: [page],
  current: { page: 2, pages: 12, fraction: 0.1, chapter: 'The coast' },
  contents: '2 · The coast',
  preventSpoilers: false,
  allowBookSearch: true,
  history: [],
}
const book = { title: 'Coastal notes', author: 'Eve' }
const port = {
  locationFor: (n: number) => ({ page: n, offset: n * 100 }),
  pageFor: (loc: { page: number; offset?: number }) =>
    loc.offset !== undefined ? Math.floor(loc.offset / 100) : loc.page,
  getPage: vi.fn(async (n: number, images?: boolean) => ({
    ...page,
    page: n,
    image: images ? 'image' : undefined,
  })),
  search: vi.fn(async () => [
    {
      page: 2,
      offset: 210,
      before: 'The ',
      match: 'bay',
      after: ' was still.',
      span: { start: 210, end: 213 },
    },
    {
      page: 5,
      offset: 510,
      before: 'The ',
      match: 'bay',
      after: ' was stormy.',
      span: { start: 510, end: 513 },
    },
  ]),
} as unknown as ViewPort

describe('model and tool boundaries', () => {
  it('only offers listed models and their supported choices', () => {
    expect(models.map((m) => m.id)).toEqual(['one', 'text'])
    expect(
      resolveOptions(models, { model: 'text', speed: 'priority', effort: 'low' })?.options,
    ).toEqual({ model: 'text', speed: 'default', effort: 'medium' })
    expect(
      resolveOptions(models, { model: 'gone', speed: 'priority', effort: 'high' })?.tier.id,
    ).toBe('default')
    expect(
      resolveOptions(models, { model: 'one', speed: 'priority', effort: 'high' })?.tier.name,
    ).toBe('Fast')
    expect(models[1].images).toBe(false)
    expect(resolveOptions([], ask.options)).toBeUndefined()
  })
  it.each([
    ['read_pages', { first: 0 }],
    ['read_pages', { first: -2 }],
    ['read_pages', { first: 3, last: 2 }],
    ['read_pages', { first: 1, last: 6 }],
    ['read_pages', { first: 2, last: 99 }],
    ['view_page', { page: 1.5 }],
    ['view_page', { page: 21 }],
    ['search_book', { query: ' ' }],
    ['search_book', { query: 'a'.repeat(257) }],
    ['open_path', { path: 'anything' }],
  ])('refuses invalid %s parameters', (name, args) =>
    expect(validateTool(name, args, 20)).toBeUndefined(),
  )
  it('accepts one-based page numbers, inclusive ranges and literal search terms', () => {
    expect(validateTool('read_pages', { first: 2 }, 3)).toEqual({
      name: 'read_pages',
      first: 2,
      last: 2,
    })
    expect(validateTool('read_pages', { first: 2, last: 6 }, 6)).toMatchObject({ last: 6 })
    expect(validateTool('search_book', { query: '  A. B. ' }, 2)).toMatchObject({ query: 'A. B.' })
  })
  it('frames references as data, truncates long excerpts, and sends only local image data', () => {
    const clips: Clip[] = [
      { ...page, text: 'a'.repeat(18600), image: 'data:image/jpeg;base64,QQ==' },
      { ...page, image: 'https://invalid.invalid/image' },
    ]
    const input = makeInput({ ...ask, allowBookSearch: false, clips }, book)
    expect(input.filter((x) => x.type === 'image')).toEqual([
      { type: 'image', url: 'data:image/jpeg;base64,QQ==' },
    ])
    expect(input[0]).toMatchObject({ type: 'text' })
    const context = JSON.parse((input[0] as { text: string }).text.split('\n')[1])
    expect(context.references[0].text).toHaveLength(16000)
    expect(context.contents).toBeUndefined()
    expect(context.references[1].image).toBeUndefined()
    expect(input.at(-1)).toMatchObject({ text: expect.stringContaining(ask.question) })
  })
})

describe('page references', () => {
  it('keeps quotes out of book pagination, source anchors and note targets', () => {
    const reply: Clip = {
      kind: 'reply',
      page: 0,
      reply: { id: 'local-id', start: 5 },
      label: 'Codex quote',
      text: 'a claim to verify',
    }
    const request: Ask = {
      ...ask,
      fullAccess: { id: 'grant', chatId: 'c', full: true },
      clips: [reply],
    }
    expect(clipAt(reply, 9)).toBe(reply)
    expect(withinLimit(reply, port, 1)).toBe(true)
    const input = makeInput(request, book)
    const data = JSON.parse((input[0] as { text: string }).text.split('\n')[1])
    expect(data.references).toEqual([
      { reference: 1, name: reply.label, kind: 'reply', text: reply.text },
    ])
    const history = priorTurns(
      [
        {
          role: 'user',
          text: 'Really?',
          clips: [reply],
          id: 'm',
          chatId: 'c',
          bookId: 'b',
          time: 1,
        },
      ],
      port,
      1,
    )
    expect(history[0].text).toBe('Really?\n[Quoted Codex reply] a claim to verify')
    expect(noteRequest({ text: 'Note' }, request, 2)).toMatchObject({ page: 2 })
    expect(() => noteRequest({ text: 'Note', reference: 1 }, request, 2)).toThrow('book reference')
  })
  it('only exempts exact text selections from attachment limits, without disclosing later chapters', () => {
    const quote: Clip = {
      kind: 'text',
      selectedText: true,
      page: 2,
      label: 'Selection',
      text: 'Selected words.',
      boxes: [
        { page: 2, x: 0, y: 0, w: 1, h: 1 },
        { page: 3, x: 0, y: 0, w: 1, h: 1 },
      ],
      chapter: 'A later chapter',
    }
    expect(withinLimit(quote, port, 2)).toBe(false)
    expect(isSelectedText(quote)).toBe(true)
    expect(isSelectedText({ ...quote, kind: 'page' })).toBe(false)
    expect(isSelectedText({ ...quote, query: 'Selected' })).toBe(false)
    expect(isSelectedText({ ...quote, image: 'attached' })).toBe(false)
    expect(isSelectedText({ ...quote, selectedText: undefined })).toBe(false)
    const input = makeInput({ ...ask, preventSpoilers: true, clips: [quote] }, book)
    expect(JSON.stringify(input)).toContain('Selected words.')
    expect(JSON.stringify(input)).not.toContain('A later chapter')
    const messages = [
      {
        role: 'user' as const,
        id: 'm',
        bookId: 'b',
        chatId: 'c',
        time: 1,
        clips: [quote],
        text: 'Explain',
      },
    ]
    expect(priorTurns(messages, port, 2)[0].text).toBe('Explain')
  })
  it('validates attachment ranges and limits', () => {
    expect(pageRange('4 – 6', 8, 3).numbers).toEqual([4, 5, 6])
    expect(pageRange('4', 8, 1).numbers).toEqual([4])
    for (const value of ['0', '6-4', '6-10', 'x', '9', '3-8'])
      expect(pageRange(value, 8, 2).problem).toBeTruthy()
  })
  it('links cited pages to stable offsets and ignores out-of-bounds, duplicate and external links', () => {
    const text = '[p. 7] [p.7] [page 8] [p. 14] [p. 1](https://example.com)'
    expect(citationsFor(text, 10, new Map([[7, { page: 7, offset: 725 }]]), port)).toEqual([
      { page: 7, offset: 725 },
      { page: 8, offset: 800 },
    ])
    expect(clipAt({ ...page, kind: 'text', label: 'Selection · p. 2' }, 4).label).toBe(
      'Selection · p. 4',
    )
  })
  it('links ranges and lists in source order without turning numbers into arbitrary links', () => {
    const text =
      '[pp. 2–3] [pages 4, 6 and 7] [p. 7; p. 8] [8] [9-10] [p. 0] [pp 1-3](https://example.com)'
    expect(citationsFor(text, 8, new Map(), port).map((c) => c.page)).toEqual([2, 3, 4, 6, 7, 8])
  })
  it('respects the end of multi-page references and omits later replies when returning to an earlier chapter', () => {
    const later = { ...page, endOffset: 305 }
    expect(withinLimit({ ...page, endOffset: 300 }, port, 2)).toBe(true)
    expect(withinLimit(later, port, 2)).toBe(false)
    expect(withinLimit({ ...page, boxes: [{ x: 0, y: 0, w: 1, h: 1, page: 3 }] }, port, 2)).toBe(
      false,
    )
    expect(withinLimit({ ...page, span: { start: 211, end: 312 } }, port, 2)).toBe(false)
    const base = { time: 1, bookId: 'b', chatId: 'c', id: 'm' }
    const history = priorTurns(
      [
        { ...base, role: 'user', text: 'Question', clips: [later] },
        { ...base, role: 'assistant', text: 'Something about page three' },
        { ...base, role: 'user', text: 'Later question', readAt: { page: 4 } },
        { ...base, role: 'assistant', text: 'The ending' },
        { ...base, role: 'user', text: 'Look up something' },
        {
          ...base,
          role: 'assistant',
          text: 'A later result',
          lookups: [{ kind: 'text', locations: [{ page: 4 }] }],
        },
      ],
      port,
      2,
    )
    expect(history).toEqual([
      { role: 'user', text: 'Question' },
      { role: 'user', text: 'Look up something' },
    ])
  })
  it('keeps later chapters and excerpts out of spoiler-limited context', async () => {
    const contents = contentsFor(
      {
        position: ask.current,
        spread: 1,
        chapters: [
          { label: 'Intro', page: 1, depth: 0 },
          { label: 'Secret ending', page: 8, depth: 0 },
        ],
      },
      2,
    )
    expect(contents).toBe('1 · Intro')
    const result = priorTurns(
      [
        {
          role: 'user',
          text: 'Question',
          time: 1,
          bookId: 'b',
          chatId: 'c',
          id: 'm',
          clips: [page, { ...page, page: 8, text: 'Finale' }],
        },
      ],
      port,
      2,
    )
    expect(result[0].text).toContain('limestone')
    expect(result[0].text).not.toContain('Finale')
    const ctx = {
      port,
      last: 3,
      contents,
      signal: new AbortController().signal,
      images: true,
      anchors: new Map(),
    }
    const matches = await consultBook({ name: 'search_book', query: 'bay' }, ctx)
    expect(matches.text).toContain('[p. 2]')
    expect(matches.text).not.toContain('stormy')
    expect(ctx.anchors.get(2)).toMatchObject({ offset: 210 })
    expect(await consultBook({ name: 'read_pages', first: 3, last: 4 }, ctx)).toMatchObject({
      error: true,
    })
    expect(
      await consultBook({ name: 'view_page', page: 2 }, { ...ctx, images: false }),
    ).toMatchObject({ error: true })
    expect(await consultBook({ name: 'view_page', page: 2 }, ctx)).toMatchObject({ image: 'image' })
    expect((await consultBook({ name: 'read_pages', first: 1, last: 2 }, ctx)).text).toContain(
      '[p. 2]',
    )
  })
})
