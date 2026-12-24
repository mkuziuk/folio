import { useState } from 'react'
import { DropdownMenu } from 'radix-ui'
import {
  AlignJustify,
  ArrowLeftRight,
  BookOpen,
  Check,
  ChevronDown,
  ChevronRight,
  Crop,
  File,
  Lock,
  LockOpen,
  Minus,
  Plus,
  RectangleVertical,
  RotateCcw,
  RotateCw,
  ScrollText,
  Settings2,
  Sun,
  SunDim,
} from 'lucide-react'
import type { CSSProperties, ReactElement } from 'react'
import { defaultReader, clamp } from '../../shared/model'
import type { FontName, PageMode, Paper, ReaderSettings } from '../../shared/model'
import {
  cx,
  Divider,
  SizeControl,
  IconButton,
  Menu,
  MenuItem,
  Pop,
  Row,
  Toggle,
} from '../components/UI'
import { fontStack } from './FlowView'
import { papers } from './Paper'
import './appearance.css'

const fonts: FontName[] = [
  'Iowan Old Style',
  'Georgia',
  'Charter',
  'Athelas',
  'Baskerville',
  'Palatino',
  'System',
  'Helvetica Neue',
  'Menlo',
]
const modes = [
  { value: 'single', label: 'Single page', icon: File },
  { value: 'spread', label: 'Two pages', icon: BookOpen },
  { value: 'scroll', label: 'Scroll', icon: ScrollText },
] as const

export function RangeControl({
  label,
  min,
  max,
  step,
  value,
  change,
}: {
  label: string
  min: number
  max: number
  step: number
  value: number
  change: (n: number) => void
}) {
  return (
    <input
      className="range"
      aria-label={label}
      type="range"
      min={min}
      max={max}
      step={step}
      value={value}
      style={
        {
          '--progress': clamp((value - min) / Math.max(0.00001, max - min), 0, 1) * 100 + '%',
        } as CSSProperties
      }
      onChange={(event) => change(event.currentTarget.valueAsNumber)}
    />
  )
}

interface AppearanceProps {
  trigger: ReactElement
  fixed: boolean
  open: boolean
  onOpenChange: (open: boolean) => void
  settings: ReaderSettings
  set: (changes: Partial<ReaderSettings>) => void
  personal: boolean
  customize: (enabled: boolean) => void
}
export function Appearance({
  trigger,
  fixed,
  open,
  onOpenChange,
  settings: r,
  set,
  personal,
  customize,
}: AppearanceProps) {
  const [detail, setDetail] = useState(false)
  const layout = (mode: PageMode) => set({ mode })
  return (
    <Pop
      open={open}
      onOpenChange={onOpenChange}
      trigger={trigger}
      className="reading-settings"
      label="Reading settings"
    >
      <div className="setting-top">
        <strong>Reading settings</strong>
        <IconButton
          label="Reset reading settings"
          className="small"
          onClick={() => set(defaultReader)}
        >
          <RotateCcw size={15} />
        </IconButton>
      </div>
      {!fixed && (
        <>
          <div className="type-controls">
            <Menu
              trigger={
                <button
                  className="font-choice"
                  aria-label="Font family"
                  style={{ fontFamily: fontStack(r.font) }}
                >
                  <span className="ellipsis">{r.font}</span>
                  <ChevronDown size={14} />
                </button>
              }
              align="start"
            >
              {fonts.map((font) => (
                <MenuItem key={font} checked={r.font === font} onClick={() => set({ font })}>
                  <span style={{ fontFamily: fontStack(font), fontSize: 16 }}>{font}</span>
                </MenuItem>
              ))}
            </Menu>
            <SizeControl
              label="Text size"
              value={r.fontSize}
              min={13}
              max={44}
              onChange={(fontSize) => set({ fontSize })}
            />
          </div>
        </>
      )}
      <div className="brightness">
        <SunDim size={16} />
        <RangeControl
          label="Page brightness"
          value={r.brightness}
          min={45}
          max={100}
          step={1}
          change={(brightness) => set({ brightness })}
        />
        <Sun size={18} />
      </div>
      <div className="paper-choices" role="group" aria-label="Page color">
        {(Object.entries(papers) as [Paper, (typeof papers)[Paper]][]).map(([id, p]) => (
          <button
            type="button"
            className={cx('paper-swatch', r.theme === id && 'chosen')}
            key={id}
            style={{ color: p.ink, backgroundColor: p.bg }}
            onClick={() => set({ theme: id })}
            aria-label={p.name}
            aria-pressed={r.theme === id}
          >
            <span style={{ fontFamily: fontStack(r.font) }}>Aa</span>
            {p.name}
            {r.theme === id && <Check size={12} />}
          </button>
        ))}
      </div>
      {fixed && (
        <Row label="Tint document pages">
          <Toggle
            label="Tint document pages"
            checked={r.pdfTint}
            onChange={(pdfTint) => set({ pdfTint })}
          />
        </Row>
      )}
      <div className="mode-options" role="group" aria-label="Page layout">
        {modes.map(({ label, value, icon: Icon }) => (
          <button
            type="button"
            key={value}
            aria-label={label}
            aria-pressed={r.mode === value}
            className={cx(r.mode === value && 'chosen')}
            onClick={() => layout(value)}
          >
            <Icon size={20} />
            {label}
          </button>
        ))}
      </div>
      {!fixed && (
        <>
          <button
            className="detail-toggle"
            aria-expanded={detail}
            onClick={() => setDetail(!detail)}
          >
            <Settings2 size={17} />
            <span>Spacing & alignment</span>
            {detail ? <ChevronDown size={15} /> : <ChevronRight size={15} />}
          </button>
          {detail && (
            <div className="type-detail">
              <Row label="Line spacing">
                <RangeControl
                  label="Line spacing"
                  min={1.15}
                  max={2.25}
                  step={0.05}
                  value={r.lineHeight}
                  change={(lineHeight) => set({ lineHeight })}
                />
              </Row>
              <Row label="Paragraphs">
                <RangeControl
                  label="Paragraph spacing"
                  min={0}
                  max={1.5}
                  step={0.05}
                  value={r.paragraph}
                  change={(paragraph) => set({ paragraph })}
                />
              </Row>
              <Row label="Letter spacing">
                <RangeControl
                  label="Letter spacing"
                  min={-0.03}
                  max={0.14}
                  step={0.005}
                  value={r.spacing}
                  change={(spacing) => set({ spacing })}
                />
              </Row>
              <Row label="Page width" icon={<ArrowLeftRight size={15} />}>
                <RangeControl
                  label="Page width"
                  min={420}
                  max={1040}
                  step={20}
                  value={r.width}
                  change={(width) => set({ width })}
                />
              </Row>
              <Row label="Justify text" icon={<AlignJustify size={15} />}>
                <Toggle
                  label="Justify text"
                  checked={r.justify}
                  onChange={(justify) => set({ justify })}
                />
              </Row>
              <Row label="Hyphenation">
                <Toggle
                  label="Hyphenation"
                  checked={r.hyphenate}
                  onChange={(hyphenate) => set({ hyphenate })}
                />
              </Row>
            </div>
          )}
        </>
      )}
      <Row label="Show chapter title">
        <Toggle
          label="Show chapter title"
          checked={r.showChapterTitle}
          onChange={(showChapterTitle) => set({ showChapterTitle })}
        />
      </Row>
      <Row label="Hide controls while reading">
        <Toggle
          label="Hide controls while reading"
          checked={r.autoHide}
          onChange={(autoHide) => set({ autoHide })}
        />
      </Row>
      {(!fixed || r.mode === 'scroll') && (
        <Row label="Page animation">
          <Toggle
            label="Page animation"
            checked={r.pageMotion}
            onChange={(pageMotion) => set({ pageMotion })}
          />
        </Row>
      )}
      <Row label="Customize for this book">
        <Toggle label="Customize for this book" checked={personal} onChange={customize} />
      </Row>
    </Pop>
  )
}

export function ZoomControls({
  zoom,
  onZoom,
  trimMargins,
  onTrimMargins,
  rotate,
  locked,
  toggleLock,
}: {
  zoom: number | 'width'
  onZoom: (zoom: number | 'width') => void
  trimMargins?: boolean
  onTrimMargins: (enabled: boolean) => void
  rotate: (degrees: number) => void
  locked: boolean
  toggleLock: () => void
}) {
  const value = typeof zoom === 'number' ? zoom : 1
  return (
    <div className="zoom-controls">
      {(locked || value > 1) && (
        <IconButton
          className="small horizontal-lock"
          label={locked ? 'Unlock horizontal position' : 'Lock horizontal position'}
          active={locked}
          aria-pressed={locked}
          onClick={toggleLock}
        >
          {locked ? <Lock size={14} /> : <LockOpen size={14} />}
        </IconButton>
      )}
      <IconButton
        className="small"
        label="Zoom out"
        disabled={value <= 0.5}
        onClick={() => onZoom(Math.max(0.5, value - 0.25))}
      >
        <Minus size={14} />
      </IconButton>
      <Menu
        side="top"
        trigger={
          <button className="zoom-label" aria-label="Page zoom">
            {zoom === 'width' ? 'Width' : zoom === 1 ? 'Fit' : Math.round(zoom * 100) + '%'}
          </button>
        }
      >
        <MenuItem
          icon={<RectangleVertical size={16} />}
          checked={zoom === 1}
          onClick={() => onZoom(1)}
        >
          Fit page
        </MenuItem>
        <MenuItem
          icon={<ArrowLeftRight size={16} />}
          checked={zoom === 'width'}
          onClick={() => onZoom('width')}
        >
          Fit width
        </MenuItem>
        {trimMargins !== undefined && (
          <DropdownMenu.CheckboxItem
            className="menu-item"
            checked={trimMargins}
            onCheckedChange={onTrimMargins}
          >
            <Crop size={16} />
            <span className="grow">Trim margins</span>
            <DropdownMenu.ItemIndicator asChild>
              <Check size={15} strokeWidth={2.2} className="accent" />
            </DropdownMenu.ItemIndicator>
          </DropdownMenu.CheckboxItem>
        )}
        {[0.75, 1.25, 1.5, 2, 3, 4].map((z) => (
          <MenuItem key={z} checked={z === zoom} onClick={() => onZoom(z)}>
            {Math.round(z * 100)}%
          </MenuItem>
        ))}
        <Divider />
        <MenuItem icon={<RotateCcw size={16} />} onClick={() => rotate(-90)}>
          Rotate page left
        </MenuItem>
        <MenuItem icon={<RotateCw size={16} />} onClick={() => rotate(90)}>
          Rotate page right
        </MenuItem>
      </Menu>
      <IconButton
        className="small"
        label="Zoom in"
        disabled={value >= 4}
        onClick={() => onZoom(Math.min(4, value + 0.25))}
      >
        <Plus size={14} />
      </IconButton>
    </div>
  )
}
