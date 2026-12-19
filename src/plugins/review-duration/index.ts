import type { PluginDefinition } from '../types'

export const reviewDurationPlugin: PluginDefinition = {
  id: 'review-duration',
  name: '复盘 · 用时',
  description: '按时期和事件查询累计用时及首末跨度。',
  version: '1.0.0',
  defaultEnabled: true,
  domainViews: [{
    domainId: 'review',
    id: 'duration',
    label: '用时',
    labelKey: 'stats.duration',
    icon: 'ChartBar',
    order: 60,
    managesPeriod: true,
    component: () => import('./DurationView').then(m => ({ default: m.DurationView })),
  }],
}
