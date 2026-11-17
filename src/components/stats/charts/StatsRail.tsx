/**
 * # StatsRail — 复盘页分类色圆点横排
 *
 * 横排一行 6 个色点，供 StatsHeader 右上角 slot 使用。
 * - multi：多选（trend 视图），选中=实心 ●，未选=空心 ○
 * - single：单选（heatmap 视图），同上
 * - empty：不渲染
 */

import type { CategoryId } from '@/domain/category'

import { useCategoryStore } from '@/stores/categoryStore'

interface StatsRailProps {
  mode: 'multi' | 'single' | 'empty'
  selected: CategoryId | CategoryId[]
  onToggle?: (id: CategoryId) => void   // multi mode
  onSelect?: (id: CategoryId) => void    // single mode
}

export function StatsRail({ mode, selected, onToggle, onSelect }: StatsRailProps) {
  const categories = useCategoryStore((s) => s.categories)
  if (mode === 'empty') return null

  return (
    <div className="stats-rail-horizontal">
      <style>{STATS_RAIL_CSS}</style>
      {categories.map(({ id, name }) => {
        const isSelected = Array.isArray(selected) ? selected.includes(id) : selected === id
        return (
          <button
            key={id}
            className={`stats-rail-dot${isSelected ? ' stats-rail-dot-active' : ' stats-rail-dot-inactive'}`}
            style={{
              borderColor: `var(--event-${id}-fill)`,
              backgroundColor: `var(--event-${id}-fill)`,
            }}
            title={name}
            aria-label={name}
            onClick={() => {
              if (mode === 'multi') onToggle?.(id)
              else onSelect?.(id)
            }}
          />
        )
      })}
    </div>
  )
}

// ── Scoped CSS ────────────────────────────────────────────────

const STATS_RAIL_CSS = `
.stats-rail-horizontal {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 6px;
}

.stats-rail-dot {
  width: 18px;
  height: 8px;
  border-radius: 3px;
  border: 1px solid;
  cursor: pointer;
  padding: 0;
  transition: opacity 0.2s ease, border-color 0.2s ease;
  flex-shrink: 0;
}

.stats-rail-dot:hover {
  opacity: 0.85;
}

.stats-rail-dot-active {
  opacity: 1;
}

.stats-rail-dot-inactive {
  opacity: 0.28;
}
`
