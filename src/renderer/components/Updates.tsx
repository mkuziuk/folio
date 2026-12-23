import { useEffect, useRef } from 'react'
import {
  ArrowUpRight,
  CircleAlert,
  FolderOpen,
  RefreshCw,
  ShieldCheck,
  SquareTerminal,
} from 'lucide-react'
import type { CodexUpdateState, UpdateAction } from '../../shared/updates'
import { useApp } from '../state'
import { checkUpdates, useUpdates } from './UpdateCenter'
import { Busy, Logo, Modal, Row, Toggle } from './UI'
import './updates.css'

export function UpdateRow({ onOpen }: { onOpen: () => void }) {
  const { state, label, working } = useUpdates()
  const text =
    working || state?.phase === 'checking' || state?.codex.phase === 'checking'
      ? 'View Progress'
      : state?.phase === 'ready'
        ? 'Update Ready'
        : label
          ? label === '2 updates'
            ? 'View Updates'
            : 'View Update'
          : 'Check for Updates'
  const description = [
    'Rillo ' + (state?.current ?? ''),
    state?.codex.current && 'Codex CLI ' + state.codex.current,
  ]
    .filter(Boolean)
    .join(' · ')
  return (
    <Row label="Software Update" description={description}>
      <button className="btn toned" onClick={onOpen}>
        {text}
      </button>
    </Row>
  )
}

function CodexSummary({ state, disabled }: { state: CodexUpdateState; disabled: boolean }) {
  const { error } = useApp()
  const { phase, current, latest, manual } = state
  const working = phase === 'checking' || phase === 'installing'
  const title = {
    idle: 'Codex CLI',
    checking: 'Checking Codex CLI…',
    missing: 'Codex CLI not found',
    current: 'Codex CLI is up to date',
    available: 'Codex CLI ' + latest + ' is available',
    installing: 'Updating Codex CLI…',
    updated: 'Codex CLI updated',
    error: 'Codex CLI update unavailable',
  }[phase]
  const detail =
    state.detail ??
    {
      idle: 'Check the CLI used for chat.',
      checking: 'Looking for the latest stable version.',
      missing: 'Install Codex CLI to use chat. Books and notes work offline.',
      current: 'Version ' + current,
      available: 'Finish other Codex work first. The update may restart its background server.',
      installing: 'You can keep reading. Chat will reconnect when the update finishes.',
      updated: 'Version ' + current + ' is ready for chat.',
      error: 'Please try again.',
    }[phase]
  return (
    <section className="update-summary" aria-label="Codex CLI">
      <div className="update-symbol">
        {working ? (
          <Busy />
        ) : phase === 'error' ? (
          <CircleAlert size={21} />
        ) : (
          <SquareTerminal size={21} />
        )}
      </div>
      <div className="grow">
        <h3 role="status">{title}</h3>
        <p>{detail}</p>
        {phase === 'available' && <div className="update-meta">Installed {current}</div>}
        {phase === 'available' && !manual && (
          <button
            className="btn toned"
            disabled={disabled}
            onClick={() => void window.rillo.updateCodex('install').catch(error)}
          >
            Update Codex CLI
          </button>
        )}
        {(phase === 'missing' || manual) && (
          <button
            className="text-btn update-guide"
            onClick={() =>
              void window.rillo.openLink('https://developers.openai.com/codex/cli/').catch(error)
            }
          >
            Installation guide <ArrowUpRight size={14} />
          </button>
        )}
      </div>
    </section>
  )
}

export function SoftwareUpdate({ onClose }: { onClose: () => void }) {
  const {
    library: { settings },
    configure,
    error,
    importing,
  } = useApp()
  const { state } = useUpdates()
  const checked = useRef(false)
  const run = (action: UpdateAction) => void window.rillo.updateApp(action).catch(error)
  useEffect(() => {
    if (!state || checked.current) return
    checked.current = true
    void checkUpdates(state).catch(error)
  }, [state, error])
  const phase = state?.phase ?? 'checking'
  const cli = state?.codex ?? { phase: 'checking' }
  const kind = state?.kind ?? 'mac'
  const version = 'Rillo ' + (state?.latest ?? state?.current ?? '')
  const size = state?.size ? Math.ceil(state.size / 1048576) + ' MB' : ''
  const linux = kind === 'tar' || kind === 'deb'
  const restart = kind === 'mac' || linux
  const applying = linux && phase === 'installing'
  const title = {
    idle: 'Rillo',
    checking: 'Checking for updates…',
    current: 'Rillo is up to date',
    available: version + ' is available',
    preparing: restart ? 'Preparing ' + version : 'Downloading ' + version,
    ready: version + ' is ready',
    installing: restart ? 'Installing ' + version + '…' : 'Opening the update…',
    error: 'Rillo update unavailable',
  }[phase]
  const detail =
    state?.detail ??
    {
      idle: 'Check the latest stable release on GitHub.',
      checking: 'Looking for a stable release on GitHub.',
      current: 'Version ' + state?.current,
      available:
        kind === 'mac'
          ? 'Build on this Mac with Apple’s Command Line Tools. You can keep reading.'
          : linux
            ? 'Prepare the update (' + size + ') while you keep reading.'
            : 'Download the ' +
              (kind === 'setup' ? 'Windows installer' : 'portable ZIP') +
              ' (' +
              size +
              ') to Downloads.',
      preparing: 'Preparing the update…',
      ready: restart
        ? 'Install and restart Rillo. Your books and notes will stay in place.'
        : kind === 'setup'
          ? 'Rillo will quit when Windows opens Setup. Follow the installer to finish.'
          : 'Quit Rillo and extract the archive into a new folder. Your library stays on this device.',
      installing: linux
        ? 'Approve the system prompt if it appears. Rillo will reopen automatically.'
        : kind === 'setup'
          ? 'Check for a Windows security prompt. Rillo stays open if you cancel.'
          : 'Please wait a moment.',
      error: 'Please try again.',
    }[phase]
  const preparing = phase === 'preparing'
  const checking = phase === 'checking' || cli.phase === 'checking'
  const installing = phase === 'installing' || cli.phase === 'installing'
  const retry = phase === 'error' || cli.phase === 'error'
  const progress = state?.progress
  const install = restart
    ? 'Install and Restart'
    : kind === 'setup'
      ? 'Open Setup and Quit'
      : 'Show in Folder'
  return (
    <Modal
      title="Software Update"
      className="software-update"
      hideClose={applying}
      onClose={() => {
        if (!applying) onClose()
      }}
    >
      <section className="update-summary" aria-label="Rillo">
        <div className="update-symbol">
          {phase === 'checking' || preparing || phase === 'installing' ? (
            <Busy />
          ) : phase === 'error' ? (
            <CircleAlert size={21} />
          ) : (
            <Logo />
          )}
        </div>
        <div className="grow">
          <h3 role="status">{title}</h3>
          <p>{detail}</p>
          {state?.latest && phase !== 'error' && (
            <div className="update-meta">
              <ShieldCheck size={14} /> Verified release <span>·</span> Installed {state.current}
            </div>
          )}
          {preparing && (
            <div className="update-progress">
              <progress aria-label="Update progress" max={100} value={progress} />
              {progress !== undefined && <span>{progress}%</span>}
            </div>
          )}
          {phase === 'available' && (
            <button className="btn primary" onClick={() => run('prepare')}>
              {restart ? 'Prepare Update' : 'Download Update'}
            </button>
          )}
          {phase === 'ready' && (
            <div className="update-install">
              <button
                className="btn primary"
                disabled={importing || installing}
                onClick={() => run('install')}
              >
                {install}
              </button>
              {kind === 'setup' && (
                <button className="btn toned" onClick={() => run('reveal')}>
                  <FolderOpen size={15} /> Show in Folder
                </button>
              )}
            </div>
          )}
        </div>
      </section>
      <CodexSummary state={cli} disabled={phase === 'installing'} />
      <Row
        label="Check automatically"
        description="Daily while Rillo is open. You choose when to install."
      >
        <Toggle
          label="Check automatically"
          checked={settings.checkForUpdates}
          onChange={(checkForUpdates) => configure({ checkForUpdates })}
        />
      </Row>
      <div className="actions">
        {checking || preparing ? (
          <button
            className="btn toned"
            onClick={() => {
              if (phase === 'checking' || preparing) run('cancel')
              // The two "checking" notifications arrive separately.
              if (checking) void window.rillo.updateCodex('cancel').catch(error)
            }}
          >
            Cancel
          </button>
        ) : (
          !installing && (
            <button
              className="btn toned"
              onClick={() => state && void checkUpdates(state, !retry).catch(error)}
            >
              <RefreshCw size={14} /> {retry ? 'Try Again' : 'Check Again'}
            </button>
          )
        )}
        {!applying && (
          <button className="btn toned" onClick={onClose}>
            {preparing || installing ? 'Keep Reading' : 'Done'}
          </button>
        )}
      </div>
    </Modal>
  )
}
