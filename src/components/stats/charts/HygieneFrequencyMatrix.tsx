import './HygieneFrequencyMatrix.css'
/**
 * # HygieneFrequencyMatrix — 卫生频次矩阵视图
 *
 * 按「本周 / 本月」范围展示卫生活动出现次数矩阵。
 * 本周：按天（周一→周日）以活动色圆点表示
 * 本月：按日历周（W1…Wn）以次数数字表示
 *
 * 导航由 StatsPage 通过 anchorDate prop 控制。
 */

import { useMemo, useState, startTransition } from 'react'
import { startOfWeek, endOfWeek } from 'date-fns'
import type { CalendarEvent } from '@/domain/event'
import type { HygieneActivityDef } from '@/domain/hygieneActivity'
import { hygieneColorVar } from '@/domain/hygieneActivity'
import {
  computeHygieneFreqWeek,
  computeHygieneFreqMonth,
} from '@/domain/hygieneStats'

// ── 常量 ────────────────────────────────────────────────────

const MONTH_TOP_N = 8

const WEEKDAY_LABELS = ['一', '二', '三', '四', '五', '六', '日']

// ── Props ────────────────────────────────────────────────────

interface Props {
  rangeEvents: CalendarEvent[]
  activities: readonly HygieneActivityDef[]
  /** 外部控制的锚点日期 */
  anchorDate?: Date
}

// ── 辅助 ────────────────────────────────────────────────────

function fmtWeekTooltip(dow: number, count: number): string {
  return `周${WEEKDAY_LABELS[dow]}·${count}次`
}

// ── 组件 ────────────────────────────────────────────────────

export function HygieneFrequencyMatrix({ rangeEvents, activities, anchorDate: anchorDateProp }: Props) {
  const [scope, setScope] = useState<'week' | 'month'>('week')
  const [defaultAnchorDate] = useState(() => new Date())
  const anchorDate = anchorDateProp ?? defaultAnchorDate

  const changeScope = (s: 'week' | 'month') => startTransition(() => setScope(s))

  // ── 周/月范围 ──────────────────────────────────────────
  const range = useMemo(() => {
    if (scope === 'week') {
      const start = startOfWeek(anchorDate, { weekStartsOn: 1 })
      const end = endOfWeek(anchorDate, { weekStartsOn: 1 })
      return { start: start.getTime(), end: end.getTime() + 86_400_000 }
    }
    const monthStart = new Date(anchorDate.getFullYear(), anchorDate.getMonth(), 1)
    const monthEnd = new Date(anchorDate.getFullYear(), anchorDate.getMonth() + 1, 1)
    return { start: monthStart.getTime(), end: monthEnd.getTime() }
  }, [scope, anchorDate])

  // ── 数据 ──────────────────────────────────────────────
  const weekData = useMemo(
    () => (scope === 'week' ? computeHygieneFreqWeek(rangeEvents, range, activities) : undefined),
    [scope, rangeEvents, activities, range],
  )

  const monthData = useMemo(
    () => (scope === 'month' ? computeHygieneFreqMonth(rangeEvents, range, activities, MONTH_TOP_N) : undefined),
    [scope, rangeEvents, activities, range],
  )

  const empty =
    (scope === 'week' && weekData && weekData.length === 0) ||
    (scope === 'month' && monthData && monthData.rows.length === 0)

  return (
    <div className="hfm-root">

      {/* ── 范围切换：与饮食同款的工具条胶囊 ─────────── */}
      <div className="hfm-toolbar">
        <div className="stats-lens-tabs diet-scope-tabs" role="tablist" aria-label="统计范围">
          {(['week', 'month'] as const).map((value) => (
            <button
              key={value}
              type="button"
              role="tab"
              aria-selected={scope === value}
              tabIndex={scope === value ? 0 : -1}
              onClick={() => changeScope(value)}
            >
              {value === 'week' ? '周' : '月'}
            </button>
          ))}
        </div>
      </div>

      <div id={`${anchorDate.getTime()}-panel`} role="tabpanel" aria-label="活动次数">
        {empty ? (
          <div className="hfm-empty">暂无卫生记录</div>
        ) : scope === 'week' ? (
          <div className="hfm-table-wrap">
            <table className="hfm-table" aria-label="本周活动出现次数">
              <thead>
                <tr>
                  <th className="hfm-th hfm-th-name">活动</th>
                  {WEEKDAY_LABELS.map((d, i) => (
                    <th key={i} className="hfm-th hfm-th-day">{d}</th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {weekData!.map((row, ri) => (
                  <tr key={ri} className="hfm-row">
                    <th scope="row" className="hfm-td hfm-td-name">{row.name}</th>
                    {row.days.map((cell, ci) => (
                      <td key={ci} className="hfm-td hfm-td-cell">
                        {cell > 0 ? (
                          <span
                            className="hfm-dot"
                            style={{ backgroundColor: hygieneColorVar(row.colorKey) }}
                            title={fmtWeekTooltip(ci, cell)}
                          />
                        ) : <span className="hfm-dash">—</span>}
                      </td>
                    ))}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        ) : (
          <div className="hfm-table-wrap">
            <table className="hfm-table" aria-label="本月活动出现次数">
              <thead>
                <tr>
                  <th className="hfm-th hfm-th-name">活动</th>
                  {Array.from({ length: monthData!.weekCount }, (_, i) => (
                    <th key={i} className="hfm-th hfm-th-week">W{i + 1}</th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {monthData!.rows.map((row, ri) => (
                  <tr key={ri} className="hfm-row">
                    <th scope="row" className="hfm-td hfm-td-name">{row.name}</th>
                    {row.weeks.map((cell, ci) => (
                      <td key={ci} className="hfm-td hfm-td-cell">
                        {cell > 0 ? <span className="hfm-count">{cell}</span> : <span className="hfm-dash">—</span>}
                      </td>
                    ))}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </div>
  )
}

// ── Scoped CSS ──────────────────────────────────────────────
