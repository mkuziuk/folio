import { useEffect, useState } from 'react'
import {
  ArrowUpRight,
  Check,
  ChevronDown,
  Cloud,
  Copy,
  FolderSync,
  Laptop,
  LockKeyhole,
  Server,
} from 'lucide-react'
import { syncIntervals, type SyncAction, type SyncStatus } from '../../shared/sync'
import { useApp } from '../state'
import { Busy, IconButton, Menu, MenuItem, Modal, Row } from './UI'
import './sync.css'

type Run = (action: SyncAction) => Promise<SyncStatus | undefined>
const provider = (s: SyncStatus) =>
  s.provider === 'koofr' ? 'Koofr' : s.provider === 'webdav' ? 'WebDAV' : 'Synced folder'
function description(s: SyncStatus) {
  if (s.needsKeychain) return 'Sync paused · Keychain access needed'
  if (s.problem || s.needsPassword) return 'Sync needs attention'
  if (s.awaitingBackup) return 'Save a recovery key to start syncing'
  if (s.phase === 'off') return 'Keep books, notes and Codex chats on all your computers.'
  if (s.phase === 'connecting' || s.phase === 'syncing') return s.message ?? 'Syncing…'
  if (s.phase === 'paused') return 'Sync paused'
  if (s.phase === 'locked') return 'Unlock your library'
  if (s.phase === 'waiting') return 'Waiting for approval'
  if (s.pending) return 'Changes waiting to be applied'
  if (!s.lastSync) return 'Ready to sync'
  const time = new Date(s.lastSync).toLocaleString(undefined, {
    dateStyle: 'medium',
    timeStyle: 'short',
  })
  return (s.provider === 'folder' ? 'Saved to folder · ' : 'Synced · ') + time
}

function useStatus(setup = false) {
  const { error } = useApp()
  const [state, setState] = useState<SyncStatus>()
  useEffect(() => {
    let live = true
    let received = false
    const off = window.rillo.onSyncStatus((next) => {
      received = true
      setState((old) => ({ ...next, size: old?.size, suggested: old?.suggested }))
    })
    window.rillo
      .syncStatus(setup)
      .then((next) => {
        if (live)
          setState((old) =>
            received && old ? { ...old, size: next.size, suggested: next.suggested } : next,
          )
      })
      .catch(error)
    return () => {
      live = false
      off()
    }
  }, [setup, error])
  return state
}

export function SyncNotice() {
  const { showSync } = useApp()
  const status = useStatus()
  if (!status?.needsKeychain) return null
  return (
    <button
      className="tab sync-notice"
      onClick={showSync}
      aria-label="Sync paused. Open Library Sync"
    >
      <LockKeyhole size={16} />
      Sync paused
    </button>
  )
}

export function SyncRow({ onOpen }: { onOpen: () => void }) {
  const status = useStatus()
  return (
    <Row label="Library Sync" description={status ? description(status) : undefined}>
      <button className="btn toned" onClick={onOpen}>
        {!status || status.phase === 'off' ? 'Set Up Sync' : 'Manage Sync'}
      </button>
    </Row>
  )
}

function sizeLabel(size = 0) {
  return size >= 1e9
    ? (size / 1e9).toFixed(1) + ' GB'
    : size >= 1e6
      ? Math.ceil(size / 1e6) + ' MB'
      : 'less than 1 MB'
}

function Connect({ state, run }: { state: SyncStatus; run: Run }) {
  const [choice, setChoice] = useState<'folder' | 'koofr' | 'webdav'>(
    state.suggested ? 'folder' : 'koofr',
  )
  const suggested = choice === 'folder'
  const custom = choice === 'webdav'
  const [username, setUsername] = useState('')
  const [password, setPassword] = useState('')
  const [address, setAddress] = useState('')
  const { library, error } = useApp()
  const working = state.phase === 'connecting'
  function choose(provider: typeof choice) {
    setPassword('')
    setUsername('')
    setChoice(provider)
    if (state.problem) void run({ type: 'cancelSetup' })
  }
  return (
    <>
      <p>Keep all your books, notes and Codex chats available offline on every computer.</p>
      <div className="sync-account">
        <div className="sync-icon">
          {suggested ? (
            <FolderSync size={21} />
          ) : custom ? (
            <Server size={20} />
          ) : (
            <Cloud size={22} />
          )}
        </div>
        <div className="grow">
          <strong>{suggested ? 'Koofr folder found' : custom ? 'Custom WebDAV' : 'Koofr'}</strong>
          <p>
            {suggested
              ? 'Use ~/Koofr if the Koofr app syncs this folder.'
              : custom
                ? 'Connect a private folder over HTTPS'
                : '10 GB free on a new account'}
          </p>
        </div>
        {!custom && !suggested && (
          <button
            className="text-btn"
            onClick={() => void window.rillo.syncLink('account').catch(error)}
          >
            Create account <ArrowUpRight size={14} />
          </button>
        )}
      </div>
      <form
        onSubmit={(event) => {
          event.preventDefault()
          if (working) return
          void run(
            suggested
              ? { type: 'folder', suggested: true }
              : {
                  type: 'connect',
                  login: {
                    provider: custom ? 'webdav' : 'koofr',
                    address: custom ? address : undefined,
                    username,
                    password,
                  },
                },
          )
        }}
      >
        {!suggested && (
          <fieldset className="stack" disabled={working}>
            {custom && (
              <label>
                <span className="field-label">WebDAV folder URL</span>
                <input
                  required
                  type="url"
                  className="field"
                  placeholder="https://…"
                  value={address}
                  onChange={(event) => setAddress(event.target.value)}
                />
              </label>
            )}
            <label>
              <span className="field-label">{custom ? 'Username' : 'Koofr email'}</span>
              <input
                className="field"
                required
                autoComplete="off"
                type={custom ? 'text' : 'email'}
                value={username}
                onChange={(event) => setUsername(event.target.value)}
              />
            </label>
            <div>
              <div className="row sync-label">
                <label className="field-label" htmlFor="sync-secret">
                  App password
                </label>
                {!custom && (
                  <button
                    type="button"
                    className="text-btn"
                    onClick={() => void window.rillo.syncLink('password').catch(error)}
                  >
                    Generate in Koofr <ArrowUpRight size={14} />
                  </button>
                )}
              </div>
              <input
                id="sync-secret"
                required
                autoComplete="off"
                type="password"
                className="field"
                value={password}
                onChange={(event) => setPassword(event.target.value)}
              />
            </div>
          </fieldset>
        )}
        <div className="sync-caption">
          <LockKeyhole size={15} />
          <span>
            {library.books.length
              ? 'Rillo will encrypt ' +
                (state.size && state.size >= 1e6 ? 'about ' : '') +
                sizeLabel(state.size) +
                '.'
              : 'Rillo encrypts your library before syncing.'}{' '}
            Codex sign‑in and permissions stay on this computer.
          </span>
        </div>
        {state.problem && (
          <p className="error-text" role="alert">
            {state.problem}
          </p>
        )}
        <div className="actions">
          <Menu
            modal
            align="start"
            side="top"
            trigger={
              <button type="button" className="sync-secondary" disabled={working}>
                Other options <ChevronDown size={14} />
              </button>
            }
          >
            {choice !== 'koofr' && (
              <MenuItem icon={<Cloud size={16} />} onClick={() => choose('koofr')}>
                Connect to Koofr
              </MenuItem>
            )}
            {state.suggested && !suggested && (
              <MenuItem icon={<FolderSync size={16} />} onClick={() => choose('folder')}>
                Use Koofr Folder
              </MenuItem>
            )}
            {!custom && (
              <MenuItem icon={<Server size={16} />} onClick={() => choose('webdav')}>
                Custom WebDAV
              </MenuItem>
            )}
            <MenuItem icon={<FolderSync size={16} />} onClick={() => void run({ type: 'folder' })}>
              Choose a synced folder…
            </MenuItem>
          </Menu>
          <span className="grow" />
          {working ? (
            <button
              className="btn toned"
              type="button"
              onClick={() => void run({ type: 'cancelSetup' })}
            >
              <Busy /> Cancel
            </button>
          ) : (
            <button className="btn primary" type="submit">
              {suggested ? 'Use Koofr Folder' : custom ? 'Connect WebDAV' : 'Connect Koofr'}
            </button>
          )}
        </div>
      </form>
    </>
  )
}

function CopyValue({ value, label }: { value: string; label: string }) {
  const [copied, setCopied] = useState(false)
  const { error } = useApp()
  return (
    <div className="sync-value">
      <code aria-label={label}>{value}</code>
      <IconButton
        label={copied ? 'Copied' : 'Copy ' + label}
        onClick={() =>
          void navigator.clipboard
            .writeText(value)
            .then(() => setCopied(true))
            .catch(error)
        }
      >
        {copied ? <Check size={16} /> : <Copy size={16} />}
      </IconButton>
    </div>
  )
}

function Unlock({ state, run }: { state: SyncStatus; run: Run }) {
  const [recovery, setRecovery] = useState(false)
  const [key, setKey] = useState('')
  const waiting = state.phase === 'waiting'
  const working = !!state.message
  return (
    <>
      <p>
        Rillo found an encrypted library. Unlock it to merge all books, notes and chats with this
        computer.
      </p>
      {recovery ? (
        <form
          className="sync-prompt"
          onSubmit={(event) => {
            event.preventDefault()
            void run({ type: 'unlock', key })
          }}
        >
          <label>
            <span className="field-label">Recovery key</span>
            <input
              autoFocus
              className="field"
              type="password"
              required
              autoComplete="off"
              value={key}
              onChange={(e) => setKey(e.target.value)}
            />
          </label>
          <div className="actions">
            <button
              type="button"
              className="btn"
              onClick={() => {
                setKey('')
                setRecovery(false)
              }}
            >
              Back
            </button>
            <button disabled={working} type="submit" className="btn primary">
              Unlock Library
            </button>
          </div>
        </form>
      ) : (
        <>
          <div className="sync-account">
            <div className="sync-icon">
              <Laptop size={22} />
            </div>
            <div className="grow">
              <strong>{waiting ? 'Waiting for approval' : 'Approve on another computer'}</strong>
              <p>
                {waiting
                  ? 'On your trusted computer, open Settings → Library Sync → Approve Computer and enter this code.'
                  : 'The computers can be online at different times.'}
              </p>
            </div>
          </div>
          {state.code && (
            <>
              <CopyValue value={state.code.match(/.{4}/g)!.join(' ')} label="approval code" />
              <p className="sync-sub">Valid for 24 hours. Rillo checks automatically.</p>
            </>
          )}
          <div className="actions">
            <button disabled={working} className="sync-secondary" onClick={() => setRecovery(true)}>
              Use recovery key
            </button>
            <span className="grow" />
            <button
              disabled={working}
              className="btn primary"
              onClick={() => void run({ type: waiting ? 'now' : 'request' })}
            >
              {waiting ? 'Check Approval' : 'Request Approval'}
            </button>
          </div>
        </>
      )}
      {state.message && (
        <p role="status" className="sync-sub">
          {state.message}
        </p>
      )}
      {state.problem && (
        <div role="alert" className="error-text">
          {state.problem}
        </div>
      )}
      <button className="text-btn sync-folder" onClick={() => void run({ type: 'cancelSetup' })}>
        Use a different location
      </button>
    </>
  )
}

function Manage({ state, run }: { state: SyncStatus; run: Run }) {
  const [panel, setPanel] = useState<'key' | 'approve' | 'leave' | ''>('')
  const [recovery, setRecovery] = useState('')
  const [code, setCode] = useState('')
  const [password, setPassword] = useState('')
  const { error } = useApp()
  const working = state.phase === 'syncing'
  const paused = state.phase === 'paused'
  const authorizing = state.needsKeychain && !!state.message
  const showKey = async () => {
    try {
      setRecovery(await window.rillo.syncRecoveryKey())
      setPanel('key')
    } catch (e) {
      error(e)
    }
  }
  return (
    <>
      {state.needsKeychain && (
        <div className="sync-account">
          <div className="sync-icon">
            {authorizing ? <Busy size={19} /> : <LockKeyhole size={20} />}
          </div>
          <div className="grow">
            <strong>Sync paused</strong>
            <p role="status">
              {state.message ?? 'Allow Rillo to use the key saved in your Mac’s Keychain.'}
            </p>
          </div>
          <button
            className="btn toned"
            disabled={authorizing || panel === 'leave'}
            onClick={() => void run({ type: 'authorizeKeychain' })}
          >
            Unlock Sync
          </button>
        </div>
      )}
      {state.provider && (
        <div className="sync-account">
          <div className="sync-icon">
            {working ? (
              <Busy size={19} />
            ) : state.provider === 'folder' ? (
              <FolderSync size={20} />
            ) : (
              <Cloud size={21} />
            )}
          </div>
          <div className="grow">
            <strong>{provider(state)}</strong>
            <p className="ellipsis" title={state.destination}>
              {state.destination}
            </p>
            <p role="status">{description(state)}</p>
          </div>
          {!state.awaitingBackup && !state.needsPassword && (
            <button
              className="btn toned"
              onClick={() => void run({ type: working ? 'stop' : 'now' })}
            >
              {working ? 'Pause' : paused ? 'Resume' : 'Sync Now'}
            </button>
          )}
        </div>
      )}
      {state.problem && (
        <div className="error-text" role="alert">
          {state.problem}
        </div>
      )}
      {state.needsPassword && (
        <form
          className="sync-prompt"
          onSubmit={(event) => {
            event.preventDefault()
            void run({ type: 'reauthenticate', password })
            setPassword('')
          }}
        >
          <label>
            <span className="field-label">New app password</span>
            <input
              required
              className="field"
              disabled={working}
              type="password"
              autoComplete="off"
              value={password}
              onChange={(event) => setPassword(event.target.value)}
            />
          </label>
          <div className="actions">
            {state.provider === 'koofr' && (
              <button
                type="button"
                className="text-btn"
                onClick={() => void window.rillo.syncLink('password').catch(error)}
              >
                Generate in Koofr <ArrowUpRight size={14} />
              </button>
            )}
            <button className="btn primary" disabled={working} type="submit">
              Reconnect
            </button>
          </div>
        </form>
      )}
      {state.pending && !working && (
        <p className="sync-sub">Finish editing and return to the library, then sync again.</p>
      )}
      {!!state.conflicts && (
        <p className="sync-sub">
          Two computers changed the same item. Check for an extra copy or a bookmark at the other
          reading position. Edits take priority over deletions.
        </p>
      )}
      {state.provider && (
        <>
          {!state.awaitingBackup && (
            <Row label="Sync schedule">
              <select
                aria-label="Sync schedule"
                disabled={working}
                value={state.interval}
                onChange={(event) => {
                  const value = syncIntervals.find((n) => String(n) === event.target.value)!
                  void run({ type: 'interval', value })
                }}
              >
                {syncIntervals.map((value) => (
                  <option key={value} value={value}>
                    {value === 'auto'
                      ? 'Automatic'
                      : value === 'manual'
                        ? 'Manual'
                        : value === 60
                          ? 'Hourly'
                          : 'Every ' + value + ' minutes'}
                  </option>
                ))}
              </select>
            </Row>
          )}
          {state.sessionOnly && (
            <p className="sync-sub">
              No secure keychain is available. You’ll need to reconnect next time you open Rillo.
            </p>
          )}
          {state.needsBackup && panel !== 'key' && (
            <div className="sync-caption">
              <LockKeyhole size={15} />
              <span>
                Save your recovery key. If you lose all trusted computers, it’s the only way to
                unlock your library.
              </span>
            </div>
          )}
          {panel === 'key' && (
            <div className="sync-prompt">
              <strong>Recovery key</strong>
              <p>
                Save this key in a password manager, outside your sync folder. Anyone with this key
                and your synced files can read them.
              </p>
              <CopyValue label="recovery key" value={recovery} />
              <div className="actions">
                <button
                  className="btn"
                  onClick={() => {
                    setPanel('')
                    setRecovery('')
                  }}
                >
                  Hide
                </button>
                {state.needsBackup && (
                  <button
                    className="btn primary"
                    disabled={working}
                    onClick={() => {
                      setRecovery('')
                      setPanel('')
                      void run({ type: 'backedUp' })
                    }}
                  >
                    I’ve Saved It
                  </button>
                )}
              </div>
            </div>
          )}
          {panel === 'approve' && (
            <form
              className="sync-prompt"
              onSubmit={(event) => {
                event.preventDefault()
                void run({ type: 'approve', code }).then((result) => {
                  if (result && !result.problem) {
                    setPanel('')
                    setCode('')
                  }
                })
              }}
            >
              <label>
                <span className="field-label">Code from your other computer</span>
                <input
                  required
                  className="field"
                  autoComplete="off"
                  autoFocus
                  value={code}
                  onChange={(event) => setCode(event.target.value)}
                />
              </label>
              <p>
                Only enter a code shown by Rillo on a computer you trust. Approval gives it your
                entire library.
              </p>
              <div className="actions">
                <button type="button" className="btn" onClick={() => setPanel('')}>
                  Cancel
                </button>
                <button disabled={working} className="btn primary" type="submit">
                  Approve
                </button>
              </div>
            </form>
          )}
          {!panel && (
            <div className="sync-tools">
              <button className="text-btn" onClick={() => void showKey()}>
                Show Recovery Key
              </button>
              {!state.awaitingBackup && (
                <button className="text-btn" disabled={working} onClick={() => setPanel('approve')}>
                  Approve Computer
                </button>
              )}
            </div>
          )}
          {!working && state.message && (
            <p className="sync-sub" role="status">
              {state.message}
            </p>
          )}
        </>
      )}
      {panel === 'leave' ? (
        <div className="sync-prompt">
          <p>
            Disconnect this computer? Your local books and the encrypted cloud copy will stay. Keep
            your recovery key to reconnect.
          </p>
          <div className="actions">
            <button className="btn" onClick={() => setPanel('')}>
              Cancel
            </button>
            <button className="btn destructive" onClick={() => void run({ type: 'disconnect' })}>
              Disconnect
            </button>
          </div>
        </div>
      ) : (
        !panel && (
          <div className="sync-footer">
            <button
              className="sync-secondary"
              disabled={authorizing}
              onClick={() => setPanel('leave')}
            >
              Disconnect…
            </button>
            {state.provider && !working && !paused && !state.awaitingBackup && (
              <button className="sync-secondary" onClick={() => void run({ type: 'stop' })}>
                Pause Sync
              </button>
            )}
          </div>
        )
      )}
    </>
  )
}

export function LibrarySync({ onClose }: { onClose: () => void }) {
  const state = useStatus(true)
  const { error } = useApp()
  const run: Run = async (action) => {
    try {
      return await window.rillo.syncAction(action)
    } catch (e) {
      error(e)
    }
  }
  const locked = state?.phase === 'locked' || state?.phase === 'waiting'
  return (
    <Modal
      title={locked ? 'Open your library' : 'Library Sync'}
      className="sync-dialog"
      onClose={onClose}
    >
      {!state ? (
        <Busy />
      ) : state.phase === 'off' || state.phase === 'connecting' ? (
        <Connect state={state} run={run} />
      ) : locked ? (
        <Unlock state={state} run={run} />
      ) : (
        <Manage state={state} run={run} />
      )}
    </Modal>
  )
}
