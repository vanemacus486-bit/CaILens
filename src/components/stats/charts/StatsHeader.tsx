import { type KeyboardEvent, type ReactNode } from 'react'
import { ChevronLeft, ChevronRight } from 'lucide-react'

export interface SegmentedOption {
  id: string
  label: string
}

interface StatsHeaderProps {
  title: string
  segments?: SegmentedOption[]
  value?: string
  onChange?: (id: string) => void
  rail?: ReactNode
  /** 标题下方的一行小字，用于显示当前所处的日期区间 */
  subtitle?: ReactNode
  /** 提供后渲染周期步进按钮：dir=-1 上一段，dir=1 下一段 */
  onStep?: (dir: -1 | 1) => void
  stepLabel?: { prev: string; next: string }
}

/** ←/→/Home/End 在 tab 之间移动，五个视角共用同一套键盘操作 */
function handleTabKeys(event: KeyboardEvent<HTMLDivElement>, options: SegmentedOption[], onChange?: (id: string) => void) {
  if (!['ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(event.key)) return
  const tabs = Array.from(event.currentTarget.querySelectorAll<HTMLButtonElement>('[role="tab"]'))
  const index = tabs.findIndex((tab) => tab === document.activeElement)
  if (index < 0) return
  const next = event.key === 'Home'
    ? 0
    : event.key === 'End'
      ? tabs.length - 1
      : (index + (event.key === 'ArrowRight' ? 1 : -1) + tabs.length) % tabs.length
  event.preventDefault()
  onChange?.(options[next].id)
  tabs[next]?.focus()
}

export function StatsHeader({
  title,
  segments,
  value,
  onChange,
  rail,
  subtitle,
  onStep,
  stepLabel,
}: StatsHeaderProps) {
  const tabs = !!segments && segments.length > 0 && (
    <div
      className="stats-header-row2 stats-lens-tabs scrubber"
      role="tablist"
      aria-label="复盘分析视角"
      onKeyDown={(event) => handleTabKeys(event, segments, onChange)}
    >
      {segments.map((segment) => (
        <button
          key={segment.id}
          type="button"
          role="tab"
          aria-label={segment.label}
          aria-selected={segment.id === value}
          aria-current={segment.id === value ? 'true' : undefined}
          tabIndex={segment.id === value ? 0 : -1}
          className={`scrubber-zone${segment.id === value ? ' is-active' : ''}`}
          onClick={() => onChange?.(segment.id)}
        >
          {segment.label}
        </button>
      ))}
    </div>
  )

  // 步进按钮与 tabs 同处一个胶囊容器，渲染成一体化控件而不是三个独立方块
  const stepButton = (dir: -1 | 1) => {
    if (!onStep) return null
    const label = (dir === -1 ? stepLabel?.prev : stepLabel?.next) ?? (dir === -1 ? '上一段' : '下一段')
    return (
      <button
        type="button"
        className="stats-step-btn"
        aria-label={label}
        title={label}
        onClick={() => onStep(dir)}
      >
        {dir === -1
          ? <ChevronLeft size={13} strokeWidth={1.6} />
          : <ChevronRight size={13} strokeWidth={1.6} />}
      </button>
    )
  }

  return (
    <header className="stats-header-b3 is-inline">
      <div className="stats-header-b3-copy">
        <h1 className="stats-header-title">{title}</h1>
        {subtitle && <p className="stats-header-subtitle">{subtitle}</p>}
      </div>

      <div className="stats-header-controls">
        <div className={`stats-lens-cluster${onStep ? ' has-stepper' : ''}`}>
          {stepButton(-1)}
          {tabs}
          {stepButton(1)}
        </div>
        {rail && <div className="stats-header-b3-rail stats-header-rail">{rail}</div>}
      </div>
    </header>
  )
}
