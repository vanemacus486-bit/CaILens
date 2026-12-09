import './EasternStatsShell.css'
/**
 * # EasternStatsShell — 复盘页布局容器
 *
 * 全宽可滚动正文区，无右侧副栏。
 * 图表区占满整宽。
 */

import { type ReactNode } from 'react'

export type RoutineViewMode = 'trend' | 'heatmap' | 'sleep' | 'diet' | 'hygiene'

interface Props {
  children: ReactNode
}

export function EasternStatsShell({ children }: Props) {
  return (
    <div className="eastern-shell-root review-page">
      <div className="shell-content review-page-content">
        {children}
      </div>
    </div>
  )
}
