import './StatsMetricBar.css'
/**
 * # StatsMetricBar — 复盘五个视角共用的指标条
 *
 * 一行等宽指标，只有细分隔线，没有卡片边框和底色。
 * 目的：趋势 / 热力 / 睡眠 / 饮食 / 卫生 的数字区看起来是同一套东西。
 */

import type { ReactNode } from 'react'

export interface StatsMetric {
  label: string
  value: ReactNode
  unit?: string
  /** 值下方的一行小字，可不传 */
  note?: ReactNode
  /** 数值的强调色，默认正文色 */
  tone?: string
}

interface Props {
  items: StatsMetric[]
  /** 无障碍区域名，例如「饮食记录概览」 */
  label?: string
}

export function StatsMetricBar({ items, label }: Props) {
  if (items.length === 0) return null

  return (
    <section className="stats-metric-bar" aria-label={label}>
      {items.map((item) => (
        <div className="stats-metric" key={item.label}>
          <div className="stats-metric-label">{item.label}</div>
          <div className="stats-metric-value" style={item.tone ? { color: item.tone } : undefined}>
            {item.value}
            {item.unit && <span className="stats-metric-unit">{item.unit}</span>}
          </div>
          {item.note && <div className="stats-metric-note">{item.note}</div>}
        </div>
      ))}
    </section>
  )
}
