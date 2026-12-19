import type { Category } from '@/domain/category'
import type { EventColor } from '@/domain/event'

const LEGACY_TOKENS: Record<string, string> = {
  accent: 'major', sage: 'minor', sand: 'chore', sky: 'growth', rose: 'leisure', stone: 'sleep',
}

export function eventColorTokens(color: EventColor, category: Category | undefined) {
  const legacy = (!category || category.color === category.id) && Object.hasOwn(LEGACY_TOKENS, color)
    ? LEGACY_TOKENS[color]
    : undefined
  return {
    fill: legacy ? `var(--cat-${legacy})` : `var(--event-${color}-fill, var(--text-tertiary))`,
    bg: legacy ? `var(--cat-${legacy}-bg)` : `var(--event-${color}-bg, var(--surface-sunken))`,
  }
}
