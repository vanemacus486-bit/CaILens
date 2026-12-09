import './CategoryTrendChart.css'
import { useMemo, useState } from 'react'
import { format } from 'date-fns'
import { formatISODate } from '@/domain/time'
import {
  ComposedChart,
  Area,
  Line,
  XAxis,
  YAxis,
  CartesianGrid,
  ReferenceArea,
  ReferenceLine,
  ResponsiveContainer,
  Tooltip,
} from 'recharts'
import { RechartsTooltip } from './RechartsTooltip'
import type { Category, CategoryId } from '@/domain/category'
import type { DataMaturity } from '@/domain/maturity'
import type { Granularity, Bucket } from '@/hooks/useStatsAggregation'

const CATEGORY_IDS: CategoryId[] = ['accent', 'sage', 'sand', 'sky', 'rose', 'stone']

// ── Helpers ──────────────────────────────────────────────────

function formatBucketLabel(bucket: Bucket, periodType: Granularity): string {
  const d = bucket.start
  if (periodType === 'day') return format(d, 'MM.dd')
  if (periodType === 'week') return format(d, 'MM.dd')
  return format(d, 'yyyy-MM')
}

function periodDays(periodType: Granularity): number {
  switch (periodType) {
    case 'day':   return 1
    case 'week':  return 7
    case 'month': return 30.44
  }
}

// ── Component ────────────────────────────────────────────────

interface CategoryTrendChartProps {
  history: Bucket[]
  categories: Category[]
  periodType: Granularity
  maturity: DataMaturity
  /** 外部受控的选中分类（来自 StatsPage → StatsRail） */
  selected: CategoryId[]
  onDateSelect?: (date: Date) => void
}

export function CategoryTrendChart({
  history,
  categories,
  periodType,
  maturity,
  selected,
  onDateSelect,
}: CategoryTrendChartProps) {
  // Which line the cursor is over — emphasised in the chart and the sidebar row.
  const [activeId, setActiveId] = useState<CategoryId | null>(null)

  const catMap = useMemo(() => {
    const map = new Map<CategoryId, Category>()
    for (const c of categories) map.set(c.id, c)
    return map
  }, [categories])

  /* ── Chart data ──────────────────────────── */

  const chartData = useMemo(() => {
    return history.map((b, i) => {
      const label = formatBucketLabel(b, periodType)
      const row: Record<string, string | number | boolean> = { label, isCurrent: i === history.length - 1 }
      const prev = i > 0 ? history[i - 1] : null
      for (const id of CATEGORY_IDS) {
        const v = b.byCategory[id] ?? 0
        row[id] = v
        // `__d_<id>` = change vs the previous bucket; the tooltip reads it for 环比.
        if (prev) row[`__d_${id}`] = v - (prev.byCategory[id] ?? 0)
      }
      return row
    })
  }, [history, periodType])

  const dynamicMax = useMemo(() => {
    if (chartData.length === 0) return 80
    let maxVal = 0
    for (const row of chartData) {
      for (const id of selected) {
        const v = row[id] as number
        if (v > maxVal) maxVal = v
      }
    }
    if (maxVal === 0) return 80
    const scaled = maxVal * 1.15
    return Math.ceil(scaled / 10) * 10
  }, [chartData, selected])


  const budgetLine = useMemo(() => {
    if (categories.length === 0) return 0
    let total = 0
    let count = 0
    for (const id of selected) {
      const cat = catMap.get(id)
      if (cat && cat.weeklyBudget > 0) {
        const days = periodDays(periodType)
        total += cat.weeklyBudget * (days / 7)
        count++
      }
    }
    return count > 0 ? total / count : 0
  }, [categories, selected, periodType, catMap])

  /* ── Maturity gate ───────────────────────── */

  if (maturity.maturityLevel === 'cold') {
    return (
      <div className="trend-root" style={{ paddingTop: 40 }}>
        <div className="flex items-center justify-center min-h-[240px] text-sm font-sans" style={{ color: 'var(--heatmap-ink-3)' }}>
          {'记录天数不足，趋势图需要至少 3 天数据'}
        </div>
      </div>
    )
  }

  /* ── Render ──────────────────────────────── */

  return (
    <div className="trend-root">

      <div className="trend-main">
        <div className="trend-plot">
          <div className="trend-chart-container">
            <ResponsiveContainer width="100%" height="100%">
              <ComposedChart data={chartData} margin={{ top: 8, right: 40, left: 0, bottom: 8 }}
                onClick={(state) => {
                  const index = state.activeTooltipIndex
                  if (index == null || !/^\d+$/.test(String(index))) return
                  const bucket = history[Number(index)]
                  if (bucket) onDateSelect?.(bucket.start)
                }}>
                <CartesianGrid strokeDasharray="3 3" stroke="var(--line)" vertical={false} />
                <XAxis
                  dataKey="label"
                  tick={{ fontSize: 11, fontFamily: 'var(--font-mono)' }}
                  tickLine={false}
                  axisLine={{ stroke: 'var(--line)' }}
                  interval="preserveStartEnd"
                />
                <YAxis
                  tick={{ fontSize: 11, fontFamily: 'var(--font-mono)' }}
                  tickLine={false}
                  axisLine={false}
                  tickFormatter={(v: number) => `${v.toFixed(0)}h`}
                  width={42}
                  domain={[0, dynamicMax]}
                />
                <Tooltip content={<RechartsTooltip decimals={1} sortByValue showTotal showShare showDelta activeDataKey={activeId} />} />

                {chartData.length > 1 && (
                  <ReferenceArea
                    x1={chartData[chartData.length - 2].label as string}
                    x2={chartData[chartData.length - 1].label as string}
                    fill="var(--line)"
                    fillOpacity={0.22}
                  />
                )}

                {selected.length === 1 && (
                  <Area
                    type="monotone"
                    dataKey={selected[0]}
                    fill={`var(--event-${selected[0]}-fill)`}
                    fillOpacity={0.08}
                    stroke="none"
                    name={catMap.get(selected[0])?.name ?? selected[0]}
                    dot={false}
                    connectNulls={false}
                    tooltipType="none"
                  />
                )}

                {selected.map((id) => {
                  const cat = catMap.get(id)
                  return (
                    <Line
                      key={id}
                      type="monotone"
                      dataKey={id}
                      name={cat?.name ?? id}
                      stroke={`var(--event-${id}-fill)`}
                      strokeWidth={activeId === id ? 2.5 : 1.5}
                      strokeOpacity={activeId && activeId !== id ? 0.25 : 1}
                      onMouseEnter={() => setActiveId(id)}
                      onMouseLeave={() => setActiveId(null)}
                      isAnimationActive={false}
                      dot={false}
                      activeDot={{ r: 3, strokeWidth: 0 }}
                      connectNulls={false}
                    />
                  )
                })}

                {budgetLine > 0 && selected.length === 1 && (
                  <ReferenceLine
                    y={budgetLine}
                    stroke="var(--line-strong)"
                    strokeDasharray="4 4"
                    strokeWidth={1}
                    label={{
                      value: `${budgetLine.toFixed(1)}h`,
                      position: 'insideTopRight',
                      fill: 'var(--ink-2)',
                      fontSize: 10,
                      fontFamily: 'var(--font-mono)',
                    }}
                  />
                )}
              </ComposedChart>
            </ResponsiveContainer>
          </div>
        </div>
      </div>

      {onDateSelect && history.length > 0 && (
        <div className="sr-only focus-within:not-sr-only" aria-label="按日期回查日志">
          <div className="flex flex-wrap gap-2 mt-2">
            {history.map((bucket) => (
              <button key={bucket.start.getTime()} type="button"
                className="rounded border border-border-subtle px-2 py-1 focus-visible:outline-2"
                onClick={() => onDateSelect(bucket.start)}>
                {formatISODate(bucket.start)}{periodType === 'day' ? '' : ' 起'}
              </button>
            ))}
          </div>
        </div>
      )}

      {maturity.maturityLevel === 'warming' && (
        <p className="trend-warm">{'数据预热中，趋势仅供参考'}</p>
      )}
    </div>
  )
}

// ── Scoped CSS ────────────────────────────────────────────────
