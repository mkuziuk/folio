import { lazy, Suspense, useEffect, useRef, useState, useReducer } from 'react'
import { Check, ChevronDown, Copy, Layers, Tablet, WifiOff } from 'lucide-react'
import { errorMessage, type Mark } from '../../shared/model'
import {
  type TabletEvent,
  type TabletInvitation,
  type TabletHandoff,
  type CanvasList as Choices,
} from '../../shared/tablet'
import { CanvasList } from '../canvas/CanvasList'
import { Busy, Modal, Pop, useCurrent } from '../components/UI'
import { useApp } from '../state'
import { prepareTablet, SharedNote, type BookCanvases } from './tabletSession'
import './tablet.css'

const SharedEditor = lazy(() => import('./SharedEditor'))
export type WriteOnTablet = (target: TabletHandoff, mirror?: boolean) => Promise<boolean>

function SwitchCanvas({ session, compact = false }: { session: SharedNote; compact?: boolean }) {
  const { error } = useApp()
  const [picking, setPicking] = useState(false)
  const [list, setList] = useState<Choices>()
  const load = (offset = 0) => {
    setList(undefined)
    void session.list(offset).then(setList).catch(error)
  }
  useEffect(() => setPicking(false), [session.mark.id, session.offline])
  return (
    <Pop
      label="Canvas notes"
      align={compact ? 'center' : 'start'}
      open={picking}
      onOpenChange={(open) => {
        setPicking(open)
        if (open) load()
      }}
      className="desktop-picker"
      trigger={
        <button
          aria-label={compact ? 'Switch tablet canvas' : 'Choose canvas note'}
          title="Choose a canvas for both screens"
          className={compact ? 'tablet-switch' : 'canvas-picker-btn'}
          disabled={session.offline || session.changing}
        >
          {!compact && (
            <>
              <Layers size={16} />
              p. {session.page}
            </>
          )}
          <ChevronDown size={14} />
        </button>
      }
    >
      <CanvasList
        list={list}
        load={load}
        choose={(key) => {
          setPicking(false)
          if (list?.choices.some((c) => c.key === key && c.active)) return
          void session.select(key).catch(error)
        }}
      />
    </Pop>
  )
}

export function useTablet(
  book: BookCanvases & {
    readText: (mark: Mark) => void
    put: (mark: Mark, expected?: string | null) => Promise<boolean>
  },
) {
  const { alert, error, opened, update } = useApp()
  const callbacks = useCurrent({ alert, error, book, update, opened })
  const live = useRef<SharedNote | undefined>(undefined)
  const [session, show] = useState<SharedNote>()
  const [, refresh] = useReducer((x) => x + 1, 0)
  const [mirror, setMirror] = useState(false)
  const [request, setRequest] = useState<{
    target: TabletHandoff
    resolve: (allowed: boolean) => void
  }>()
  async function allow(id: string, code: string, draft: TabletHandoff) {
    const { target, items } = await prepareTablet(draft)
    const current = new SharedNote(id, target, items, () => callbacks.current.book, refresh, error)
    live.current = current
    try {
      current.mark = await window.rillo.allowTablet(id, code, target)
      if (target.save) book.reflect(target.mark.id, current.mark)
      if (live.current === current) show(current)
    } catch (e) {
      if (live.current === current) live.current = undefined
      throw e
    }
  }

  // useMarks puts the latest edit first. Refresh an open picker when a
  // highlight becomes a note, without reloading previews for every stroke.
  const latest = book.marks[0]
  const other = latest?.id === session?.mark.id ? undefined : latest
  useEffect(() => {
    if (session)
      void window.rillo.tabletPicker(session.id, { type: 'notesChanged' }).catch(() => {})
  }, [session, book.marks.length, other, session?.mark.type])

  useEffect(() => {
    async function receive(event: TabletEvent) {
      const current = live.current
      if (!current || event.id !== current.id) return
      if (event.type === 'ended') {
        current.close()
        live.current = undefined
        show(undefined)
        setMirror(false)
        if (event.reason === 'expired') callbacks.current.alert('Tablet session expired')
        return
      }
      if (event.type === 'connected' || event.type === 'disconnected') {
        current.offline = event.type === 'disconnected'
        refresh()
        return
      }
      if (event.type === 'checkpoint') {
        current.drawing.checkpoint()
        refresh()
        return
      }
      if (event.type === 'list' || event.type === 'choose' || event.type === 'done') {
        try {
          if (event.type === 'list') {
            const choices = await current.list(event.offset)
            if (live.current === current)
              await window.rillo.tabletPicker(current.id, { type: 'list', ...choices })
          } else if (event.type === 'done') await current.end(true)
          else if (event.type === 'choose') await current.select(event.key)
        } catch {
          if (live.current === current)
            await window.rillo
              .tabletPicker(current.id, {
                type: 'unavailable',
                message: 'Finish editing on the computer and choose a canvas again.',
              })
              .catch(() => {})
        }
        return
      }
      if (event.type === 'tools') {
        const book = callbacks.current.opened
        if (book?.id === current.mark.bookId) {
          void callbacks.current.update({
            type: 'edit',
            ids: [book.id],
            changes: { tabletTools: event.tools },
          })
        }
        return
      }
      if (event.type !== 'edit') return
      try {
        current.edit(event.actions, event.seq)
      } catch (e) {
        if (live.current !== current) return
        callbacks.current.error(e)
        await window.rillo.endTablet(current.id, true)
      }
    }
    const unsubscribe = window.rillo.onTablet((event) => void receive(event))
    return () => {
      unsubscribe()
      live.current?.close()
      if (live.current) void window.rillo.endTablet(live.current.id)
      live.current = undefined
    }
  }, [callbacks])

  const open = (mark?: Mark) => {
    if (!session) return
    if (mark && mark.id !== session.mark.id) {
      void session
        .switchTo(mark)
        .then(() => {
          if (live.current === session) setMirror(true)
        })
        .catch(error)
    } else setMirror(true)
  }
  async function save(mark: Mark, expected?: string | null, original?: Mark) {
    const current = live.current
    if (!current || current.mark.id !== mark.id) return callbacks.current.book.put(mark, expected)
    try {
      await current.revise(mark, expected ?? null, original)
      return true
    } catch (e) {
      callbacks.current.error(e)
      return false
    }
  }
  const write: WriteOnTablet = async (target, showCanvas = false) => {
    if (!session) return new Promise((resolve) => setRequest({ target, resolve }))
    const active = target.mark.id === session.mark.id
    if (active) {
      if (target.save) {
        await session.revise(target.mark, target.original?.revision ?? null, target.original)
      }
    } else await session.handoff(target)
    if (live.current !== session) return false
    if (showCanvas || active) setMirror(true)
    else alert('Opened on tablet')
    return true
  }
  function finishPairing(allowed: boolean) {
    request?.resolve(allowed)
    setRequest(undefined)
  }
  return {
    write,
    pairing: request && (
      <PairTablet
        cancel={() => finishPairing(false)}
        done={() => finishPairing(true)}
        allow={(id, code) => allow(id, code, request.target)}
        saving={request.target.save}
      />
    ),
    open,
    save,
    create:
      session && !session.offline
        ? () =>
            void session
              .switchTo()
              .then(() => {
                if (live.current === session) setMirror(true)
              })
              .catch(error)
        : undefined,
    mark: session?.mark.id,
    recolor: session
      ? (color: Mark['color']) => {
          const { mark } = session
          void save({ ...mark, color }, mark.canvas?.key ?? null, mark)
        }
      : undefined,
    add:
      session && !session.offline && !session.changing
        ? {
            label: 'Add to p. ' + session.page,
            send: (mark: Mark) => {
              if (mark.image)
                void session
                  .clip(mark.image)
                  .then(() => alert('Added to tablet canvas on page ' + session.page))
                  .catch(error)
            },
          }
        : undefined,
    control: session && (
      <div className="tablet-control">
        <button
          className="tablet-live"
          onClick={() => open()}
          aria-label="Show tablet canvas"
          title={'Edit the shared canvas on page ' + session.page}
        >
          {session.offline ? <WifiOff size={16} /> : <Tablet size={16} />}
          <span>
            {session.offline ? 'Tablet offline' : session.changing ? 'Switching…' : 'Shared canvas'}{' '}
            · p. {session.page}
          </span>
        </button>
        <SwitchCanvas compact session={session} />
      </div>
    ),
    preview: session && mirror && (
      <Suspense fallback={null}>
        <SharedEditor
          session={session}
          close={() => setMirror(false)}
          readText={() => {
            setMirror(false)
            book.readText(session.mark)
          }}
        >
          <SwitchCanvas session={session} />
        </SharedEditor>
      </Suspense>
    ),
  }
}

function PairTablet({
  allow,
  saving,
  cancel,
  done,
}: {
  allow: (id: string, code: string) => Promise<void>
  saving: boolean
  cancel: () => void
  done: () => void
}) {
  const [invitation, setInvitation] = useState<TabletInvitation>()
  const [address, setAddress] = useState<string>()
  const [code, setCode] = useState('')
  const [issue, setIssue] = useState('')
  const [busy, setBusy] = useState(false)
  const [copied, setCopied] = useState(false)
  const [attempt, retry] = useState(0)
  const owner = useRef('')

  useEffect(() => {
    let live = true
    setInvitation(undefined)
    setIssue('')
    setCopied(false)
    setCode('')
    const unsubscribe = window.rillo.onTablet((event) => {
      if (event.id !== owner.current) return
      if (event.type === 'request') {
        setIssue('')
        setCode(event.code)
      }
      if (event.type === 'disconnected') setIssue('Tablet disconnected. Scan a new code.')
      if (event.type === 'ended')
        setIssue(event.reason === 'expired' ? 'This code expired.' : 'Session ended.')
    })
    void window.rillo
      .startTablet(address)
      .then((result) => {
        if (!live) return window.rillo.endTablet(result.id)
        owner.current = result.id
        setInvitation(result)
      })
      .catch((e) => {
        if (live) setIssue(errorMessage(e))
      })
    return () => {
      live = false
      unsubscribe()
      if (owner.current) void window.rillo.endTablet(owner.current)
      owner.current = ''
    }
  }, [address, attempt])

  async function approve() {
    if (!invitation || busy) return
    setBusy(true)
    try {
      await allow(invitation.id, code)
      owner.current = ''
      done()
    } catch (e) {
      setBusy(false)
      setIssue(errorMessage(e))
    }
  }
  return (
    <Modal
      title="Write on tablet"
      className="tablet-pair"
      onClose={() => {
        if (!busy) cancel()
      }}
      onKeyDown={(e) => e.stopPropagation()}
    >
      {issue ? (
        <>
          <p role="alert">{issue}</p>
          <div className="actions">
            <button className="btn toned" onClick={cancel}>
              Close
            </button>
            <button className="btn primary" onClick={() => retry((n) => n + 1)}>
              New code
            </button>
          </div>
        </>
      ) : !invitation ? (
        <Busy />
      ) : code ? (
        <>
          <strong className="tablet-code">
            {code.slice(0, 3)} {code.slice(3)}
          </strong>
          <p>
            Check that the codes match. This tablet can choose notes by page, view clippings and
            edit canvases in this book until you end the session. Note text and the book stay on
            this computer.
          </p>
        </>
      ) : (
        <>
          <p>
            Connect both devices to the same trusted network. Scan with your tablet’s camera and
            open the link.
          </p>
          <img
            className="tablet-qr"
            alt="Scan to request access to this canvas"
            src={invitation.qr}
          />
          {invitation.addresses.length > 1 && (
            <label>
              Local address
              <select
                value={new URL(invitation.url).hostname}
                onChange={(e) => setAddress(e.target.value)}
              >
                {invitation.addresses.map((ip) => (
                  <option key={ip}>{ip}</option>
                ))}
              </select>
            </label>
          )}
          <p className="tablet-info">
            Share this book’s canvases over local HTTP. The code expires in two minutes.
          </p>
        </>
      )}
      {invitation && !issue && !code && (
        <button
          className="text-btn"
          onClick={() => {
            void navigator.clipboard
              .writeText(invitation.url)
              .then(() => setCopied(true))
              .catch(() => setIssue('Couldn’t copy this link.'))
          }}
        >
          {copied ? <Check size={15} /> : <Copy size={15} />}
          {copied ? 'Link copied' : 'Copy pairing link'}
        </button>
      )}
      {code && !issue && (
        <div className="actions">
          <button className="btn toned" disabled={busy} onClick={cancel}>
            Decline
          </button>
          <button className="btn primary" disabled={busy} onClick={() => void approve()}>
            {saving ? 'Save and allow' : 'Allow tablet'}
          </button>
        </div>
      )}
    </Modal>
  )
}
