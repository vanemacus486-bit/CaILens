import { afterEach, describe, expect, it, vi } from 'vitest'
import { createStore } from 'zustand/vanilla'
import { installCategoryColors } from '../categoryColors'
import { DEFAULT_CATEGORIES } from '@/domain/category'
import type { Category } from '@/domain/category'

let cleanup: (() => void) | undefined
afterEach(() => { cleanup?.(); vi.restoreAllMocks(); document.documentElement.removeAttribute('style'); document.documentElement.classList.remove('dark') })

describe('category color synchronization', () => {
  it('applies custom colors to historical IDs, keeps the base palette and restores defaults', () => {
    vi.spyOn(window, 'getComputedStyle').mockImplementation(() => {
      const style = document.createElement('span').style
      vi.spyOn(style, 'getPropertyValue').mockImplementation((key) => key === '--cat-sleep' ? '#999999' : key.includes('sage') ? '#aabbcc' : '#112233')
      return style
    })
    const store = createStore<{ categories: Category[] }>(() => ({ categories: structuredClone([...DEFAULT_CATEGORIES]) }))
    cleanup = installCategoryColors(store)
    store.setState({ categories: [{ ...DEFAULT_CATEGORIES[0], color: '#ff1234' }, { ...DEFAULT_CATEGORIES[5], color: '#123abc' }, { ...DEFAULT_CATEGORIES[1], id: 'custom-id', deletedAt: 1 }] })
    const style = document.documentElement.style
    expect(style.getPropertyValue('--event-accent-fill')).toBe('#ff1234')
    expect(style.getPropertyValue('--event-custom-id-fill')).toBe('#aabbcc')
    expect(style.getPropertyValue('--cat-sleep')).toBe('#123abc')
    expect(style.getPropertyValue('--category-palette-accent-fill')).toBe('#112233')
    store.setState({ categories: structuredClone([...DEFAULT_CATEGORIES]) })
    expect(style.getPropertyValue('--event-accent-fill')).toBe('#112233')
    expect(style.getPropertyValue('--event-custom-id-fill')).toBe('')
    expect(style.getPropertyValue('--cat-sleep')).toBe('')
  })
  it('hex 分类的底色混进画布而不是桌面底色，深色下不会比周围更暗', () => {
    vi.spyOn(window, 'getComputedStyle').mockImplementation(() => {
      const style = document.createElement('span').style
      vi.spyOn(style, 'getPropertyValue').mockImplementation(() => '#112233')
      return style
    })
    const store = createStore<{ categories: Category[] }>(() => ({
      categories: [{ ...DEFAULT_CATEGORIES[0], color: '#ff1234' }],
    }))
    cleanup = installCategoryColors(store)
    const bg = document.documentElement.style.getPropertyValue('--event-accent-bg')
    expect(bg).toBe('color-mix(in srgb, #ff1234 18%, var(--surface-raised))')
    expect(bg).not.toContain('--surface-base')
  })

  it('re-resolves token colors when the theme changes and cleans up on disposal', async () => {
    vi.spyOn(window, 'getComputedStyle').mockImplementation(() => {
      const style = document.createElement('span').style
      vi.spyOn(style, 'getPropertyValue').mockImplementation(() => document.documentElement.classList.contains('dark') ? '#eeeeee' : '#111111')
      return style
    })
    const store = createStore<{ categories: Category[] }>(() => ({ categories: [{ ...DEFAULT_CATEGORIES[0], id: 'custom' }] }))
    cleanup = installCategoryColors(store)
    expect(document.documentElement.style.getPropertyValue('--event-custom-fill')).toBe('#111111')
    document.documentElement.classList.add('dark')
    await new Promise<void>((resolve) => setTimeout(resolve, 0))
    expect(document.documentElement.style.getPropertyValue('--event-custom-fill')).toBe('#eeeeee')
    cleanup()
    expect(document.documentElement.style.getPropertyValue('--event-custom-fill')).toBe('')
  })
})
