import { checkCanvas } from '../shared/canvas'
import type { TabletTools } from '../shared/model'
import {
  maxActions,
  maxPacket,
  TabletDrawing,
  type CanvasList,
  type DrawingEdit,
  type TabletReply,
} from '../shared/tablet'
import { keyString, newKey, readKey, seal, unseal } from '../shared/tabletWire'

// Keep the validated drawing at each batch boundary. A save receipt can
// advance the durable frame without replaying and rechecking every stroke.
type Batch = {
  actions: DrawingEdit[]
  bytes: number
  after: TabletDrawing
  sent: boolean
}

// The tab keeps its own key and unacknowledged edits in memory. A new tab
// (even with the same QR code) cannot take over an approved drawing.
export class TabletConnection {
  private readonly key = newKey()
  private invitation?: Uint8Array
  private socket?: WebSocket
  private retry?: number
  private timeout?: number
  private disconnectedAt = Date.now()
  private saved = 0
  private queue: Batch[] = []
  private revision = 0
  private confirmed?: TabletDrawing
  private refreshList = false
  choices?: CanvasList
  picking = false
  switching = false
  issue = ''
  private penDown = false
  private toolsChanged = false
  private pauseRequest?: string
  private changed = () => {}
  connected = false
  closing = false
  paused = false
  version = 0
  // Keep the view lock for this tablet session, including canvas switches.
  // Unlike the drawing tools it never travels to the computer.
  viewLocked = true
  tools: TabletTools = { pen: 'ink', highlighter: 'yellow', touch: false }
  ended = ''
  code = ''
  label = ''
  drawing?: TabletDrawing

  get pending() {
    return this.queue.reduce((count, batch) => count + batch.actions.length, 0)
  }

  start(changed: () => void) {
    this.changed = changed
    const code = location.hash.slice(1)
    history.replaceState(null, '', '/')
    try {
      this.invitation = readKey(code)
    } catch {
      this.finish('Scan the code in Rillo to open a canvas.')
      return
    }
    window.addEventListener('online', () => {
      if (!this.connected) this.connect()
    })
    window.addEventListener('offline', () => this.retryLater())
    window.addEventListener('beforeunload', (e) => {
      if (this.pending) {
        e.preventDefault()
        e.returnValue = true
      }
    })
    document.addEventListener('visibilitychange', () => {
      if (document.visibilityState === 'visible' && !this.connected) this.connect()
    })
    this.connect()
  }

  private waitForReply() {
    clearTimeout(this.timeout)
    this.timeout = window.setTimeout(() => this.retryLater(), 12_000)
  }

  private connect() {
    if (this.ended) return
    clearTimeout(this.retry)
    this.socket?.close()
    const ws = new WebSocket('ws://' + location.host + '/ink')
    this.socket = ws
    ws.binaryType = 'arraybuffer'
    this.waitForReply()
    ws.onmessage = ({ data }) => {
      if (ws !== this.socket) return
      try {
        if (typeof data === 'string') {
          const { challenge, resume } = JSON.parse(data)
          if ((!resume && !this.invitation) || typeof challenge !== 'string')
            return this.finish('This invitation has closed.')
          ws.send(
            seal(resume ? this.key : this.invitation!, {
              type: 'join',
              challenge,
              loaded: this.version,
              revision: this.revision,
              key: resume ? undefined : keyString(this.key),
            }),
          )
          return
        }
        const reply = unseal(this.key, new Uint8Array(data)) as TabletReply
        this.invitation?.fill(0)
        this.invitation = undefined
        clearTimeout(this.timeout)
        // A resumed session sends the current page or replays its saved
        // state. Either confirms which note can accept the next stroke.
        if (!this.connected) this.paused = false
        this.connected = true
        if (reply.type === 'request') {
          this.code = reply.code
        } else if (reply.type === 'page') {
          if (this.pending || reply.version !== this.version + 1) throw new Error()
          if (reply.tools) this.tools = reply.tools
          checkCanvas(reply.items)
          this.drawing = new TabletDrawing(reply.items, reply.keepInk, reply.ids)
          this.confirmed = this.drawing.fork()
          this.label = (reply.pdf ? 'PDF p. ' : 'Page ') + reply.page
          this.version = reply.version
          this.revision = reply.revision ?? 0
          this.code = this.issue = ''
          this.choices = undefined
          this.paused = this.picking = this.switching = this.closing = false
          ws.send(seal(this.key, { type: 'loaded', version: this.version }))
        } else if (reply.type === 'pause' && this.drawing) {
          this.pauseRequest = reply.request
          this.paused = true
          this.picking = false
          this.pauseWhenIdle()
        } else if (reply.type === 'resume') {
          this.switching = this.paused = this.closing = false
          this.pauseRequest = undefined
        } else if (reply.type === 'list') {
          if (this.picking && this.refreshList) this.list()
          else if (this.picking) this.choices = reply
        } else if (reply.type === 'notesChanged') {
          // The host serves one request at a time. If previews are still
          // loading, request the new list as soon as the old one arrives.
          if (this.picking && this.choices) this.list()
          else if (this.picking) this.refreshList = true
        } else if (reply.type === 'unavailable') {
          this.picking = this.switching = this.closing = false
          this.issue = reply.message
        } else if (reply.type === 'patch' && this.confirmed) {
          if (reply.revision !== this.revision + 1) throw new Error()
          this.acknowledge(reply.seq)
          this.revision = reply.revision
          for (const action of reply.actions) this.confirmed.apply(action)
          this.rebase()
          ws.send(seal(this.key, { type: 'seen', revision: this.revision, version: this.version }))
        } else if (reply.type === 'restore' && this.drawing) {
          checkCanvas(reply.scene.items)
          this.acknowledge(reply.seq)
          this.confirmed = new TabletDrawing(
            reply.scene.items,
            this.drawing.keepInk,
            reply.scene.ids,
          )
          this.revision = reply.revision
          this.rebase()
          this.flush()
        } else if (reply.type === 'saved' && this.drawing) {
          this.acknowledge(reply.seq)
          // Retry the same batch number if its acknowledgement went missing.
          this.flush()
          this.pauseWhenIdle()
        } else throw new Error()
        if (this.toolsChanged && this.drawing) this.sendTools()
        if (this.queue[0]?.sent || this.paused || this.switching || (this.picking && !this.choices))
          this.waitForReply()
        this.changed()
      } catch {
        this.finish('Couldn’t open this drawing. Start a new session in Rillo.')
      }
    }
    ws.onclose = ({ code }) => {
      if (this.socket !== ws) return
      if (code === 4000) this.finish('Session ended.')
      else if (code === 4001) this.finish('The session expired. Scan a new code in Rillo.')
      else if (code === 4002) this.finish('Rillo couldn’t save the drawing.')
      else if (code === 4003) this.finish('This invitation is no longer available.')
      else this.retryLater()
    }
  }

  private retryLater() {
    if (this.ended) return
    clearTimeout(this.retry)
    clearTimeout(this.timeout)
    this.socket?.close()
    this.socket = undefined
    // After acknowledging a pause, the host may already have switched
    // notes. Keep the old page locked until reconnect resolves the switch.
    if (this.pauseRequest) this.paused = false
    this.pauseRequest = undefined
    if (this.connected) this.disconnectedAt = Date.now()
    this.connected = false
    this.picking = this.switching = false
    this.choices = undefined
    this.closing = false
    if (Date.now() - this.disconnectedAt > (this.drawing ? 300_000 : 30_000)) {
      this.finish('Connection lost. Start a new session in Rillo.')
      return
    }
    this.changed()
    this.retry = window.setTimeout(() => this.connect(), 1500)
  }

  private acknowledge(seq: number) {
    if (seq === this.saved) return
    if (seq !== this.saved + 1 || !this.queue[0]?.sent) throw new Error()
    this.saved = seq
    this.confirmed = this.queue.shift()!.after
  }

  private rebase() {
    const next = this.confirmed!.fork()
    for (const batch of this.queue) {
      for (const action of batch.actions) next.apply(action)
      batch.after = next.fork()
    }
    this.drawing = next
  }

  list(offset = 0) {
    if (
      !this.connected ||
      this.paused ||
      this.switching ||
      this.socket?.readyState !== WebSocket.OPEN
    )
      return
    this.issue = ''
    this.choices = undefined
    this.refreshList = false
    this.picking = true
    this.socket.send(seal(this.key, { type: 'list', offset, version: this.version }))
    this.waitForReply()
    this.changed()
  }

  dismiss() {
    this.picking = false
    this.choices = undefined
    this.issue = ''
    this.changed()
  }

  choose(key: string) {
    if (
      !this.connected ||
      this.switching ||
      this.paused ||
      this.socket?.readyState !== WebSocket.OPEN
    )
      return
    this.switching = true
    this.issue = ''
    this.picking = false
    this.choices = undefined
    this.socket.send(seal(this.key, { type: 'choose', key, version: this.version }))
    this.waitForReply()
    this.changed()
  }

  toggleViewLock() {
    this.viewLocked = !this.viewLocked
    this.changed()
  }

  // Preferences belong to this book, independent of the current canvas.
  // Changing a tool alone must never create a note or an undo entry.
  setTools(tools: TabletTools) {
    const { pen, highlighter, touch, widths } = this.tools
    if (
      tools.pen === pen &&
      tools.highlighter === highlighter &&
      tools.touch === touch &&
      tools.widths === widths
    )
      return
    this.tools = tools
    this.toolsChanged = true
    this.sendTools()
  }

  private sendTools() {
    if (!this.connected || this.socket?.readyState !== WebSocket.OPEN) return
    this.socket.send(seal(this.key, { type: 'tools', version: this.version, tools: this.tools }))
    this.toolsChanged = false
  }

  edit(action: DrawingEdit) {
    if (this.ended || this.closing || !this.drawing || (this.paused && !this.pauseRequest)) return
    if (this.pending >= 500)
      throw new Error('Reconnect to save the waiting edits before drawing more.')
    // Measure UTF-8 bytes, including room for the packet envelope. Never
    // append to a sent batch, which must stay identical across retries.
    const bytes = new TextEncoder().encode(JSON.stringify(action)).byteLength + 1
    const size = 512 + bytes
    if (size > maxPacket) throw new Error('This edit is too large to send to the computer.')
    this.drawing.apply(action)
    const after = this.drawing.fork()
    const tail = this.queue.at(-1)
    if (tail && !tail.sent && tail.actions.length < maxActions && tail.bytes + bytes <= maxPacket) {
      tail.actions.push(action)
      tail.bytes += bytes
      tail.after = after
    } else this.queue.push({ actions: [action], bytes: size, after, sent: false })
    if (!this.queue[0].sent) this.flush()
    this.changed()
  }

  writing(active: boolean) {
    this.penDown = active
    if (!active) this.pauseWhenIdle()
  }

  private pauseWhenIdle() {
    if (!this.pauseRequest || this.penDown || this.pending || !this.connected) return
    if (this.socket?.readyState !== WebSocket.OPEN) return
    this.socket.send(
      seal(this.key, {
        type: 'paused',
        request: this.pauseRequest,
        seq: this.saved,
        version: this.version,
      }),
    )
    this.pauseRequest = undefined
    this.waitForReply()
  }

  private flush() {
    const batch = this.queue[0]
    if (!batch || !this.connected || this.socket?.readyState !== WebSocket.OPEN) return
    batch.sent = true
    this.socket.send(
      seal(this.key, {
        type: 'edit',
        version: this.version,
        seq: this.saved + 1,
        actions: batch.actions,
      }),
    )
    this.waitForReply()
  }

  done() {
    if (this.pending || this.paused || this.penDown) return
    if (this.connected && this.socket?.readyState === WebSocket.OPEN) {
      this.closing = true
      this.socket.send(seal(this.key, { type: 'done' }))
      this.waitForReply()
      this.changed()
    } else this.finish('Session ended.')
  }

  finish(message: string) {
    clearTimeout(this.retry)
    clearTimeout(this.timeout)
    this.socket?.close()
    this.socket = undefined
    this.key.fill(0)
    this.invitation?.fill(0)
    this.ended = message
    this.connected = false
    this.code = ''
    this.confirmed = undefined
    this.choices = undefined
    this.picking = this.switching = false
    if (!this.pending) this.drawing = undefined
    this.changed()
  }

  discard() {
    this.queue = []
    this.finish('Session ended.')
  }
}
