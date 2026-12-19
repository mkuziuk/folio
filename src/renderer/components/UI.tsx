import { shortcutLabel } from '../platform'
import { forwardRef, useEffect, useRef } from 'react'
import type { ButtonHTMLAttributes, ReactElement, ReactNode, Ref } from 'react'
import { Dialog, DropdownMenu, Popover, Tooltip, Switch } from 'radix-ui'
import { Check, ChevronRight, Minus, Plus, X } from 'lucide-react'
import type { MenuCommand } from '../../shared/api'

export const cx = (...values: (string | false | null | undefined)[]) =>
  values.filter(Boolean).join(' ')
export function useCurrent<T>(value: T) {
  const current = useRef(value)
  current.current = value
  return current
}
export function useMenu(handler: (cmd: MenuCommand) => void) {
  const ref = useCurrent(handler)
  useEffect(() => window.folio.onMenu((cmd) => ref.current(cmd)), [ref])
}
export function isTyping(target: EventTarget | null) {
  return (
    target instanceof Element &&
    !!target.closest('input,textarea,[contenteditable=true],[role=textbox]')
  )
}
export function overlayOpen() {
  return !!document.querySelector('[data-folio-overlay][data-state=open]')
}
export function Tip({
  label,
  children,
  side = 'top',
  shortcut,
}: {
  label: ReactNode
  children: ReactElement
  side?: 'top' | 'bottom' | 'left' | 'right'
  shortcut?: string
}) {
  if (!label) return children
  return (
    <Tooltip.Root>
      <Tooltip.Trigger asChild>{children}</Tooltip.Trigger>
      <Tooltip.Portal>
        <Tooltip.Content className="tooltip" sideOffset={7} side={side} collisionPadding={8}>
          {label}
          {shortcut && <kbd>{shortcutLabel(shortcut)}</kbd>}
        </Tooltip.Content>
      </Tooltip.Portal>
    </Tooltip.Root>
  )
}
type IconButtonProps = ButtonHTMLAttributes<HTMLButtonElement> & {
  label: string
  shortcut?: string
  active?: boolean
  tip?: boolean
  side?: 'top' | 'bottom' | 'left' | 'right'
}
export const IconButton = forwardRef<HTMLButtonElement, IconButtonProps>(function IconButton(
  { label, shortcut, active, className, tip = true, side, children, ...rest },
  ref,
) {
  const button = (
    <button
      ref={ref}
      type="button"
      className={cx('icon-btn', active && 'active', className)}
      aria-label={label}
      {...rest}
    >
      {children}
    </button>
  )
  return tip ? (
    <Tip label={label} side={side} shortcut={shortcut}>
      {button}
    </Tip>
  ) : (
    button
  )
})
type PopProps = {
  trigger: ReactElement
  children: ReactNode
  align?: 'start' | 'center' | 'end'
  side?: 'top' | 'bottom' | 'left' | 'right'
  open?: boolean
  onOpenChange?: (value: boolean) => void
  className?: string
  label?: string
  autofocus?: boolean
  modal?: boolean
}
export function Pop({
  trigger,
  children,
  align = 'end',
  side = 'bottom',
  open,
  onOpenChange,
  className,
  label,
  autofocus = false,
  modal = false,
}: PopProps) {
  return (
    <Popover.Root open={open} onOpenChange={onOpenChange} modal={modal}>
      <Popover.Trigger asChild>{trigger}</Popover.Trigger>
      <Popover.Portal>
        <Popover.Content
          data-folio-overlay=""
          className={cx('panel pop', className)}
          sideOffset={9}
          side={side}
          align={align}
          aria-label={label}
          collisionPadding={12}
          onOpenAutoFocus={(e) => {
            if (!autofocus) e.preventDefault()
          }}
          onCloseAutoFocus={(e) => e.preventDefault()}
        >
          {children}
        </Popover.Content>
      </Popover.Portal>
    </Popover.Root>
  )
}
export function Menu({
  trigger,
  children,
  align = 'end',
  side = 'bottom',
  open,
  onOpenChange,
  className,
  label,
  modal = false,
}: PopProps) {
  return (
    <DropdownMenu.Root modal={modal} open={open} onOpenChange={onOpenChange}>
      <DropdownMenu.Trigger asChild>{trigger}</DropdownMenu.Trigger>
      <DropdownMenu.Portal>
        <DropdownMenu.Content
          data-folio-overlay=""
          className={cx('panel menu', className)}
          align={align}
          side={side}
          aria-label={label}
          collisionPadding={10}
          sideOffset={7}
          onCloseAutoFocus={(e) => e.preventDefault()}
        >
          {children}
        </DropdownMenu.Content>
      </DropdownMenu.Portal>
    </DropdownMenu.Root>
  )
}
export function SubMenu({
  label,
  icon,
  children,
}: {
  label: string
  icon?: ReactNode
  children: ReactNode
}) {
  return (
    <DropdownMenu.Sub>
      <DropdownMenu.SubTrigger className="menu-item">
        {icon}
        <span className="grow">{label}</span>
        <ChevronRight size={14} />
      </DropdownMenu.SubTrigger>
      <DropdownMenu.Portal>
        <DropdownMenu.SubContent className="panel menu" sideOffset={4} collisionPadding={8}>
          {children}
        </DropdownMenu.SubContent>
      </DropdownMenu.Portal>
    </DropdownMenu.Sub>
  )
}
export type ItemProps = {
  children: ReactNode
  onClick: () => void
  icon?: ReactNode
  checked?: boolean
  danger?: boolean
  disabled?: boolean
  shortcut?: string
  keep?: boolean
}
export function MenuItem({
  children,
  onClick,
  icon,
  checked,
  danger,
  disabled,
  shortcut,
  keep,
}: ItemProps) {
  return (
    <DropdownMenu.Item
      disabled={disabled}
      onSelect={(e) => {
        if (keep) e.preventDefault()
        onClick()
      }}
      className={cx('menu-item', danger && 'danger')}
    >
      {icon}
      <span className="grow">{children}</span>
      {shortcut && <kbd>{shortcutLabel(shortcut)}</kbd>}
      {checked !== undefined &&
        (checked ? (
          <Check size={15} strokeWidth={2.2} className="accent" />
        ) : (
          <span className="check-space" />
        ))}
    </DropdownMenu.Item>
  )
}
export const Divider = () => <DropdownMenu.Separator className="divider" />
export const MenuLabel = ({ children }: { children: ReactNode }) => (
  <DropdownMenu.Label className="menu-label">{children}</DropdownMenu.Label>
)
export function Modal({
  title,
  children,
  onClose,
  className,
  subtitle,
  initial,
  hideClose,
  headingActions,
  onKeyDown,
  onEscapeKeyDown,
}: {
  title: string
  children: ReactNode
  onClose: () => void
  className?: string
  subtitle?: ReactNode
  initial?: React.RefObject<HTMLElement | null>
  hideClose?: boolean
  headingActions?: ReactNode
  onKeyDown?: React.KeyboardEventHandler<HTMLDivElement>
  onEscapeKeyDown?: (event: KeyboardEvent) => void
}) {
  return (
    <Dialog.Root
      open
      onOpenChange={(next) => {
        if (!next) onClose()
      }}
    >
      <Dialog.Portal>
        <Dialog.Overlay className="scrim" />
        <Dialog.Content
          data-folio-overlay=""
          className={cx('panel modal', className)}
          aria-describedby={undefined}
          onKeyDown={onKeyDown}
          onEscapeKeyDown={onEscapeKeyDown}
          onOpenAutoFocus={(e) => {
            if (initial?.current) {
              e.preventDefault()
              initial.current.focus()
            }
          }}
        >
          <div className="modal-heading">
            <Dialog.Title>{title}</Dialog.Title>
            {headingActions}
            {!hideClose && (
              <Dialog.Close asChild>
                <IconButton label="Close" tip={false}>
                  <X size={17} />
                </IconButton>
              </Dialog.Close>
            )}
          </div>
          {subtitle && <Dialog.Description>{subtitle}</Dialog.Description>}
          {children}
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  )
}
export function Confirm({
  title,
  description,
  ok,
  danger,
  onConfirm,
  onClose,
}: {
  title: string
  description: string
  ok: string
  danger?: boolean
  onConfirm: () => void
  onClose: () => void
}) {
  const cancel = useRef<HTMLButtonElement>(null)
  return (
    <Modal
      title={title}
      subtitle={description}
      onClose={onClose}
      className="confirm"
      initial={cancel}
      hideClose
    >
      <div className="actions">
        <button ref={cancel} className="btn toned" onClick={onClose}>
          Cancel
        </button>
        <button
          className={cx('btn', danger ? 'destructive' : 'primary')}
          onClick={() => {
            onClose()
            onConfirm()
          }}
        >
          {ok}
        </button>
      </div>
    </Modal>
  )
}
export function Toggle({
  label,
  checked,
  onChange,
}: {
  label: string
  checked: boolean
  onChange: (value: boolean) => void
}) {
  return (
    <Switch.Root className="toggle" aria-label={label} checked={checked} onCheckedChange={onChange}>
      <Switch.Thumb />
    </Switch.Root>
  )
}
export function FontSizeControl({
  value,
  min,
  max,
  label,
  onChange,
  shortcuts,
  reset,
}: {
  value: number
  min: number
  max: number
  label: string
  onChange: (size: number) => void
  shortcuts?: boolean
  reset?: number
}) {
  const name = label.toLowerCase()
  const number = <output aria-label={label}>{value}</output>
  return (
    <div className="font-step">
      <IconButton
        label={'Decrease ' + name}
        disabled={value <= min}
        shortcut={shortcuts ? '⌘−' : undefined}
        onClick={() => onChange(value - 1)}
      >
        <Minus size={16} />
      </IconButton>
      {reset === undefined ? (
        number
      ) : (
        <Tip label={'Reset to ' + reset}>
          <button type="button" aria-label={'Reset ' + name} onClick={() => onChange(reset)}>
            {number}
          </button>
        </Tip>
      )}
      <IconButton
        label={'Increase ' + name}
        disabled={value >= max}
        shortcut={shortcuts ? '⌘+' : undefined}
        onClick={() => onChange(value + 1)}
      >
        <Plus size={16} />
      </IconButton>
    </div>
  )
}
export function Row({
  label,
  description,
  children,
  icon,
}: {
  label: string
  description?: string
  children: ReactNode
  icon?: ReactNode
}) {
  return (
    <div className="setting-row">
      {icon}
      <div className="grow">
        <div>{label}</div>
        {description && <p>{description}</p>}
      </div>
      {children}
    </div>
  )
}
export function Logo({ size = 25 }: { size?: number }) {
  return (
    <svg
      className="brand-icon"
      width={size}
      height={size}
      viewBox="0 0 32 32"
      fill="none"
      aria-hidden="true"
    >
      <path d="M2.4 7.5c4.3.2 9.2 1.8 12.1 5.3v14C11 24.3 7 23 2.4 22.7Z" fill="currentColor" />
      <path
        d="M29.6 7.5c-4.3.2-9.2 1.8-12.1 5.3v14c3.5-2.5 7.5-3.8 12.1-4.1Z"
        fill="currentColor"
      />
      <path
        d="M15.9 10.1C13.7 7.7 11 6.6 8.6 6V3.3c3.3.6 5.8 2.3 7.4 4.1 1.6-1.8 4.1-3.5 7.4-4.1V6c-2.4.6-5.1 1.7-7.3 4.1Z"
        fill="currentColor"
        opacity=".8"
      />
    </svg>
  )
}
export function FolderIcon({ color = 'slate', size = 19 }: { color?: string; size?: number }) {
  return (
    <svg
      className="folder-icon"
      style={{ color: 'var(--folder-' + color + ')' }}
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      aria-hidden="true"
    >
      <path
        d="M2 6.5a2.8 2.8 0 0 1 2.8-2.8h4.4c1.9 0 2.2 2.5 4 2.5h6A2.8 2.8 0 0 1 22 9v8.4a2.8 2.8 0 0 1-2.8 2.8H4.8A2.8 2.8 0 0 1 2 17.4z"
        fill="currentColor"
      />
      <path
        d="M2 9.2h20v7.9c0 2.1-.9 3.1-3.1 3.1H5.1c-2.1 0-3.1-1-3.1-3.1z"
        fill="white"
        opacity=".17"
      />
      <path d="M2 9h20" stroke="white" strokeOpacity=".37" />
    </svg>
  )
}
export function Busy({ size = 16 }: { size?: number }) {
  return (
    <span
      role="progressbar"
      aria-label="Working"
      className="spinner"
      style={{ width: size, height: size }}
    />
  )
}

export function Segment<T extends string>({
  label,
  value,
  options,
  onChange,
  innerRef,
}: {
  label: string
  value: T
  options: { value: T; label: string; icon?: ReactNode }[]
  onChange: (v: T) => void
  innerRef?: Ref<HTMLDivElement>
}) {
  return (
    <div ref={innerRef} className="segments" role="group" aria-label={label}>
      {options.map((option) => (
        <button
          type="button"
          key={option.value}
          className={cx(value === option.value && 'selected')}
          aria-pressed={option.value === value}
          aria-label={option.label}
          onClick={() => onChange(option.value)}
        >
          {option.icon}
          {option.label}
        </button>
      ))}
    </div>
  )
}
