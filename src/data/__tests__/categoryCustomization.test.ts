import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { CailensDB } from '../db'
import { IndexedDBAdapter } from '../adapters/IndexedDBAdapter'
import { initRepositories, getCategoryRepo } from '../getRepositories'
import { useCategoryStore } from '@/stores/categoryStore'
import { DEFAULT_CATEGORIES, DEFAULT_CATEGORY_PRESET_ID } from '@/domain/category'
import { classifyEvent } from '@/domain/icsImport'
import { computeBucket } from '@/hooks/useStatsAggregation'
import type { CalendarEvent } from '@/domain/event'

let db: CailensDB
let adapter: IndexedDBAdapter
const state = () => useCategoryStore.getState()

beforeEach(async () => {
  db = new CailensDB(`category-customization-${crypto.randomUUID()}`)
  adapter = new IndexedDBAdapter(db)
  initRepositories(adapter)
  await state().loadCategories()
})
afterEach(async () => { await db.delete() })

const event = (id: string, categoryId: string, startTime = 0, endTime = 3_600_000): CalendarEvent => ({
  id, categoryId, color: categoryId, title: '写作', startTime, endTime, createdAt: 0, updatedAt: 0,
})

describe('custom categories and presets', () => {
  it('starts with exactly the original six categories and an immutable default preset', () => {
    expect(state().categories).toEqual(DEFAULT_CATEGORIES)
    expect(state().presets[0].id).toBe(DEFAULT_CATEGORY_PRESET_ID)
    expect(state().presets[0].categories).toEqual(DEFAULT_CATEGORIES)
  })
  it('persists added category, custom color and renamed label across reload', async () => {
    await state().addCategory('写作', '#123abc')
    const added = state().categories.find((c) => c.name === '写作')!
    expect(added.id).toMatch(/^category-/)
    await state().updateCategory(added.id, { name: '深度写作', color: '#987abc' })
    await state().loadCategories()
    expect(state().categories.find((c) => c.id === added.id)).toMatchObject({ name: '深度写作', color: '#987abc' })
  })
  it('archives a category without deleting its historical events or identity', async () => {
    await state().addCategory('写作', '#123abc')
    const category = state().categories.find((c) => c.name === '写作')!
    await adapter.events.put(event('history', category.id))
    await state().removeCategory(category.id)
    await state().loadCategories()
    expect(state().categories.find((c) => c.id === category.id)?.deletedAt).toBeGreaterThan(0)
    expect(await adapter.events.get('history')).toMatchObject({ categoryId: category.id })
  })
  it('saves a deep snapshot, applies it and restores the same category identity', async () => {
    await state().addCategory('写作', '#123abc')
    const custom = state().categories.find((c) => c.name === '写作')!
    await state().savePreset('工作周')
    const preset = state().presets.find((p) => p.name === '工作周')!
    await state().updateCategory(custom.id, { name: '修改过的名字' })
    expect(preset.categories.find((c) => c.id === custom.id)?.name).toBe('写作')
    await state().applyPreset(DEFAULT_CATEGORY_PRESET_ID)
    expect(state().categories.filter((c) => !c.deletedAt)).toHaveLength(6)
    expect(state().categories.find((c) => c.id === custom.id)?.deletedAt).toBeGreaterThan(0)
    await state().loadCategories()
    await state().applyPreset(preset.id)
    expect(state().categories.find((c) => c.id === custom.id)).toMatchObject({ name: '写作', deletedAt: null })
    expect(state().categories.filter((c) => !c.deletedAt)).toHaveLength(7)
  })
  it('deletes a saved preset without deleting the currently applied categories', async () => {
    await state().savePreset('工作周')
    const id = state().presets.find((p) => p.name === '工作周')!.id
    await state().deletePreset(id)
    await state().loadCategories()
    expect(state().presets.some((p) => p.id === id)).toBe(false)
    expect(state().categories.filter((c) => !c.deletedAt)).toHaveLength(6)
  })
  it('rejects deletion of the default preset and typed-event category dependencies', async () => {
    await expect(state().deletePreset(DEFAULT_CATEGORY_PRESET_ID)).rejects.toThrow()
    await expect(state().removeCategory('sand')).rejects.toThrow()
    await expect(state().removeCategory('stone')).rejects.toThrow()
    expect(state().categories.filter((c) => !c.deletedAt)).toHaveLength(6)
  })
  it('rejects invalid names, colors and budgets before persisting', async () => {
    await expect(state().addCategory(' ', '#123abc')).rejects.toThrow()
    await expect(state().addCategory('x'.repeat(21), '#123abc')).rejects.toThrow()
    await expect(getCategoryRepo().add('写作', '#invalid')).rejects.toThrow()
    await expect(state().updateCategory('accent', { weeklyBudget: 1.5 })).rejects.toThrow()
    expect(state().categories).toHaveLength(6)
  })
  it('rejects incomplete presets before changing current data', async () => {
    await expect(getCategoryRepo().apply([DEFAULT_CATEGORIES[0]])).rejects.toThrow()
    expect(await getCategoryRepo().getAll()).toHaveLength(6)
  })
  it('ignores archived keywords but still classifies custom categories', () => {
    const categories = [
      { ...DEFAULT_CATEGORIES[0], deletedAt: 1, folders: [{ id: 'default', name: '', keywords: ['写作'] }] },
      { ...DEFAULT_CATEGORIES[0], id: 'custom', folders: [{ id: 'default', name: '', keywords: ['写作'] }] },
    ]
    expect(classifyEvent('写作', categories)).toBe('custom')
  })
  it('counts dynamic categories with overlapping intervals without double counting', () => {
    const bucket = computeBucket([event('a', 'custom'), event('b', 'custom', 1_800_000, 5_400_000)], 0, 86_400_000)
    expect(bucket.byCategory.custom).toBe(1.5)
    expect(bucket.total).toBe(1.5)
  })
})
