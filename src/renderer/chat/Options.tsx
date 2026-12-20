import { ChevronDown, Image, RefreshCw, Zap } from 'lucide-react'
import { useApp } from '../state'
import { Busy, Divider, Menu, MenuItem, MenuLabel, cx } from '../components/UI'
import type { ChatOptions } from '../../shared/model'
import type { ChatSession } from './useChat'
import { resolveOptions } from './context'

function effortName(name: string) {
  return name === 'xhigh'
    ? 'Extra high'
    : name.charAt(0).toUpperCase() + name.slice(1).replaceAll('_', ' ')
}

export function Options({ session }: { session: ChatSession }) {
  const { configure } = useApp()
  const { service, selection, connect } = session
  if (!service || session.updating)
    return (
      <div className="codex-progress">
        <Busy size={13} />
        {session.updating ? 'Updating Codex CLI…' : 'Connecting to Codex…'}
      </div>
    )
  if (!selection || !service.connected)
    return (
      <button type="button" className="text-btn reconnect" onClick={() => void connect()}>
        <RefreshCw size={13} />
        Reconnect
      </button>
    )
  const { options, model, tier } = selection
  const choose = (patch: Partial<ChatOptions>) => {
    if (session.switching) return
    const next = { ...options, ...patch }
    session.draft.setOptions(next)
    configure({ chat: next })
  }
  const modelName = model.name.replace(/^GPT-/, 'GPT‑')
  return (
    <div className="chat-options">
      <Menu
        label="Model"
        side="top"
        align="start"
        className="model-list"
        trigger={
          <button
            type="button"
            title={'Model · ' + model.name}
            aria-label={'Model, ' + model.name}
            className="chat-option model-option"
          >
            <span className="ellipsis">{modelName}</span>
            <ChevronDown size={11} />
          </button>
        }
      >
        <MenuLabel>Model</MenuLabel>
        {service.models.map((m) => (
          <MenuItem
            key={m.id}
            checked={m.id === model.id}
            onClick={() => {
              if (m.id !== model.id)
                choose(
                  resolveOptions([m], { model: m.id, effort: options.effort, speed: 'default' })!
                    .options,
                )
            }}
          >
            <span className="model-entry">
              {m.name}
              {m.images && <Image size={13} aria-label="Accepts images" />}
            </span>
          </MenuItem>
        ))}
        <Divider />
        <MenuItem icon={<RefreshCw size={14} />} onClick={() => void connect()}>
          Refresh models
        </MenuItem>
      </Menu>
      <Menu
        label="Reasoning"
        side="top"
        align="center"
        trigger={
          <button
            type="button"
            title="Reasoning effort"
            aria-label={'Reasoning, ' + effortName(options.effort)}
            className="chat-option"
          >
            <span>{effortName(options.effort)}</span>
            <ChevronDown size={11} />
          </button>
        }
      >
        <MenuLabel>Reasoning</MenuLabel>
        {model.efforts.map((e) => (
          <MenuItem key={e} checked={options.effort === e} onClick={() => choose({ effort: e })}>
            {effortName(e)}
          </MenuItem>
        ))}
      </Menu>
      <Menu
        label="Speed"
        side="top"
        align="end"
        className="speed-list"
        trigger={
          <button
            type="button"
            title={'Speed · ' + tier.name}
            aria-label={'Speed, ' + tier.name}
            className={cx('chat-option', tier.id !== 'default' && 'fast')}
          >
            <Zap size={12} fill={tier.id !== 'default' ? 'currentColor' : 'none'} />
            <span>{tier.name}</span>
            <ChevronDown size={11} />
          </button>
        }
      >
        <MenuLabel>Speed</MenuLabel>
        {model.speeds.map((speed) => (
          <MenuItem
            key={speed.id}
            checked={speed.id === tier.id}
            onClick={() => choose({ speed: speed.id })}
          >
            <div>{speed.name}</div>
            <div className="option-hint">{speed.description}</div>
          </MenuItem>
        ))}
        <Divider />
        <p className="option-note">
          {model.speeds.length > 1
            ? 'Faster speeds can use more of your Codex allowance.'
            : 'This model offers standard speed only.'}
        </p>
      </Menu>
    </div>
  )
}
