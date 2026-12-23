import { once } from 'node:events'
import type { NetworkInterfaceInfo } from 'node:os'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { WebSocket } from 'ws'
import { tabletAddresses, TabletSession } from '../src/main/tablet'
import { cropPicture, defaultWidths, fullImage, maxStroke } from '../src/shared/canvas'
import { readEdits, readTools, TabletDrawing, type TabletEvent } from '../src/shared/tablet'
import { keyString, newKey, readKey, seal, unseal } from '../src/shared/tabletWire'
import { TabletConnection } from '../src/tablet/connection'

const ink = { type: 'pen', color: 'blue', size: 3, points: [5, 6, 12, 23] } as const
const add = (item: unknown) => ({ type: 'add', id: -1, item })
const [stroke] = readEdits([add(ink)])
const picture = {
  type: 'image',
  src: 'data:image/png;base64,abc',
  x: 0,
  y: 0,
  width: 64,
  height: 64,
} as const
const page = { page: 522, pdf: true, items: [picture], keepInk: false }

describe('tablet ink', () => {
  it('accepts earlier tool preferences and validates each saved width', () => {
    const tools = { pen: 'blue', highlighter: 'yellow', touch: false }
    expect(readTools(tools)).toEqual(tools)
    const sized = { ...tools, widths: { ...defaultWidths, pen: 1.5, eraser: 36 } }
    expect(readTools(sized)).toEqual(sized)
    for (const invalid of [
      null,
      {},
      { ...tools, page: 4 },
      { ...tools, pen: 'navy' },
      { ...tools, touch: 'true' },
      { ...tools, widths: null },
      { ...tools, widths: { pen: 3 } },
      { ...tools, widths: { ...defaultWidths, arrow: 0 } },
      { ...tools, widths: { ...defaultWidths, pen: '2' } },
      { ...tools, widths: { ...defaultWidths, highlighter: 101 } },
      { ...tools, widths: { ...defaultWidths, eraser: Number.NaN } },
      { ...tools, widths: { ...defaultWidths, other: 2 } },
    ])
      expect(() => readTools(invalid)).toThrow()
  })

  it('accepts only validated canvas objects and bounded operations, never paths or mark fields', () => {
    const plot = {
      type: 'plot',
      x: 0,
      y: 20,
      width: 200,
      height: 200,
      expression: 'x^2',
      from: -2,
      to: 2,
      color: 'blue',
    }
    expect(
      readEdits([
        add(ink),
        add({ ...ink, type: 'arrow' }),
        add({ ...ink, type: 'highlighter' }),
        add(picture),
        add(plot),
        { type: 'remove', id: -4, targets: [1, -1] },
        { type: 'undo', target: -4 },
        { type: 'redo', target: -4 },
      ]),
    ).toHaveLength(8)
    for (const bad of [
      null,
      {},
      1,
      [],
      picture,
      { type: 'remove' },
      { ...add(ink), id: 1 },
      { ...add(ink), id: 0 },
      { ...add(ink), bookId: 'other' },
      { type: 'undo', target: 0 },
      { type: 'undo', target: 4, page: 25 },
      { type: 'remove', id: -1, targets: [1.5] },
      { type: 'remove', id: -1, targets: [] },
      { type: 'replace', id: -1, target: 'a', item: ink },
      ...[
        {},
        null,
        { ...picture, src: 'file:///book' },
        { ...picture, src: 'https://example.com' },
        { ...picture, src: 'data:image/svg+xml;base64,YQ==' },
        { ...plot, expression: 'alert()' },
        { ...plot, text: 'extra' },
        { ...ink, src: 'file.txt' },
        { ...ink, points: [5] },
        { ...ink, size: 0 },
        { ...ink, points: [NaN, 0] },
        { ...ink, points: Array(maxStroke + 2).fill(0) },
      ].map(add),
    ])
      expect(() => readEdits([bad])).toThrow()
    expect(() => readEdits([])).toThrow()
    expect(() => readEdits(Array(17).fill(add(ink)))).toThrow()
  })

  it('preserves undo order, never erases a whole existing note and rejects stale undo targets', () => {
    const drawing = new TabletDrawing([picture], false)
    drawing.apply(stroke)
    expect(drawing.items).toEqual([picture, ink])
    drawing.apply({ type: 'remove', id: 2, targets: [-1] })
    expect(drawing.items).toEqual([picture])
    drawing.apply({ type: 'undo', target: -1 })
    expect(drawing.items).toEqual([picture])
    drawing.apply(drawing.history(false)!)
    expect(drawing.items).toEqual([picture, ink])
    drawing.apply(drawing.history(true)!)
    expect(drawing.items).toEqual([picture])
    drawing.apply(drawing.history(false)!)
    drawing.apply(drawing.edit(drawing.scene, [...drawing.items, picture], false))
    expect(drawing.redo).toHaveLength(0)
    const existing = new TabletDrawing([picture], true)
    expect(() => existing.apply({ type: 'remove', id: -1, targets: [1] })).toThrow(
      /delete the note/,
    )
    expect(existing.items).toHaveLength(1)
  })

  it('merges width changes with a simultaneous move and color change in either order', () => {
    const original = { ...ink, points: [...ink.points] }
    const desktop = new TabletDrawing([original], true)
    const tablet = desktop.fork()
    const width = tablet.edit(tablet.scene, [{ ...original, size: 7.5 }], true)
    expect(width).toEqual({ type: 'stroke', id: -2, target: 1, changes: { size: 7.5 } })
    const moved = { ...original, points: [10, 20, 12, 24], color: 'rose' as const }
    const move = desktop.edit(desktop.scene, [moved], false)
    desktop.apply(move)
    desktop.apply(readEdits([width])[0])
    tablet.apply(width)
    tablet.apply(move)
    expect(desktop.scene).toEqual(tablet.scene)
    expect(desktop.items).toEqual([{ ...moved, size: 7.5 }])
    desktop.apply(desktop.history(false)!)
    expect(desktop.items).toEqual([moved])
    for (const changes of [
      {},
      { size: 0 },
      { size: Infinity },
      { color: 'purple' },
      { points: [0] },
      { size: 4, type: 'text' },
    ])
      expect(() => readEdits([{ ...width, changes }])).toThrow()
    expect(() => new TabletDrawing([picture], true).apply(width)).toThrow()
  })

  it('sends a crop without image bytes and applies it to the latest image position', () => {
    const crop = { ...fullImage, top: 0.25 }
    const desktop = new TabletDrawing([picture], true)
    const tablet = desktop.fork()
    const cropped = cropPicture(picture, crop)
    const edit = tablet.edit(tablet.scene, [cropped], true)
    expect(edit).toEqual({ type: 'crop', id: -2, target: 1, crop })
    const moved = { ...picture, x: 25, y: 50 }
    desktop.apply(desktop.edit(desktop.scene, [moved], false))
    desktop.apply(readEdits([edit])[0])
    expect(desktop.items).toEqual([{ ...moved, y: 66, height: 48, crop }])
    desktop.apply(desktop.history(false)!)
    expect(desktop.items).toEqual([moved])
    desktop.apply(desktop.history(true)!)
    expect(desktop.items).toEqual([cropPicture(moved, crop)])
    tablet.apply(edit)
    const restore = tablet.edit(tablet.scene, [picture], true)
    desktop.apply(readEdits([restore])[0])
    expect(desktop.items).toEqual([moved])
    expect(readEdits([add(cropped)])).toEqual([add(cropped)])
    expect(() => readEdits([{ ...edit, crop: { ...crop, top: 1 } }])).toThrow()
    expect(() => readEdits([{ ...edit, src: 'unexpected' }])).toThrow()
    expect(() => readEdits([add({ ...cropped, crop: { ...crop, extra: 1 } })])).toThrow()
  })

  it('keeps a crop aligned when an offline move or resize arrives in either order', () => {
    const crop = { ...fullImage, left: 0.25, top: 0.5 }
    for (const changed of [
      { ...picture, x: 25, y: 50 },
      { ...picture, width: 128, height: 128 },
    ]) {
      const desktop = new TabletDrawing([picture], true)
      const tablet = desktop.fork()
      const cropped = cropPicture(picture, crop)
      const trim = desktop.edit(desktop.scene, [cropped], false)
      const move = tablet.edit(tablet.scene, [changed], true)
      desktop.apply(trim)
      desktop.apply(readEdits([move])[0])
      tablet.apply(move)
      tablet.apply(trim)
      expect(desktop.items).toEqual([cropPicture(changed, crop)])
      expect(desktop.scene).toEqual(tablet.scene)
      desktop.apply(desktop.history(false)!)
      expect(desktop.items).toEqual([cropped])
      desktop.apply(desktop.history(true)!)
      expect(desktop.scene).toEqual(tablet.scene)
    }
  })

  it('resizes around the original crop when the other screen reveals the full image', () => {
    const cropped = cropPicture(picture, { ...fullImage, left: 0.5 })
    const desktop = new TabletDrawing([cropped], true)
    const tablet = desktop.fork()
    const reveal = desktop.edit(desktop.scene, [picture], false)
    const resize = tablet.edit(tablet.scene, [{ ...cropped, width: 64, height: 128 }], true)
    desktop.apply(reveal)
    desktop.apply(readEdits([resize])[0])
    tablet.apply(resize)
    tablet.apply(reveal)
    expect(desktop.items).toEqual([{ ...picture, x: -32, width: 128, height: 128 }])
    expect(desktop.scene).toEqual(tablet.scene)
  })

  it('ignores a stale edit that would shrink a cropped image below the canvas limit', () => {
    const desktop = new TabletDrawing([picture], true)
    const tablet = desktop.fork()
    const cropped = cropPicture(picture, { ...fullImage, top: 0.5 })
    const small = { ...picture, width: 24, height: 24 }
    const trim = desktop.edit(desktop.scene, [cropped], false)
    const resize = tablet.edit(tablet.scene, [small], true)
    desktop.apply(trim)
    desktop.apply(readEdits([resize])[0])
    tablet.apply(resize)
    tablet.apply(trim)
    expect(desktop.items).toEqual([cropped])
    expect(tablet.items).toEqual([small])
    for (const drawing of [desktop, tablet]) {
      drawing.apply(drawing.history(false)!)
      expect(drawing.items).toEqual([picture])
    }
  })

  it('still rejects an invalid local image move before sending it to the other screen', () => {
    const drawing = new TabletDrawing([picture], true)
    const move = drawing.edit(drawing.scene, [{ ...picture, x: 100001 }], true)
    expect(() => drawing.apply(move)).toThrow()
    expect(drawing.history(false)).toBeUndefined()
  })

  it('keeps a revised label when a move arrives from an offline tablet', () => {
    const label = { type: 'text', text: 'f(x) = x', color: 'ink', size: 24, x: 0, y: 0 } as const
    const desktop = new TabletDrawing([label], true)
    const tablet = desktop.fork()
    const moved = { ...label, x: 50, y: 10 }
    const revised = { ...label, text: 'f(x) = x + 1' }
    const move = tablet.edit(tablet.scene, [moved], true)
    const text = desktop.edit(desktop.scene, [revised], false)
    desktop.apply(text)
    desktop.apply(readEdits([move])[0])
    tablet.apply(move)
    tablet.apply(text)
    expect(desktop.scene).toEqual(tablet.scene)
    expect(desktop.items).toEqual([{ ...moved, text: revised.text }])
    desktop.apply(desktop.history(false)!)
    expect(desktop.items).toEqual([revised])
    for (const fields of [1, ['note'], ['type'], ['points'], ['__proto__'], ['x', 'x'], [42]])
      expect(() => readEdits([{ ...move, fields }])).toThrow()
    expect(() => new TabletDrawing([picture], true).apply(move)).toThrow()
  })

  it('merges position independently while keeping each plot domain together', () => {
    const plot = {
      type: 'plot',
      expression: 'x',
      color: 'ink',
      x: 0,
      y: 0,
      width: 200,
      height: 200,
      from: -5,
      to: 5,
    } as const
    const desktop = new TabletDrawing([plot], true)
    const tablet = desktop.fork()
    const change = tablet.edit(tablet.scene, [{ ...plot, to: -2 }], true)
    desktop.apply(desktop.edit(desktop.scene, [{ ...plot, x: 50, from: 2 }], false))
    desktop.apply(readEdits([change])[0])
    expect(desktop.items).toEqual([{ ...plot, x: 50, to: -2 }])
  })

  it('keeps object identity across a simultaneous deletion, move and new stroke', () => {
    const second = { ...picture, x: 80 }
    const desktop = new TabletDrawing([picture, second], true)
    const tablet = desktop.fork()
    const base = desktop.scene
    const remove = tablet.edit(tablet.scene, [second], true)
    tablet.apply(remove)
    const move = desktop.edit(base, [picture, { ...second, y: 40 }], false)
    desktop.apply(remove)
    desktop.apply(move)
    tablet.apply(move)
    const host = desktop.edit(desktop.scene, [...desktop.items, { ...picture, x: 150 }], false)
    const pen = tablet.edit(tablet.scene, [...tablet.items, { ...ink, points: [1, 2] }], true)
    for (const model of [desktop, tablet]) {
      model.apply(host)
      model.apply(pen)
    }
    expect(desktop.scene).toEqual(tablet.scene)
    expect(desktop.items).toMatchObject([{ x: 80, y: 40 }, { x: 150 }, { type: 'pen' }])
    expect(new Set(desktop.scene.ids).size).toBe(3)
  })
})

const scene = { items: [picture], ids: [1] }
const assets = new Map([['/', { type: 'text/html', body: Buffer.from('tablet') }]])
let session: TabletSession
let events: TabletEvent[]
afterEach(() => {
  session?.end()
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
})
async function start() {
  events = []
  session = new TabletSession((event) => events.push(event))
  const invite = await session.start(assets, '127.0.0.1')
  const { origin, host, hash } = new URL(invite.url)
  expect(origin).toMatch(/^http:\/\/127\.0\.0\.1:/)
  const url = 'ws://' + host + '/ink'
  const invitation = readKey(hash.slice(1))
  const key = newKey()
  async function connect(rejoin = false, loaded = rejoin ? 1 : 0) {
    const ws = new WebSocket(url, { origin })
    const [frame] = await once(ws, 'message')
    const { challenge, resume } = JSON.parse(frame.toString())
    expect(resume).toBe(rejoin)
    ws.send(
      seal(resume ? key : invitation, {
        type: 'join',
        key: keyString(key),
        challenge,
        loaded,
      }),
    )
    return ws
  }
  async function reply(ws: WebSocket) {
    const [frame] = await once(ws, 'message')
    return unseal(key, frame)
  }
  async function pair() {
    const ws = await connect()
    const { code } = await reply(ws)
    const ready = reply(ws)
    session.approve(String(code), 'note', page)
    expect(await ready).toEqual({ type: 'page', version: 1, ...page })
    ws.send(seal(key, { type: 'loaded', version: 1 }))
    return ws
  }
  return { origin, url, key, invitation, connect, reply, pair }
}

async function connectedPad() {
  const { origin, invitation } = await start()
  vi.stubGlobal('location', new URL('/#' + keyString(invitation), origin))
  vi.stubGlobal('history', { replaceState() {} })
  vi.stubGlobal('document', new EventTarget())
  vi.stubGlobal('window', Object.assign(new EventTarget(), { setTimeout }))
  vi.stubGlobal(
    'WebSocket',
    class extends WebSocket {
      constructor(url: string) {
        super(url, { origin })
      }
    },
  )
  const pad = new TabletConnection()
  pad.start(() => {})
  await vi.waitFor(() => expect(pad.code).toHaveLength(6))
  session.approve(pad.code, 'note', page)
  await vi.waitFor(() => expect(pad.drawing).toBeDefined())
  return pad
}

describe('local tablet host', () => {
  it('prefers physical private IPv4 addresses and only binds to a listed address', async () => {
    const nic = (address: string, internal = false) =>
      ({ address, internal }) as NetworkInterfaceInfo
    expect(
      tabletAddresses({
        virtual: [nic('172.16.0.1')],
        lo: [nic('127.0.0.1', true), nic('10.0.0.1', true)],
        en0: [nic('192.168.5.2'), nic('172.32.0.1'), nic('::1')],
        'Wi-Fi': [nic('10.0.3.8'), nic('192.168.5.2'), nic('203.0.113.1')],
      }),
    ).toEqual(['192.168.5.2', '10.0.3.8', '172.16.0.1'])
    session = new TabletSession(() => {})
    await expect(session.start(assets, '127.0.0.1', '0.0.0.0')).rejects.toThrow(/private/)
  })

  it('serves only the bundled UI on its own origin and closes the listener', async () => {
    const { origin, url } = await start()
    const landing = await fetch(origin)
    expect(landing.headers.get('cache-control')).toBe('no-store')
    expect(landing.headers.get('content-security-policy')).toContain("frame-ancestors 'none'")
    expect(await landing.text()).toBe('tablet')
    expect((await fetch(origin + '/books')).status).toBe(404)
    expect((await fetch(origin, { method: 'POST' })).status).toBe(404)
    const denied = new WebSocket(url, { origin: 'https://example.org' })
    await once(denied, 'error')
    expect(denied.readyState).not.toBe(WebSocket.OPEN)
    session.end()
    await expect(fetch(origin)).rejects.toThrow()
    expect(events).toEqual([{ type: 'ended', reason: 'closed', id: session.id }])
  })

  it('requires a new invitation, a matching approval and the same tablet key', async () => {
    const { url, origin, connect, reply, invitation, key } = await start()
    const ws = await connect()
    const request = await reply(ws)
    expect(request).toEqual({ type: 'request', code: expect.stringMatching(/^\d{6}$/) })
    expect(() => session.approve('incorrect', 'note', page)).toThrow()
    expect(events).toEqual([{ ...request, id: session.id }])
    const other = new WebSocket(url, { origin })
    const [frame] = await once(other, 'message')
    const { challenge } = JSON.parse(frame.toString())
    other.send(seal(invitation, { type: 'join', challenge, key: keyString(newKey()) }))
    expect((await once(other, 'close'))[0]).toBe(4003)
    const snapshot = once(ws, 'message')
    session.approve(String(request.code), 'note', page)
    const [bytes] = await snapshot
    expect(() => unseal(invitation, bytes)).toThrow()
    expect(unseal(key, bytes)).toEqual({ type: 'page', version: 1, ...page })
    expect(() => session.checkWriter('note')).toThrow(/shared canvas/)
    expect(() => session.checkWriter('other')).not.toThrow()
    expect(() => session.approve(String(request.code), 'other', page)).toThrow()
    ws.send(seal(key, { type: 'edit', version: 1, seq: 1, actions: [picture] }))
    expect((await once(ws, 'close'))[0]).toBe(4003)
    expect(events.some((e) => e.type === 'edit')).toBe(false)
  })

  it('does not duplicate a batch when the connection drops before or after a commit', async () => {
    const { pair, connect, reply, key } = await start()
    const ws = await pair()
    const batch = { type: 'edit', version: 1, seq: 1, actions: [stroke] }
    const edits = () => events.filter((e) => e.type === 'edit')
    ws.send(seal(key, batch))
    await vi.waitFor(() => expect(edits()).toHaveLength(1))
    ws.terminate()
    await vi.waitFor(() => expect(events.at(-1)?.type).toBe('disconnected'))
    const second = await connect(true)
    expect(await reply(second)).toEqual({ type: 'saved', seq: 0 })
    second.send(seal(key, batch))
    second.terminate()
    await vi.waitFor(() => expect(events.at(-1)?.type).toBe('disconnected'))
    const write = vi.fn()
    expect(() => session.commit('other', scene, { seq: 1 }, write)).toThrow()
    session.commit('note', scene, { seq: 1 }, write)
    expect(write).toHaveBeenCalledOnce()
    const third = await connect(true)
    expect(await reply(third)).toEqual({ type: 'saved', seq: 1 })
    third.send(seal(key, batch))
    expect(await reply(third)).toEqual({ type: 'saved', seq: 1 })
    expect(edits()).toHaveLength(1)
    third.send(
      seal(key, { type: 'edit', version: 1, seq: 2, actions: [{ type: 'undo', target: -1 }] }),
    )
    await vi.waitFor(() => expect(edits()).toHaveLength(2))
    expect(() =>
      session.commit('note', scene, { seq: 2 }, () => {
        throw new Error('disk full')
      }),
    ).toThrow('disk full')
    session.end('failed')
    expect((await once(third, 'close'))[0]).toBe(4002)
    expect(() => session.commit('note', scene, { seq: 2 }, write)).toThrow()
  })

  it('confirms queued strokes after a lost receipt without applying them again', async () => {
    const pad = await connectedPad()
    const desktop = new TabletDrawing(page.items, false)
    const edits = () => events.filter((e) => e.type === 'edit')
    try {
      for (let i = 0; i < 21; i++)
        pad.edit({ type: 'add', id: -2 - i, item: { ...ink, points: [i, 42] } })
      expect(pad.pending).toBe(21)
      const apply = vi.spyOn(TabletDrawing.prototype, 'apply')
      for (const [index, count] of [1, 16, 4].entries()) {
        await vi.waitFor(() => expect(edits()).toHaveLength(index + 1))
        const { seq, actions } = edits()[index]
        expect(actions).toHaveLength(count)
        if (index === 0) window.dispatchEvent(new Event('offline'))
        for (const action of actions) desktop.apply(action)
        apply.mockClear()
        const remaining = pad.pending - count
        session.commit('note', desktop.scene, { seq }, () => {})
        if (index === 0) window.dispatchEvent(new Event('online'))
        await vi.waitFor(() => expect(pad.pending).toBe(remaining))
        expect(apply).not.toHaveBeenCalled()
      }
      expect(pad.drawing!.scene).toEqual(desktop.scene)
      expect(pad.drawing!.undo).toEqual(desktop.undo)
    } finally {
      pad.finish('Done')
    }
  })

  it('keeps the previous page locked if the connection drops just after agreeing to switch', async () => {
    const pad = await connectedPad()
    try {
      pad.list()
      await vi.waitFor(() => expect(events.at(-1)?.type).toBe('list'))
      await session.change('second', () => {
        window.dispatchEvent(new Event('offline'))
        return { ...page, page: 8, items: [] }
      })
      expect(pad.connected).toBe(false)
      expect(pad.paused).toBe(true)
      pad.edit(stroke)
      expect(pad.pending).toBe(0)
      window.dispatchEvent(new Event('online'))
      await vi.waitFor(() => expect(pad.version).toBe(2))
      expect(pad.paused).toBe(false)
      expect(pad.drawing!.items).toEqual([])
      pad.edit(stroke)
      await vi.waitFor(() => expect(events.at(-1)?.type).toBe('edit'))
      expect(pad.pending).toBe(1)
    } finally {
      pad.finish('Done')
    }
  })

  it('replays a missed desktop update and orders it after any acknowledged tablet edits', async () => {
    const { pair, connect, key } = await start()
    const first = await pair()
    first.send(seal(key, { type: 'edit', version: 1, seq: 1, actions: [stroke] }))
    await vi.waitFor(() => expect(events.at(-1)?.type).toBe('edit'))
    first.terminate()
    await vi.waitFor(() => expect(events.at(-1)?.type).toBe('disconnected'))
    session.commit('note', scene, { seq: 1 }, () => {})
    const action = { type: 'remove' as const, id: 5, targets: [-1] }
    session.commit('note', scene, { actions: [action] }, () => {})
    const next = await connect(true)
    const frames: unknown[] = []
    next.on('message', (data) => frames.push(unseal(key, data as Buffer)))
    await vi.waitFor(() =>
      expect(frames).toEqual([
        { type: 'patch', revision: 1, seq: 1, actions: [action] },
        { type: 'saved', seq: 1 },
      ]),
    )
    expect(events.every((e) => e.type !== 'checkpoint')).toBe(true)
  })

  it('uses a bounded history and a single durable snapshot after a long disconnect', async () => {
    const { pair, connect, reply } = await start()
    const first = await pair()
    first.terminate()
    await vi.waitFor(() => expect(events.at(-1)?.type).toBe('disconnected'))
    for (let i = 1; i <= 61; i++) {
      session.commit(
        'note',
        scene,
        { actions: [{ type: 'replace', id: i + 1, target: 1, item: picture }] },
        () => {},
      )
    }
    const next = await connect(true)
    expect(await reply(next)).toEqual({ type: 'restore', revision: 61, seq: 0, scene })
    expect(events.filter((e) => e.type === 'checkpoint')).toHaveLength(1)
  })

  it('switches only after the last edit and recovers a page lost before delivery', async () => {
    const { pair, connect, key, reply } = await start()
    const ws = await pair()
    const edit = { type: 'edit', version: 1, seq: 1, actions: [stroke] }
    ws.send(seal(key, edit))
    await vi.waitFor(() => expect(events.at(-1)?.type).toBe('edit'))
    const next = { type: 'page', ...page, page: 523, items: [] } as const
    const changed = vi.fn()
    const pause = reply(ws)
    const change = session.change('next', () => {
      changed()
      return { ...next, items: [] }
    })
    const { request } = await pause
    expect(changed).not.toHaveBeenCalled()
    const saved = reply(ws)
    session.commit('note', scene, { seq: 1 }, () => {})
    expect(await saved).toEqual({ type: 'saved', seq: 1 })
    ws.send(seal(key, { type: 'paused', version: 1, seq: 1, request }))
    await change
    ws.terminate()
    expect(changed).toHaveBeenCalledOnce()
    expect(() => session.checkWriter('next')).toThrow()
    expect(() => session.checkWriter('note')).not.toThrow()
    const retry = await connect(true, 1)
    expect(await reply(retry)).toEqual({ ...next, version: 2 })
    retry.send(seal(key, { type: 'loaded', version: 2 }))
    retry.send(seal(key, { ...edit, seq: 2 }))
    expect((await once(retry, 'close'))[0]).toBe(4003)
    expect(events.filter((e) => e.type === 'edit')).toHaveLength(1)
  })

  it('keeps the previous canvas if the tablet disconnects before it is ready', async () => {
    const { pair, connect, key, reply } = await start()
    const ws = await pair()
    ws.send(seal(key, { type: 'edit', version: 1, seq: 1, actions: [stroke] }))
    await vi.waitFor(() => expect(events.at(-1)?.type).toBe('edit'))
    const pause = reply(ws)
    const commit = vi.fn()
    const change = session.change('next', () => {
      commit()
      return page
    })
    expect(await pause).toMatchObject({ type: 'pause' })
    ws.terminate()
    await expect(change).rejects.toThrow(/busy or offline/)
    expect(commit).not.toHaveBeenCalled()
    session.commit('note', scene, { seq: 1 }, () => {})
    expect(await reply(await connect(true))).toEqual({ type: 'saved', seq: 1 })
  })

  it('expires a pending invitation before it can share any content', async () => {
    const { connect, reply } = await start()
    const { code } = await reply(await connect())
    vi.spyOn(Date, 'now').mockReturnValue(Date.now() + 121_000)
    const save = vi.fn()
    expect(() => session.approve(String(code), 'note', page, save)).toThrow()
    expect(save).not.toHaveBeenCalled()
  })
})
