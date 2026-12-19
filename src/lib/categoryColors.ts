import type { Category } from '@/domain/category'
import { DEFAULT_CATEGORIES } from '@/domain/category'

/** Capture stylesheet colors before overrides, avoiding token alias cycles. */
export function installCategoryColors(store: {
  getState: () => { categories: Category[] }
  subscribe: (listener: (state: { categories: Category[] }) => void) => () => void
}): () => void {
  const root = document.documentElement
  const roles = ['fill', 'text', 'bg', 'border'] as const
  const overrides = new Set<string>()
  const apply = () => {
    for (const key of overrides) root.style.removeProperty(key)
    overrides.clear()
    const computed = getComputedStyle(root)
    const palette = new Map<string, string>()
    for (const c of DEFAULT_CATEGORIES) for (const role of roles) {
      const value = computed.getPropertyValue(`--event-${c.id}-${role}`).trim()
        || computed.getPropertyValue(`--event-${c.id}-fill`).trim()
      palette.set(`${c.id}-${role}`, value)
    }
    const baseSleep = computed.getPropertyValue('--cat-sleep').trim()
    // getComputedStyle 是实时的。先读完整个色板，避免每写一个变量就重新计算样式。
    for (const [name, value] of palette) {
      const key = `--category-palette-${name}`
      root.style.setProperty(key, value)
      overrides.add(key)
    }
    for (const c of store.getState().categories) {
      if (!/^[a-zA-Z0-9_-]+$/.test(c.id)) continue
      if (c.id === 'stone' && c.color !== 'stone') {
        root.style.setProperty('--cat-sleep', c.color.startsWith('#') ? c.color : palette.get(`${c.color}-fill`) || baseSleep)
        overrides.add('--cat-sleep')
      }
      for (const role of roles) {
        const key = `--event-${c.id}-${role}`
        // bg 混进画布（--surface-raised）而不是桌面底色：事件块贴在画布上，
        // 混桌面底色会让它比周围更暗，深色下尤其像一块脏补丁。
        const color = c.color.startsWith('#')
          ? role === 'bg' ? `color-mix(in srgb, ${c.color} 18%, var(--surface-raised))` : c.color
          : palette.get(`${c.color}-${role}`) || '#8e8e8e'
        root.style.setProperty(key, color)
        overrides.add(key)
      }
    }
  }
  const unsubscribe = store.subscribe(apply)
  const observer = new MutationObserver(apply)
  observer.observe(root, { attributes: true, attributeFilter: ['class', 'data-theme', 'data-style'] })
  apply()
  return () => { unsubscribe(); observer.disconnect(); for (const key of overrides) root.style.removeProperty(key) }
}
