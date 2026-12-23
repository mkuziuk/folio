import { randomInt, randomUUID } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { createServer, type IncomingMessage } from 'node:http'
import { isIPv4 } from 'node:net'
import { networkInterfaces } from 'node:os'
import { join } from 'node:path'
import { renderSVG } from 'uqr'
import { WebSocket, WebSocketServer } from 'ws'
import { checkCanvas } from '../shared/canvas'
import {
  maxPacket,
  readEdits,
  readTools,
  type Scene,
  type DrawingEdit,
  type PickerReply,
  type TabletEvent,
  type TabletInvitation,
  type TabletPage,
  type TabletReply,
  type TabletPatch,
} from '../shared/tablet'
import { keyString, newKey, readKey, seal, unseal } from '../shared/tabletWire'

function privateAddress(ip: string) {
  return isIPv4(ip) && /^(10\.|192\.168\.|172\.(1[6-9]|2\d|3[01])\.)/.test(ip)
}

export function tabletAddresses(interfaces = networkInterfaces()) {
  const preferred = (name: string) => /^(en|eth|wlan|wl|wi-?fi)/i.test(name)
  return [
    ...new Set(
      Object.entries(interfaces)
        .sort(([a], [b]) => Number(preferred(b)) - Number(preferred(a)))
        .flatMap(([, addresses]) =>
          (addresses ?? [])
            .filter((a) => !a.internal && privateAddress(a.address))
            .map((a) => a.address),
        ),
    ),
  ]
}

// Serve exactly three bundled files. There is no route to Electron, the
// reader's origin, a file system path, or any of the library's resources.
export function tabletAssets(folder: string) {
  return new Map(
    ['index.html', 'pad.js', 'pad.css'].map((name, i) => [
      i ? '/' + name : '/',
      {
        type: ['text/html', 'text/javascript', 'text/css'][i] + '; charset=utf-8',
        body: readFileSync(join(folder, name)),
      },
    ]),
  )
}

export class TabletSession {
  readonly id = randomUUID()
  private readonly invite = newKey()
  private readonly server = createServer({ headersTimeout: 5000, requestTimeout: 5000 })
  private readonly sockets = new WebSocketServer({
    noServer: true,
    maxPayload: maxPacket,
    perMessageDeflate: false,
  })
  private timer?: NodeJS.Timeout
  private expires = Date.now() + 120_000
  private closed = false
  private key?: Uint8Array
  private peer?: WebSocket
  private code = ''
  private content?: TabletPage & { ids?: number[] }
  private revision = 0
  private readonly pending: TabletPatch[] = []
  private loaded = false
  private listing = false
  private choosing = false
  private version = 0
  private transfer?: { request: string; finish: (ready: boolean) => void }
  private saved = 0
  private writing = false
  private mark?: string

  constructor(private readonly notify: (event: TabletEvent) => void) {}

  async start(
    assets: ReturnType<typeof tabletAssets>,
    testPeer?: string,
    address?: string,
  ): Promise<TabletInvitation> {
    const loopback = testPeer === '127.0.0.1'
    const addresses = loopback ? ['127.0.0.1'] : tabletAddresses()
    const ip = address ?? addresses[0]
    if (!ip || !addresses.includes(ip))
      throw new Error('Connect this computer to a private Wi-Fi or Ethernet network and try again.')
    let host = ''
    const local = (request: IncomingMessage) => {
      const remote = request.socket.remoteAddress ?? ''
      if (testPeer && remote !== testPeer) return false
      return !!host && request.headers.host === host && (loopback || privateAddress(remote))
    }
    const server = this.server
    server.maxConnections = 16
    server.setTimeout(10_000)
    server.on('request', (req, res) => {
      const file = assets.get(req.url ?? '')
      if (!local(req) || req.method !== 'GET' || !file) {
        res.writeHead(404, { Connection: 'close' }).end()
        return
      }
      res
        .writeHead(200, {
          'Content-Type': file.type,
          'Content-Security-Policy':
            "default-src 'none'; script-src 'self'; style-src 'self'; img-src data: blob:; connect-src ws://" +
            host +
            "; base-uri 'none'; frame-ancestors 'none'; form-action 'none'",
          'Cache-Control': 'no-store',
          'Referrer-Policy': 'no-referrer',
          'X-Content-Type-Options': 'nosniff',
          'Cross-Origin-Resource-Policy': 'same-origin',
        })
        .end(file.body)
    })
    server.on('upgrade', (req, socket, head) => {
      if (
        !local(req) ||
        req.url !== '/ink' ||
        req.headers.origin !== 'http://' + host ||
        this.closed ||
        this.sockets.clients.size >= 6
      ) {
        socket.destroy()
        return
      }
      this.sockets.handleUpgrade(req, socket, head, (ws) => this.connect(ws))
    })
    await new Promise<void>((resolve, reject) => {
      server.once('error', reject)
      server.listen(0, ip, () => {
        server.off('error', reject)
        server.on('error', () => this.end('failed'))
        resolve()
      })
    })
    const bound = server.address()
    if (this.closed || !bound || typeof bound === 'string') {
      server.close()
      throw new Error('This invitation is closed.')
    }
    host = ip + ':' + bound.port
    this.timer = setInterval(() => {
      if (Date.now() >= this.expires) this.end('expired')
    }, 1000)
    // The browser strips the fragment before making the first HTTP request.
    const url = 'http://' + host + '/#' + keyString(this.invite)
    const svg = renderSVG(url, { ecc: 'M', border: 4 })
    return {
      id: this.id,
      url,
      addresses,
      qr: 'data:image/svg+xml;base64,' + Buffer.from(svg).toString('base64'),
    }
  }

  private send(message: TabletReply) {
    if (this.peer?.readyState === WebSocket.OPEN && this.key)
      this.peer.send(seal(this.key, message))
  }

  private connect(ws: WebSocket) {
    // The invitation opens one request. A fresh key created on that tablet
    // is required to resume it. Each socket must answer its own challenge.
    const challenge = randomUUID()
    const resume = !!this.key
    ws.send(JSON.stringify({ challenge, resume }))
    let alive = true
    const heartbeat = setInterval(() => {
      if (!alive || this.peer !== ws) return ws.terminate()
      alive = false
      ws.ping()
    }, 10_000)
    ws.on('pong', () => {
      alive = true
    })
    ws.on('error', () => ws.terminate())
    ws.on('close', () => {
      clearInterval(heartbeat)
      if (ws !== this.peer || this.closed) return
      this.peer = undefined
      this.transfer?.finish(false)
      if (this.mark) this.expires = Date.now() + 300_000
      this.notify({ type: 'disconnected', id: this.id })
    })
    ws.on('message', (raw, binary) => {
      if (this.closed || ws.readyState !== WebSocket.OPEN) return
      try {
        if (!binary || !Buffer.isBuffer(raw) || Date.now() >= this.expires) throw new Error()
        const message = unseal(this.key ?? this.invite, raw)
        if (ws !== this.peer) {
          if (resume !== !!this.key || message.type !== 'join' || message.challenge !== challenge)
            throw new Error()
          if (!this.key) {
            this.key = readKey(message.key)
            this.invite.fill(0)
            this.code = String(randomInt(1_000_000)).padStart(6, '0')
          }
          this.transfer?.finish(false)
          this.peer?.terminate()
          this.peer = ws
          if (!this.mark) {
            this.send({ type: 'request', code: this.code })
            this.notify({ id: this.id, type: 'request', code: this.code })
          } else {
            this.expires = Date.now() + 2 * 3600_000
            this.choosing = this.listing = false
            if (message.loaded === this.version && this.content) {
              this.loaded = true
              const revision = message.revision ?? 0
              if (
                typeof revision !== 'number' ||
                !Number.isSafeInteger(revision) ||
                revision < 0 ||
                revision > this.revision
              )
                throw new Error()
              if (revision < this.revision - this.pending.length) {
                // A long outage can exceed the undo window. Restart both
                // histories at the same durable frame instead of applying an
                // Undo against a different object's history on each side.
                const { items, ids } = this.content
                this.checkpoint()
                this.send({
                  type: 'restore',
                  revision: this.revision,
                  seq: this.saved,
                  scene: { items, ids: ids ?? items.map((_, i) => i + 1) },
                })
              } else {
                for (const patch of this.pending) if (patch.revision > revision) this.send(patch)
                this.send({ type: 'saved', seq: this.saved })
              }
            } else if (this.content && message.loaded === this.version - 1) {
              if (this.revision) this.checkpoint()
              this.sendPage()
            } else throw new Error()
            this.notify({ id: this.id, type: 'connected' })
          }
          return
        }
        if (!this.mark) throw new Error()
        if (message.type === 'done' && !this.writing)
          return this.notify({ id: this.id, type: 'done' })
        if (message.version !== this.version) throw new Error()
        if (message.type === 'loaded') {
          this.loaded = true
          return
        }
        if (message.type === 'tools') {
          this.notify({ type: 'tools', id: this.id, tools: readTools(message.tools) })
          return
        }
        if (message.type === 'seen') {
          const { revision } = message
          if (
            typeof revision !== 'number' ||
            !Number.isSafeInteger(revision) ||
            revision > this.revision
          )
            throw new Error()
          while (this.pending.length && this.pending[0].revision <= revision) this.pending.shift()
          return
        }
        if (message.type === 'list') {
          const { offset } = message
          if (typeof offset !== 'number' || !Number.isSafeInteger(offset) || offset < 0)
            throw new Error()
          if (!this.listing && !this.transfer) {
            this.listing = true
            this.notify({ id: this.id, type: 'list', offset })
          }
          return
        }
        if (message.type === 'choose') {
          const { key } = message
          if (typeof key !== 'string' || !/^[a-f0-9-]{36}$/.test(key)) throw new Error()
          if (!this.choosing && !this.transfer) {
            this.choosing = true
            this.notify({ id: this.id, type: 'choose', key })
          }
          return
        }
        if (message.type === 'paused') {
          if (this.transfer && this.transfer.request === message.request)
            this.transfer.finish(!this.writing && message.seq === this.saved)
          return
        }
        const { seq } = message
        if (
          message.type !== 'edit' ||
          typeof seq !== 'number' ||
          !Number.isSafeInteger(seq) ||
          seq < 1
        )
          throw new Error()
        if (seq <= this.saved) return this.send({ type: 'saved', seq: this.saved })
        if (seq !== this.saved + 1) throw new Error()
        if (this.writing) return
        const actions = readEdits(message.actions)
        this.writing = true
        this.expires = Date.now() + 2 * 3600_000
        this.notify({ type: 'edit', id: this.id, seq, actions })
      } catch {
        ws.close(4003)
      }
    })
  }

  approve(code: string, mark: string, page: TabletPage, save?: () => void) {
    if (
      this.closed ||
      this.mark ||
      !this.code ||
      this.code !== code ||
      this.peer?.readyState !== WebSocket.OPEN ||
      Date.now() >= this.expires
    )
      throw new Error('This tablet is no longer waiting. Scan a new code.')
    checkCanvas(page.items)
    save?.()
    this.present(mark, page)
  }

  picker(reply: PickerReply) {
    if (reply.type === 'list') this.listing = false
    else if (reply.type === 'unavailable') this.choosing = this.listing = false
    if (!this.transfer) this.send(reply)
  }

  private checkpoint() {
    this.pending.length = 0
    this.notify({ id: this.id, type: 'checkpoint' })
  }

  private sendPage() {
    this.send({
      type: 'page',
      ...this.content!,
      version: this.version,
      revision: this.revision || undefined,
    })
  }

  private present(mark: string, content: TabletPage) {
    this.mark = mark
    this.loaded = this.choosing = this.listing = false
    this.revision = 0
    this.pending.length = 0
    this.content = content
    this.expires = Date.now() + 2 * 3600_000
    this.version++
    this.sendPage()
  }

  // Both screens can request a switch. Finish the current gesture and drain
  // the tablet queue before changing the destination of any future edits.
  change(mark: string, commit: () => TabletPage) {
    return this.pause(() => this.present(mark, commit()))
  }
  resume() {
    this.send({ type: 'resume' })
  }

  pause(readyToChange?: () => void) {
    if (!this.mark || this.transfer || !this.loaded || this.peer?.readyState !== WebSocket.OPEN)
      throw new Error('Wait for the tablet to connect and try again.')
    const request = randomUUID()
    return new Promise<void>((resolve, reject) => {
      const timer = setTimeout(() => this.transfer?.finish(false), 10_000)
      this.transfer = {
        request,
        finish: (ready) => {
          clearTimeout(timer)
          this.transfer = undefined
          try {
            if (!ready) throw new Error('The tablet is busy or offline. Try again when it’s ready.')
            readyToChange?.()
            resolve()
          } catch (e) {
            this.choosing = false
            this.send({ type: 'resume' })
            reject(e)
          }
        },
      }
      this.send({ type: 'pause', request })
    })
  }

  checkWriter(mark: string) {
    if (mark === this.mark)
      throw new Error('Open the shared canvas to edit this note while the tablet is connected.')
  }

  // A retry can arrive on a replacement socket while the original save is
  // still in flight. Acknowledge the sequence only after the database commit.
  commit(
    mark: string,
    scene: Scene,
    edit: { seq: number; actions?: never } | { actions: DrawingEdit[]; seq?: never },
    write: () => void,
  ) {
    if (
      this.closed ||
      !this.content ||
      this.mark !== mark ||
      (edit.seq !== undefined && (!this.writing || edit.seq !== this.saved + 1))
    )
      throw new Error('This canvas has changed.')
    write()
    if (this.peer?.readyState === WebSocket.OPEN) this.expires = Date.now() + 2 * 3600_000
    this.content = { ...this.content, ...scene }
    if (edit.seq !== undefined) {
      this.saved = edit.seq
      this.writing = false
      this.send({ type: 'saved', seq: this.saved })
    } else {
      // Keep only unacknowledged patches. The sequence orders each patch
      // relative to the single tablet batch that may have lost its receipt.
      const patch: TabletPatch = {
        type: 'patch',
        revision: ++this.revision,
        seq: this.saved,
        actions: edit.actions,
      }
      this.pending.push(patch)
      if (this.pending.length > 60) this.pending.shift()
      this.send(patch)
    }
  }

  end(reason: 'expired' | 'closed' | 'failed' = 'closed') {
    if (this.closed) return
    this.closed = true
    this.transfer?.finish(false)
    clearInterval(this.timer)
    this.server.close()
    this.server.closeAllConnections()
    for (const ws of this.sockets.clients) {
      ws.close(reason === 'closed' ? 4000 : reason === 'expired' ? 4001 : 4002)
      setTimeout(() => ws.terminate(), 1000).unref()
    }
    this.sockets.close()
    this.content = undefined
    this.pending.length = 0
    this.key?.fill(0)
    this.invite.fill(0)
    this.notify({ type: 'ended', id: this.id, reason })
  }
}
