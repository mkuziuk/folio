import { useEffect, useRef, useState } from 'react'
import {
  ArrowDownToLine,
  Check,
  CircleAlert,
  FolderOpen,
  RefreshCw,
  ShieldCheck,
} from 'lucide-react'
import type { UpdateAction, UpdateState } from '../../shared/updates'
import { useApp } from '../state'
import { Busy, Modal, Row, Toggle, useCurrent } from './UI'
import './updates.css'

function useUpdateStatus() {
  const [state, setState] = useState<UpdateState>()
  const { error } = useApp()
  useEffect(() => {
    let received = false
    const off = window.folio.onUpdateStatus((value) => {
      received = true
      setState(value)
    })
    window.folio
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
  return state
}

export function UpdateNotices({ visible, show }: { visible: boolean; show: () => void }) {
  const {
    library: { settings },
    alert,
  } = useApp()
  const modal = useCurrent({ visible, show })
  useEffect(
    () =>
      window.folio.onUpdateStatus((s) => {
        if (modal.current.visible) return
        if (s.phase === 'ready' || s.phase === 'available') {
          alert({
            message:
              'Folio ' +
              s.latest +
              (s.phase === 'ready' ? ' is ready to install' : ' is available'),
            action: 'View',
            onAction: modal.current.show,
          })
        }
      }),
    [alert, modal],
  )
  useEffect(() => {
    if (!settings.checkForUpdates) return
    const key = 'folio.last-update-check'
    async function check() {
      const last = Number(localStorage.getItem(key)) || 0
      if (last <= Date.now() && Date.now() - last < 86400000) return
      const state = await window.folio.updateStatus()
      if (!['idle', 'current', 'error'].includes(state.phase)) return
      localStorage.setItem(key, String(Date.now()))
      await window.folio.updateApp('check')
    }
    const start = window.setTimeout(() => void check().catch(() => {}), 2500)
    const interval = window.setInterval(() => void check().catch(() => {}), 3600000)
    return () => {
      clearTimeout(start)
      clearInterval(interval)
    }
  }, [settings.checkForUpdates])
  return null
}

export function UpdateRow({ onOpen }: { onOpen: () => void }) {
  const state = useUpdateStatus()
  const phase = state?.phase
  const label =
    phase === 'ready'
      ? 'Update Ready'
      : phase === 'available'
        ? 'View Update'
        : phase === 'preparing' || phase === 'checking'
          ? 'View Progress'
          : 'Check for Updates'
  return (
    <Row label="Software Update" description={state ? 'Folio ' + state.current : 'Folio'}>
      <button className="btn toned" onClick={onOpen}>
        {label}
      </button>
    </Row>
  )
}

export function SoftwareUpdate({ onClose }: { onClose: () => void }) {
  const {
    library: { settings },
    configure,
    error,
    importing,
  } = useApp()
  const state = useUpdateStatus()
  const checked = useRef(false)
  const run = (action: UpdateAction) => void window.folio.updateApp(action).catch(error)
  useEffect(() => {
    if (!state || checked.current) return
    checked.current = true
    if (['idle', 'current', 'error'].includes(state.phase))
      void window.folio.updateApp('check').catch(error)
  }, [state, error])
  const phase = state?.phase ?? 'checking'
  const kind = state?.kind ?? 'mac'
  const version = 'Folio ' + (state?.latest ?? state?.current ?? '')
  const size = state?.size ? Math.ceil(state.size / 1048576) + ' MB' : ''
  const archive = kind === 'zip' || kind === 'tar'
  const title = {
    idle: 'Check for updates',
    checking: 'Checking for updates…',
    current: 'Folio is up to date',
    available: version + ' is available',
    preparing: kind === 'mac' ? 'Preparing ' + version : 'Downloading ' + version,
    ready: version + ' is ready',
    installing: kind === 'mac' ? 'Preparing to restart…' : 'Opening the update…',
    error: 'Update unavailable',
  }[phase]
  const detail =
    state?.detail ??
    {
      idle: 'Check the latest stable release on GitHub.',
      checking: 'Looking for a stable release on GitHub.',
      current: version + ' is the latest version for this device.',
      available:
        kind === 'mac'
          ? 'Folio will build the verified release on this Mac using Apple’s Command Line Tools. You can keep reading.'
          : 'Download the verified ' +
            {
              setup: 'Windows installer',
              zip: 'portable ZIP',
              deb: 'Debian package',
              tar: 'Linux archive',
            }[kind] +
            ' (' +
            size +
            ') to Downloads.',
      preparing: 'Preparing the update…',
      ready:
        kind === 'mac'
          ? 'Restart to install the update. Your books and notes will stay in place.'
          : kind === 'setup'
            ? 'Folio will quit when Windows opens Setup. Follow the installer to finish.'
            : kind === 'deb'
              ? 'Install with your package manager, then reopen Folio.'
              : 'Quit Folio and extract the archive into a new folder. Your library stays on this device.',
      installing:
        kind === 'setup'
          ? 'Check for a Windows security prompt. Folio stays open if you cancel.'
          : 'Please wait a moment.',
      error: 'Please try again.',
    }[phase]
  const working = phase === 'checking' || phase === 'preparing' || phase === 'installing'
  const Icon =
    phase === 'error'
      ? CircleAlert
      : phase === 'current'
        ? Check
        : phase === 'ready'
          ? ShieldCheck
          : ArrowDownToLine
  const progress = state?.progress
  const install =
    kind === 'mac'
      ? 'Install and Restart'
      : kind === 'setup'
        ? 'Open Setup and Quit'
        : kind === 'deb'
          ? 'Open Installer'
          : 'Show in Folder'
  return (
    <Modal title="Software Update" className="software-update" onClose={onClose}>
      <div className="update-summary">
        <div className="update-symbol">{working ? <Busy /> : <Icon size={22} />}</div>
        <div className="grow">
          <h3 role="status">{title}</h3>
          <p>{detail}</p>
          {state?.latest && phase !== 'error' && (
            <div className="update-meta">
              <ShieldCheck size={14} /> Verified release <span>·</span> Installed {state.current}
            </div>
          )}
        </div>
      </div>
      {phase === 'preparing' && (
        <div className="update-progress">
          <progress aria-label="Update progress" max={100} value={progress} />
          {progress !== undefined && <span>{progress}%</span>}
        </div>
      )}
      <Row
        label="Check automatically"
        description="Once a day while Folio is open. Downloads are manual."
      >
        <Toggle
          label="Check automatically"
          checked={settings.checkForUpdates}
          onChange={(checkForUpdates) => configure({ checkForUpdates })}
        />
      </Row>
      <div className="actions">
        {working && phase !== 'installing' && (
          <button className="btn toned" onClick={() => run('cancel')}>
            Cancel
          </button>
        )}
        {phase === 'ready' && !archive && kind !== 'mac' && (
          <button className="btn toned" onClick={() => run('reveal')}>
            <FolderOpen size={15} /> Show in Folder
          </button>
        )}
        {(phase === 'idle' || phase === 'current' || phase === 'error') && (
          <button className="btn toned" onClick={() => run('check')}>
            <RefreshCw size={14} /> {phase === 'error' ? 'Try Again' : 'Check Again'}
          </button>
        )}
        {phase === 'available' && (
          <button className="btn primary" onClick={() => run('prepare')}>
            {kind === 'mac' ? 'Prepare Update' : 'Download Update'}
          </button>
        )}
        {phase === 'ready' && (
          <button className="btn primary" disabled={importing} onClick={() => run('install')}>
            {install}
          </button>
        )}
        {(phase === 'preparing' || phase === 'current') && (
          <button className="btn primary" onClick={onClose}>
            {phase === 'current' ? 'Done' : 'Keep Reading'}
          </button>
        )}
      </div>
    </Modal>
  )
}
