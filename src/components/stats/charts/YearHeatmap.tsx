import './YearHeatmap.css'
import { useMemo, useState, useCallback, useRef, useEffect } from 'react'
import type { CalendarEvent } from '@/domain/event'
import type { Category, CategoryId } from '@/domain/category'
import { computeDailyGrid, type DayCell } from '@/domain/stats'
import { formatISODate } from '@/domain/time'

export type { DayCell }
import { COLOR } from '@/styles/tokens'
import type { AppLanguage } from '@/i18n/types'
import { LANGUAGE_LOCALE } from '@/i18n/types'

const DAY_MS = 24 * 60 * 60_000

// ── Types ────────────────────────────────────────────────────

interface HeatmapCell {
  date: Date
  ratio: number
  hours: number
  isFuture: boolean
  isToday: boolean
}

interface MonthLabel {
  nameZh: string
  nameEn: string
  colIndex: number  // 1-based CSS grid column
}

interface StatsData {
  cumulative: number
  dailyAvg: number
  streak: number
  bestDay: { date: Date; hours: number } | null
}

interface TooltipData {
  x: number
  y: number
  cell: HeatmapCell
  dayNameZh: string
  dayNameEn: string
}

// ── Pure functions ───────────────────────────────────────────

export function computeYearDailyGrid(
  events: readonly CalendarEvent[],
  categories: readonly Category[],
  year: number,
): DayCell[] {
  const yearStart = new Date(year, 0, 1).getTime()
  const yearEnd = new Date(year + 1, 0, 1).getTime()
  return computeDailyGrid(events, categories, yearStart, yearEnd)
}

export function buildHeatmapGrid(
  days: DayCell[],
  selectedId: CategoryId,
  year: number,
  now: number,
): { grid: (HeatmapCell | null)[][]; monthLabels: MonthLabel[]; numWeeks: number } {
  const jan1 = new Date(year, 0, 1)
  const jan1Dow = jan1.getDay() // 0=Sun
  // Monday = row 0: offset makes firstMonday the Monday of the week containing Jan 1
  const offset = jan1Dow === 0 ? -6 : 1 - jan1Dow
  const firstMonday = new Date(jan1)
  firstMonday.setDate(jan1.getDate() + offset)

  const numDays = days.length // 365 or 366
  const numWeeks = Math.ceil((Math.abs(offset) + numDays) / 7)

  // Month labels: put label at column where a new month starts
  const monthLabels: MonthLabel[] = []
  const MONTH_NAMES_ZH = ['1月','2月','3月','4月','5月','6月','7月','8月','9月','10月','11月','12月']
  const MONTH_NAMES_EN = ['Jan','Feb','Mar','Apr','May','Jun','Jul','Aug','Sep','Oct','Nov','Dec']

  for (let w = 0; w < numWeeks; w++) {
    // Check the Thursday of this week to determine the month
    const thursday = new Date(firstMonday)
    thursday.setDate(firstMonday.getDate() + w * 7 + 3)
    const m = thursday.getMonth()
    const y = thursday.getFullYear()

    if (w === 0) {
      monthLabels.push({ nameZh: `${y}·${MONTH_NAMES_ZH[m]}`, nameEn: `${MONTH_NAMES_EN[m]} ${y}`, colIndex: w + 2 })
    } else {
      const prevThursday = new Date(firstMonday)
      prevThursday.setDate(firstMonday.getDate() + (w - 1) * 7 + 3)
      if (prevThursday.getMonth() !== m || prevThursday.getFullYear() !== y) {
        const showYear = y !== prevThursday.getFullYear()
        monthLabels.push({
          nameZh: showYear ? `${y}·${MONTH_NAMES_ZH[m]}` : MONTH_NAMES_ZH[m],
          nameEn: showYear ? `${MONTH_NAMES_EN[m]} ${y}` : MONTH_NAMES_EN[m],
          colIndex: w + 2,
        })
      }
    }
  }

  // Compute local-timezone start of `now` (matches the local-midnight dates created below)
  const nowDate = new Date(now)
  const nowDayStart = new Date(nowDate.getFullYear(), nowDate.getMonth(), nowDate.getDate()).getTime()

  // Build grid: 7 rows × numWeeks columns (full matrix, null = outside year)
  const grid: (HeatmapCell | null)[][] = Array.from({ length: 7 }, () =>
    Array.from({ length: numWeeks }, () => null),
  )

  for (let w = 0; w < numWeeks; w++) {
    for (let d = 0; d < 7; d++) {
      const dayDate = new Date(firstMonday)
      dayDate.setDate(firstMonday.getDate() + w * 7 + d)
      const dayTs = dayDate.getTime()
      const jan1Ts = jan1.getTime()
      const dayIndex = Math.floor((dayTs - jan1Ts) / DAY_MS)

      if (dayIndex < 0 || dayIndex >= numDays) continue

      grid[d][w] = {
        date: dayDate,
        ratio: days[dayIndex].byRatio[selectedId],
        hours: days[dayIndex].byCategory[selectedId],
        isFuture: dayTs > now,
        isToday: dayTs >= nowDayStart && dayTs < nowDayStart + DAY_MS && dayDate.getFullYear() === new Date(now).getFullYear(),
      }
    }
  }

  return { grid, monthLabels, numWeeks }
}

export function buildRollingGrid(
  days: DayCell[],
  selectedId: CategoryId,
  endDate: Date,
  now: number,
): { grid: (HeatmapCell | null)[][]; monthLabels: MonthLabel[]; numWeeks: number } {
  const rangeStart = endDate.getTime() - 365 * DAY_MS
  const startDate = new Date(rangeStart)

  const numWeeks = 53 // Always fill 53 weeks for a rolling year

  // Anchor the last column to the week containing endDate so today is always
  // visible. Anchoring to rangeStart instead can push today one column past the
  // 53-week window when rangeStart lands late in its week (e.g. a Sunday).
  const endDow = endDate.getDay() // 0=Sun
  const endOffset = endDow === 0 ? -6 : 1 - endDow
  const lastMonday = new Date(endDate)
  lastMonday.setDate(endDate.getDate() + endOffset)
  const firstMonday = new Date(lastMonday)
  firstMonday.setDate(lastMonday.getDate() - (numWeeks - 1) * 7)

  // Month labels
  const monthLabels: MonthLabel[] = []
  for (let w = 0; w < numWeeks; w++) {
    const thursday = new Date(firstMonday)
    thursday.setDate(firstMonday.getDate() + w * 7 + 3)
    const m = thursday.getMonth()
    const y = thursday.getFullYear()
    if (w === 0) {
      monthLabels.push({
        nameZh: `${y}·${['1月','2月','3月','4月','5月','6月','7月','8月','9月','10月','11月','12月'][m]}`,
        nameEn: `${['Jan','Feb','Mar','Apr','May','Jun','Jul','Aug','Sep','Oct','Nov','Dec'][m]} ${y}`,
        colIndex: w + 2,
      })
    } else {
      const prevThursday = new Date(firstMonday)
      prevThursday.setDate(firstMonday.getDate() + (w - 1) * 7 + 3)
      if (prevThursday.getMonth() !== m || prevThursday.getFullYear() !== y) {
        const showYear = y !== prevThursday.getFullYear()
        monthLabels.push({
          nameZh: showYear ? `${y}·${['1月','2月','3月','4月','5月','6月','7月','8月','9月','10月','11月','12月'][m]}` : ['1月','2月','3月','4月','5月','6月','7月','8月','9月','10月','11月','12月'][m],
          nameEn: showYear ? `${['Jan','Feb','Mar','Apr','May','Jun','Jul','Aug','Sep','Oct','Nov','Dec'][m]} ${y}` : ['Jan','Feb','Mar','Apr','May','Jun','Jul','Aug','Sep','Oct','Nov','Dec'][m],
          colIndex: w + 2,
        })
      }
    }
  }

  // Compute local-timezone start of `now` (matches the local-midnight dates created below)
  const nowDate = new Date(now)
  const nowDayStart = new Date(nowDate.getFullYear(), nowDate.getMonth(), nowDate.getDate()).getTime()

  // Build grid: 7 rows × numWeeks columns
  const grid: (HeatmapCell | null)[][] = Array.from({ length: 7 }, () =>
    Array.from({ length: numWeeks }, () => null),
  )

  const daysStart = startDate.getTime()
  for (let w = 0; w < numWeeks; w++) {
    for (let d = 0; d < 7; d++) {
      const dayDate = new Date(firstMonday)
      dayDate.setDate(firstMonday.getDate() + w * 7 + d)
      const dayTs = dayDate.getTime()
      let dayIndex = Math.floor((dayTs - daysStart) / DAY_MS)
      // Clamp boundary cells (dayTs at range-end boundary → last valid index)
      if (dayIndex >= days.length) dayIndex = days.length - 1

      if (dayIndex < 0) continue

      grid[d][w] = {
        date: dayDate,
        ratio: days[dayIndex].byRatio[selectedId],
        hours: days[dayIndex].byCategory[selectedId],
        isFuture: dayTs > now,
        isToday: dayTs >= nowDayStart && dayTs < nowDayStart + DAY_MS,
      }
    }
  }

  return { grid, monthLabels, numWeeks }
}

/** Rolling-mode end date: "now" when `y` is the current year, else Dec 31 of `y` (frozen snapshot for past/future years). */
export function computeRollingEnd(y: number, now: number): Date {
  const nowDate = new Date(now)
  if (y === nowDate.getFullYear()) return nowDate
  return new Date(y, 11, 31, 23, 59, 59, 999)
}

export function getIntensityLevel(ratio: number, thresholds: readonly [number, number, number, number] = [0.1, 0.25, 0.5, 0.8]): 0 | 1 | 2 | 3 | 4 {
  if (ratio <= 0) return 0
  if (ratio < thresholds[0]) return 1
  if (ratio < thresholds[1]) return 2
  if (ratio < thresholds[2]) return 3
  return 4
}

export function computeDailyStreak(days: DayCell[], selectedId: CategoryId, now: number, rangeStart?: number): number {
  const jan1 = rangeStart ?? new Date(new Date(now).getFullYear(), 0, 1).getTime()
  const nowStart = new Date(now)
  nowStart.setHours(0, 0, 0, 0)
  const nowTs = nowStart.getTime()

  if (nowTs < jan1) return 0

  const idx = Math.floor((nowTs - jan1) / DAY_MS)
  if (idx < 0 || idx >= days.length) return 0

  let streak = 0
  for (let i = idx; i >= 0; i--) {
    if (days[i].byRatio[selectedId] > 0) streak++
    else break
  }
  return streak
}

export function computeStats(days: DayCell[], selectedId: CategoryId, now: number, rangeStart?: number): StatsData {
  let cumulative = 0
  let activeDays = 0
  let bestHours = 0
  let bestDate: Date | null = null

  const jan1 = rangeStart ?? new Date(new Date(now).getFullYear(), 0, 1).getTime()

  for (let i = 0; i < days.length; i++) {
    const hours = days[i].byCategory[selectedId]
    cumulative += hours
    if (hours > 0) activeDays++
    if (hours > bestHours) {
      bestHours = hours
      bestDate = new Date(jan1 + i * DAY_MS)
    }
  }

  return {
    cumulative,
    dailyAvg: activeDays > 0 ? cumulative / activeDays : 0,
    streak: computeDailyStreak(days, selectedId, now, rangeStart),
    bestDay: bestDate ? { date: bestDate, hours: bestHours } : null,
  }
}

// ── Helpers ──────────────────────────────────────────────────

const DAY_NAMES_ZH = ['周一', '周二', '周三', '周四', '周五', '周六', '周日']
const DAY_NAMES_EN = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun']

function getDayName(date: Date, lang: AppLanguage): string {
  const dow = date.getDay()
  const idx = dow === 0 ? 6 : dow - 1
  return lang === 'zh' ? DAY_NAMES_ZH[idx] : DAY_NAMES_EN[idx]
}

// ── Component ────────────────────────────────────────────────

interface YearHeatmapProps {
  rangeEvents: readonly CalendarEvent[]
  categories: readonly Category[]
  language: AppLanguage
  now?: number
  /** 外部控制的年份（来自 URL date 参数），提供后组件年份由此驱动 */
  anchorYear?: number
  /** 外部受控的分类单选（来自 StatsPage → StatsRail） */
  selectedId: CategoryId
  /** 分类切换回调 */
  onCategoryChange: (id: CategoryId) => void
  /** 外部受控的视图模式（roll / year） */
  viewMode: 'roll' | 'year'
  /** 视图模式切换回调 */
  onViewModeChange: (mode: 'roll' | 'year') => void
  onDateSelect?: (date: Date) => void
}

export function YearHeatmap({ rangeEvents, categories, language, now: _now, anchorYear, selectedId, onCategoryChange: _onCategoryChange, viewMode, onViewModeChange: _onViewModeChange, onDateSelect }: YearHeatmapProps) {
  void _onCategoryChange
  void _onViewModeChange
  const [mountedNow] = useState(Date.now)
  const now = _now ?? mountedNow
  const [navigation, setNavigation] = useState(() => ({
    anchorYear, suppliedNow: _now, viewMode,
    year: anchorYear ?? new Date(now).getFullYear(),
    rollingEnd: computeRollingEnd(anchorYear ?? new Date(now).getFullYear(), now),
  }))
  const [tooltip, setTooltip] = useState<TooltipData | null>(null)
  const containerRef = useRef<HTMLDivElement>(null)

  // Adjust only when navigation inputs change, before rendering their derived grid.
  if (navigation.anchorYear !== anchorYear || navigation.suppliedNow !== _now || navigation.viewMode !== viewMode) {
    const next = { ...navigation, anchorYear, suppliedNow: _now, viewMode }
    if (anchorYear !== undefined && (navigation.anchorYear !== anchorYear || navigation.suppliedNow !== _now)) {
      next.year = anchorYear
      next.rollingEnd = computeRollingEnd(anchorYear, now)
    }
    if (navigation.viewMode !== viewMode || navigation.suppliedNow !== _now) {
      const currentYear = new Date(now).getFullYear()
      if (viewMode === 'year') next.year = currentYear
      else next.rollingEnd = computeRollingEnd(currentYear, now)
    }
    setNavigation(next)
  }
  const { year, rollingEnd } = navigation


  // language 已是直接 prop；用简单三元代替 useT()，避免把中文原文当 i18n key 查表(必 miss)
  const tt = (zh: string, en: string) => (language === 'zh' ? zh : en)

  const days = useMemo(
    () => {
      if (viewMode === 'year') return computeYearDailyGrid(rangeEvents, categories, year)
      const end = rollingEnd.getTime()
      const start = end - 365 * DAY_MS
      return computeDailyGrid(rangeEvents, categories, start, end)
    },
    [rangeEvents, categories, year, viewMode, rollingEnd],
  )

  const { grid, monthLabels, numWeeks } = useMemo(
    () => {
      if (viewMode === 'year') return buildHeatmapGrid(days, selectedId, year, now)
      return buildRollingGrid(days, selectedId, rollingEnd, now)
    },
    [days, selectedId, year, rollingEnd, now, viewMode],
  )


  // Sync --c-active when selectedId changes
  useEffect(() => {
    document.documentElement.style.setProperty('--c-active', `var(--event-${selectedId}-fill)`)
  }, [selectedId])

  const handlePointerEnter = useCallback(
    (cell: HeatmapCell, e: Pick<React.PointerEvent, 'clientX' | 'clientY'>) => {
      if (cell.isFuture) return
      const rect = containerRef.current?.getBoundingClientRect()
      if (!rect) return
      setTooltip({
        x: e.clientX - rect.left,
        y: e.clientY - rect.top,
        cell,
        dayNameZh: getDayName(cell.date, 'zh'),
        dayNameEn: getDayName(cell.date, 'en'),
      })
    },
    [],
  )

  const handlePointerLeave = useCallback(() => setTooltip(null), [])

  // Compute responsive threshold

  // Dynamic intensity thresholds (percentile-based)
  const thresholds = useMemo(() => {
    const values: number[] = []
    for (const row of grid) {
      for (const cell of row) {
        if (cell && !cell.isFuture && cell.ratio > 0) {
          values.push(cell.ratio)
        }
      }
    }
    values.sort((a, b) => a - b)
    if (values.length === 0) return [0.1, 0.25, 0.5, 0.8] as const
    const n = values.length
    const idx = (pct: number) => Math.min(Math.floor(pct * (n - 1)), n - 1)
    return [
      values[idx(0.25)],
      values[idx(0.5)],
      values[idx(0.75)],
      values[idx(0.9)],
    ] as const
  }, [grid])

  // 滚动窗口首月常常只有几天，标签会和下个月挤在一起；短于 3 周的跳过
  const visibleMonthLabels = useMemo(() => {
    const out: MonthLabel[] = []
    for (let i = 0; i < monthLabels.length; i++) {
      const label = monthLabels[i]
      const prev = out[out.length - 1]
      if (!prev) {
        const next = monthLabels[i + 1]
        if (next && next.colIndex - label.colIndex < 3) continue
        out.push(label)
      } else if (label.colIndex - prev.colIndex >= 3) {
        out.push(label)
      }
    }
    return out
  }, [monthLabels])

  // 一年 53 周放进固定高度的卡片时，单行会让格子小得读不出差别。
  // 拆成上下两段，每段约半年：格子接近正方形，也把卡片的纵向空间用满。
  const weekSplit = Math.ceil(numWeeks / 2)

  // Build grid items for the week range [from, to)
  const buildGridItems = (from: number, to: number) => {
    const items: React.ReactNode[] = []

    for (const ml of visibleMonthLabels) {
      if (ml.colIndex < from || ml.colIndex >= to) continue
      items.push(
        <div
          key={`m-${ml.colIndex}`}
          className="heatmap-month-label"
          style={{ gridColumn: ml.colIndex - from + 2, gridRow: 1, fontSize: 10, lineHeight: '16px' }}
        >
          {ml.nameEn.replace(/ \d{4}$/, '')}
        </div>,
      )
    }

    const dayLabelRows = [0, 2, 4]
    const dayLabelsEn = ['Mon', 'Wed', 'Fri']
    for (let i = 0; i < 3; i++) {
      const dow = dayLabelRows[i]
      items.push(
        <div
          key={`dl-${dow}`}
          className="heatmap-day-label"
          style={{ gridColumn: 1, gridRow: dow + 2, fontSize: 10, lineHeight: '14px' }}
        >
          {dayLabelsEn[i]}
        </div>,
      )
    }

    for (let dow = 0; dow < 7; dow++) {
      for (let w = from; w < to; w++) {
        const cell = grid[dow][w]
        if (!cell) continue
        const level = getIntensityLevel(cell.ratio, thresholds)
        items.push(
          <button
            type="button"
            disabled={cell.isFuture || !onDateSelect}
            aria-label={`${formatISODate(cell.date)} ${cell.hours.toFixed(1)}h`}
            onClick={() => onDateSelect?.(cell.date)}
            onFocus={(e) => {
              const rect = e.currentTarget.getBoundingClientRect()
              handlePointerEnter(cell, { clientX: rect.left, clientY: rect.top })
            }}
            onBlur={handlePointerLeave}
            key={`c-${dow}-${w}`}
            className={`heatmap-cell${cell.isToday ? ' cell-today' : ''}${cell.isFuture ? ' cell-future' : ''}`}
            style={{ gridColumn: w - from + 2, gridRow: dow + 2, backgroundColor: 'var(--heatmap-bg-cell-empty)', padding: 0, border: 0 }}
            onPointerEnter={(e) => handlePointerEnter(cell, e)}
            onPointerLeave={handlePointerLeave}
          >
            {level > 0 && (
              <span className="heatmap-cell-fill" style={{ opacity: COLOR.heatmapOpacityRamp[level] }} />
            )}
          </button>,
        )
      }
    }
    return items
  }

  return (
    <div ref={containerRef} className="year-heatmap-root">

      {/* ── Heatmap grid ───────────────────────────────────── */}
      <div className="heatmap-grid-scroll">
        {[0, 1].map((part) => {
          const from = part * weekSplit
          const to = Math.min(numWeeks, from + weekSplit)
          if (from >= to) return null
          return (
            <div
              key={part}
              className="heatmap-grid"
              style={{
                gridTemplateColumns: `28px repeat(${to - from}, minmax(8px, 1fr))`,
                gridTemplateRows: '16px repeat(7, 1fr)',
              }}
            >
              {buildGridItems(from, to)}
            </div>
          )
        })}
      </div>

      {/* ── Legend ──────────────────────────────────────────── */}
      <div className="heatmap-legend">
        <span>{tt('更少', 'Less')}</span>
        <div className="heatmap-legend-swatch" style={{ backgroundColor: 'var(--heatmap-bg-cell-empty)' }} />
        {COLOR.heatmapOpacityRamp.slice(1).map((opacity) => (
          <div key={opacity} className="heatmap-legend-swatch" style={{ backgroundColor: 'var(--heatmap-bg-cell-empty)' }}>
            <span className="heatmap-cell-fill" style={{ opacity }} />
          </div>
        ))}
        <span>{tt('更多', 'More')}</span>
      </div>

      {/* ── Tooltip ─────────────────────────────────────────── */}
      {tooltip && (
        <div
          className="heatmap-tooltip"
          style={{
            left: tooltip.x,
            top: tooltip.y - 56,
          }}
        >
          <div className="heatmap-tooltip-date">
            {tooltip.cell.date.toLocaleDateString(
              LANGUAGE_LOCALE[language] ?? 'zh-CN',
              { month: 'long', day: 'numeric' },
            )}
            {' '}
            {getDayName(tooltip.cell.date, language)}
          </div>
          <div className="heatmap-tooltip-hours">
            {tooltip.cell.hours.toFixed(1)}h
            {' · '}
            {tt('达成', 'Hit')} {Math.round(tooltip.cell.ratio * 100)}%
          </div>
        </div>
      )}
    </div>
  )
}

// ── Scoped CSS ───────────────────────────────────────────────
