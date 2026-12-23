import { createContext, useContext, useEffect, useRef, useState, type ReactNode } from 'react'
import { CircleArrowUp } from 'lucide-react'
import type { UpdateSnapshot } from '../../shared/updates'
import { useApp } from '../state'
import { Busy, Tip, overlayOpen, useCurrent } from './UI'

const hour = 60 * 60 * 1000
const day = 24 * hour
const lastCheck = 'rillo.last-update-check'
const reminder = 'rillo.update-reminder'

type Center = {
  state?: UpdateSnapshot
  show: () => void
  label: string
  summary: string
  working: boolean
}

const CenterContext = createContext<Center | null>(null)

export function useUpdates() {
  const value = useContext(CenterContext)
  if (!value) throw new Error('Missing update center.')
  return value
}

// Only the indicator survives a relaunch. Always recheck with the main process
// before showing a download or install action. No package or URL is cached.
function readReminder() {
  try {
    const saved = JSON.parse(localStorage.getItem(reminder) ?? 'null')
    const version = (v: unknown) =>
      typeof v === 'string' && /^\d{1,8}\.\d{1,8}\.\d{1,8}$/.test(v) ? v : undefined
    return { current: version(saved?.current), app: version(saved?.app), cli: version(saved?.cli) }
  } catch {
    return {}
  }
}

export function checkUpdates(state: UpdateSnapshot, refresh = false) {
  const check = (phase: string) =>
    ['idle', 'current', 'missing', 'error', 'updated'].includes(phase) ||
    (refresh && phase === 'available')
  const app = check(state.phase)
  const cli = check(state.codex.phase)
  if (app || cli) localStorage.setItem(lastCheck, String(Date.now()))
  return Promise.all([
    app && window.rillo.updateApp('check'),
    cli && window.rillo.updateCodex('check'),
  ])
}

export function UpdateCenter({
  visible,
  show,
  children,
}: {
  visible: boolean
  show: () => void
  children: ReactNode
}) {
  const {
    library: { settings },
    alert,
    error,
  } = useApp()
  const [state, setState] = useState<UpdateSnapshot>()
  const latest = useCurrent({ state, visible, show })
  const [saved] = useState(readReminder)
  useEffect(() => {
    let received = false
    const off = window.rillo.onUpdateStatus((value) => {
      received = true
      setState(value)
    })
    window.rillo
      .updateStatus()
      .then((value) => {
        if (!received) setState(value)
      })
      .catch(error)
    return () => {
      received = true
      off()
    }
  }, [error])

  useEffect(() => {
    if (!settings.checkForUpdates) return
    let timer: number
    function schedule() {
      clearTimeout(timer)
      const elapsed = Date.now() - Number(localStorage.getItem(lastCheck))
      const due = !Number.isFinite(elapsed) || elapsed < 0 || elapsed >= day
      const { state, visible } = latest.current
      if (due && state && !visible && navigator.onLine)
        void checkUpdates(state, true).catch(() => {})
      const delay = due ? (state ? hour : 6000) : Math.min(day - elapsed, hour)
      timer = window.setTimeout(schedule, delay)
    }
    // Let the shelf finish loading. Re-evaluate the clock after sleep or reconnect.
    timer = window.setTimeout(schedule, 6000)
    window.addEventListener('online', schedule)
    window.addEventListener('focus', schedule)
    return () => {
      clearTimeout(timer)
      window.removeEventListener('online', schedule)
      window.removeEventListener('focus', schedule)
    }
  }, [settings.checkForUpdates, latest])

  const phase = state?.phase
  const codex = state?.codex
  const app =
    phase === 'idle' && saved.current === state?.current
      ? saved.app
      : phase && ['available', 'ready', 'preparing', 'installing'].includes(phase)
        ? state?.latest
        : undefined
  const cli =
    codex?.phase === 'idle'
      ? saved.cli
      : codex?.phase === 'available' || codex?.phase === 'installing'
        ? codex.latest
        : undefined
  const checking = phase === 'checking' || codex?.phase === 'checking'
  const working = phase === 'preparing' || phase === 'installing' || codex?.phase === 'installing'
  const ready = phase === 'ready'
  useEffect(() => {
    if (!state || checking || working) return
    if (app || cli)
      localStorage.setItem(reminder, JSON.stringify({ current: state.current, app, cli }))
    else localStorage.removeItem(reminder)
  }, [app, cli, state, checking, working])

  // Coalesce the two background checks into one announcement. The indicator
  // remains available even after the toast has gone or the window was closed.
  const announced = useRef('')
  useEffect(() => {
    if (checking || working || !state) return
    const rillo = phase === 'available' || ready ? app : undefined
    const codexVersion = codex?.phase === 'available' ? cli : undefined
    if (!rillo && !codexVersion) return
    const key = [rillo, codexVersion, ready].join('/')
    if (key === announced.current) return
    announced.current = key
    if (visible || overlayOpen()) return
    const message = ready
      ? 'Rillo ' + rillo + ' is ready to install'
      : rillo && codexVersion
        ? 'Rillo and Codex CLI updates are available'
        : (rillo ? 'Rillo ' + rillo : 'Codex CLI ' + codexVersion) + ' is available'
    alert({ message, action: 'View', onAction: latest.current.show })
  }, [app, cli, phase, codex?.phase, state, ready, checking, working, visible, alert, latest])

  const previous = useRef<UpdateSnapshot | undefined>(undefined)
  useEffect(() => {
    if (
      !visible &&
      previous.current?.codex.phase === 'installing' &&
      codex?.phase !== 'installing'
    ) {
      if (codex?.phase === 'updated') alert('Codex CLI updated to ' + codex.current)
      if (codex?.phase === 'error')
        alert({ message: 'Codex CLI update failed', error: true, action: 'View', onAction: show })
    }
    previous.current = state
  }, [state, codex, alert, visible, show])

  const label = working
    ? state?.progress === undefined
      ? 'Updating'
      : 'Updating ' + state.progress + '%'
    : ready
      ? 'Update ready'
      : app && cli
        ? '2 updates'
        : app || cli
          ? 'Update'
          : ''
  const summary = [app && 'Rillo ' + app, cli && 'Codex CLI ' + cli].filter(Boolean).join(' · ')
  return (
    <CenterContext.Provider value={{ state, label, summary, working, show }}>
      {children}
    </CenterContext.Provider>
  )
}

export function UpdateButton({ compact = false }: { compact?: boolean }) {
  const { label, show, summary, working } = useUpdates()
  if (!label) return null
  return (
    <Tip label={summary} side="bottom">
      <button
        type="button"
        aria-label={label + ' · ' + summary}
        className={compact ? 'icon-btn reader-update' : 'shelf-update'}
        onClick={show}
      >
        {working ? <Busy /> : <CircleArrowUp size={compact ? 18 : 15} />}
        {!compact && <span className="update-label">{label}</span>}
      </button>
    </Tip>
  )
}
