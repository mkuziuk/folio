import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { spawn, type ChildProcessWithoutNullStreams } from 'node:child_process'
import { EventEmitter } from 'node:events'
import { PassThrough } from 'node:stream'
import { mkdtempSync, rmSync } from 'node:fs'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { Codex } from '../src/main/codex'
import type { Ask, Book, ChatEvent } from '../src/shared/model'

vi.mock('node:child_process', () => ({ spawn: vi.fn() }))

const ask: Ask = {
  id: 'first',
  bookId: 'book',
  options: { model: 'one', effort: 'low', speed: 'default' },
  question: 'What is on this page?',
  clips: [],
  current: { page: 1, pages: 3, chapter: 'Example', fraction: 0 },
  history: [],
  allowBookSearch: true,
  preventSpoilers: false,
  contents: 'Example',
}
const book = { title: 'The coast', author: 'Eve' } as Book
const models = [
  {
    model: 'one',
    displayName: 'One',
    isDefault: true,
    defaultReasoningEffort: 'low',
    supportedReasoningEfforts: [{ reasoningEffort: 'low' }],
  },
]

function transport() {
  const stdin = new PassThrough()
  const stdout = new PassThrough()
  const stderr = new PassThrough()
  const hanging = new Set<string>()
  const methods: string[] = []
  const kill = vi.fn(() => true)
  const child = Object.assign(new EventEmitter(), {
    stdin,
    stdout,
    stderr,
    kill,
    exitCode: null,
    signalCode: null,
  }) as unknown as ChildProcessWithoutNullStreams
  let thread = 0
  stdin.on('data', (buffer) => {
    const { id, method } = JSON.parse(buffer.toString())
    methods.push(method)
    if (!id || hanging.has(method)) return
    const result =
      method === 'model/list'
        ? { data: models }
        : method === 'account/read'
          ? { account: {}, requiresOpenaiAuth: true }
          : method === 'thread/start'
            ? { thread: { id: 'thread-' + ++thread } }
            : method === 'turn/start'
              ? { turn: { id: 'turn-' + thread } }
              : {}
    stdout.write(JSON.stringify({ id, result }) + '\n')
  })
  const finish = (n: number, text: string) =>
    stdout.write(
      JSON.stringify({
        method: 'turn/completed',
        params: {
          threadId: 'thread-' + n,
          turn: { id: 'turn-' + n, status: 'completed', items: [{ type: 'agentMessage', text }] },
        },
      }) + '\n',
    )
  return { child, kill, hanging, methods, finish }
}

describe('Codex process recovery', () => {
  let cwd: string
  let codex: Codex
  let events: ChatEvent[]
  let server: ReturnType<typeof transport>
  beforeEach(() => {
    cwd = mkdtempSync(join(tmpdir(), 'folio-codex-'))
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
    vi.stubEnv('FOLIO_CODEX', process.execPath)
    events = []
    server = transport()
    vi.mocked(spawn).mockReset().mockReturnValue(server.child)
    codex = new Codex(
      cwd,
      (event) => events.push(event),
      () => {},
    )
  })
  afterEach(() => {
    codex.close()
    vi.useRealTimers()
    vi.unstubAllEnvs()
    rmSync(cwd, { force: true, recursive: true })
  })

  it('restarts a hung model catalog on reconnect, even if the original process exits late', async () => {
    server.hanging.add('model/list')
    const result = codex.models()
    await vi.advanceTimersByTimeAsync(30001)
    expect(await result).toMatchObject({
      connected: false,
      problem: expect.stringContaining('model/list'),
    })
    expect(server.kill).toHaveBeenCalledTimes(1)
    const replacement = transport()
    vi.mocked(spawn).mockReturnValue(replacement.child)
    expect(await codex.models(true)).toMatchObject({ connected: true })
    server.child.emit('exit', 1)
    expect((await codex.models()).connected).toBe(true)
    expect(spawn).toHaveBeenCalledTimes(2)
    expect(replacement.kill).not.toHaveBeenCalled()
  })

  it('cleans up a broken pipe and gets a fresh CLI on the next question', async () => {
    expect((await codex.models()).connected).toBe(true)
    await codex.ask(ask, book)
    server.child.stdin.emit('error', new Error('Broken pipe'))
    expect(events).toMatchObject([{ id: ask.id, type: 'error', text: 'Broken pipe' }])
    expect(server.kill).toHaveBeenCalledOnce()
    const next = transport()
    vi.mocked(spawn).mockReturnValue(next.child)
    await codex.ask({ ...ask, id: 'second' }, book)
    next.finish(1, 'A second answer')
    expect(events.at(-1)).toMatchObject({ id: 'second', type: 'result', text: 'A second answer' })
    expect(spawn).toHaveBeenCalledTimes(2)
  })

  it('ends a stalled turn start and surfaces a single actionable error', async () => {
    server.hanging.add('turn/start')
    const response = codex.ask(ask, book)
    await vi.advanceTimersByTimeAsync(30001)
    await response
    expect(events).toMatchObject([
      { id: 'first', type: 'error', text: expect.stringContaining('turn/start') },
    ])
    expect(server.kill).toHaveBeenCalledOnce()
    await vi.advanceTimersByTimeAsync(2001)
    expect(server.kill).toHaveBeenLastCalledWith('SIGKILL')
  })

  it('never lets late events or cleanup timeouts stop the next answer', async () => {
    server.hanging.add('thread/unsubscribe')
    server.hanging.add('turn/interrupt')
    await codex.ask(ask, book)
    codex.stop('first')
    await codex.ask({ ...ask, id: 'second' }, book)
    server.finish(1, 'Old answer')
    await vi.advanceTimersByTimeAsync(30001)
    expect(server.kill).not.toHaveBeenCalled()
    server.finish(2, 'New answer')
    expect(events).toEqual([
      { type: 'stopped', id: 'first' },
      { type: 'result', id: 'second', text: 'New answer' },
    ])
  })

  it('does not interrupt a completed turn when start and completion arrive together', async () => {
    server.child.stdin.on('data', (buffer) => {
      if (JSON.parse(buffer.toString()).method === 'turn/start') server.finish(1, 'Quick answer')
    })
    await codex.ask(ask, book)
    expect(events).toEqual([{ type: 'result', id: 'first', text: 'Quick answer' }])
    expect(server.methods).not.toContain('turn/interrupt')
    expect(server.methods.filter((method) => method === 'thread/unsubscribe')).toHaveLength(1)
  })

  it('interrupts exactly once if the reader stops before the CLI returns a turn ID', async () => {
    server.child.stdin.on('data', (buffer) => {
      if (JSON.parse(buffer.toString()).method === 'turn/start') codex.stop(ask.id)
    })
    await codex.ask(ask, book)
    expect(events).toEqual([{ type: 'stopped', id: 'first' }])
    expect(server.methods.filter((method) => method === 'turn/interrupt')).toHaveLength(1)
  })
})
