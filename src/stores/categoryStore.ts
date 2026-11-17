import { create } from 'zustand'
import { getCategoryRepo, getSettingsRepo } from '@/data/getRepositories'
import { broadcastWrite } from '@/lib/crossWindowSync'
import { DEFAULT_CATEGORIES, DEFAULT_CATEGORY_PRESET_ID, validateCategoryName } from '@/domain/category'
import type { Category, CategoryId, CategoryColor, CategoryPreset } from '@/domain/category'

interface CategoryState {
  categories: Category[]
  presets: CategoryPreset[]
  selectedPresetId: string | null
  isLoaded: boolean
  error: string | null
  loadCategories: (refresh?: boolean) => Promise<void>
  updateCategory: (id: CategoryId, changes: Partial<Pick<Category, 'name' | 'color' | 'folders' | 'weeklyBudget'>>) => Promise<void>
  addCategory: (name: string, color: CategoryColor) => Promise<void>
  removeCategory: (id: CategoryId) => Promise<void>
  savePreset: (name: string) => Promise<void>
  applyPreset: (id: string) => Promise<void>
  deletePreset: (id: string) => Promise<void>
}

function defaultPreset(): CategoryPreset {
  return { id: DEFAULT_CATEGORY_PRESET_ID, name: '默认六色', categories: structuredClone([...DEFAULT_CATEGORIES]) }
}

export const useCategoryStore = create<CategoryState>()((set, get) => {
  const run = async (operation: () => Promise<void>) => {
    try { await operation(); set({ error: null }) }
    catch (e) { set({ error: e instanceof Error ? e.message : String(e) }); throw e }
  }
  const persistPresets = async (presets: CategoryPreset[], selectedId: string | null) => {
    await getSettingsRepo().update({ categoryPresets: { presets: presets.filter((p) => p.id !== DEFAULT_CATEGORY_PRESET_ID), selectedId } })
    set({ presets, selectedPresetId: selectedId })
    broadcastWrite('settings')
    broadcastWrite('categories')
  }
  const refresh = async () => {
    set({ categories: await getCategoryRepo().getAll() })
    broadcastWrite('categories')
  }
  return {
    categories: structuredClone([...DEFAULT_CATEGORIES]), presets: [defaultPreset()], selectedPresetId: null, isLoaded: false, error: null,
    loadCategories: async (refresh = false) => {
      try {
        if (refresh) { await getCategoryRepo().refresh(); await getSettingsRepo().refresh() }
        const categories = await getCategoryRepo().getAll()
        const saved = (await getSettingsRepo().get()).categoryPresets
        const presets = [defaultPreset(), ...(saved?.presets ?? []).filter((p) => p.id !== DEFAULT_CATEGORY_PRESET_ID)]
        const signature = (items: Category[]) => JSON.stringify(items.filter((c) => !c.deletedAt)
          .map(({ id, name, color, weeklyBudget, folders }) => ({ id, name, color, weeklyBudget, folders }))
          .sort((a, b) => a.id.localeCompare(b.id)))
        const selected = presets.find((p) => p.id === saved?.selectedId)
        const selectedPresetId = selected && signature(selected.categories) === signature(categories) ? selected.id : null
        set({ categories, presets, selectedPresetId, isLoaded: true, error: null })
      } catch (e) { set({ isLoaded: true, error: e instanceof Error ? e.message : String(e) }) }
    },
    updateCategory: (id, changes) => run(async () => {
      const updated = await getCategoryRepo().update(id, changes)
      set((s) => ({ categories: s.categories.map((c) => c.id === id ? updated : c), selectedPresetId: null }))
      broadcastWrite('categories')
    }),
    addCategory: (name, color) => run(async () => {
      await getCategoryRepo().add(name, color)
      await refresh()
      set({ selectedPresetId: null })
    }),
    removeCategory: (id) => run(async () => {
      await getCategoryRepo().remove(id)
      await refresh()
      set({ selectedPresetId: null })
    }),
    savePreset: (name) => run(async () => {
      const preset: CategoryPreset = {
        id: `preset-${crypto.randomUUID()}`, name: validateCategoryName(name),
        categories: structuredClone(get().categories.filter((c) => !c.deletedAt)),
      }
      await persistPresets([...get().presets, preset], preset.id)
    }),
    applyPreset: (id) => run(async () => {
      const preset = get().presets.find((p) => p.id === id)
      if (!preset) throw new Error('预设不存在')
      await getCategoryRepo().apply(preset.categories)
      await refresh()
      await persistPresets(get().presets, id)
    }),
    deletePreset: (id) => run(async () => {
      if (id === DEFAULT_CATEGORY_PRESET_ID) throw new Error('默认预设不能删除')
      await persistPresets(get().presets.filter((p) => p.id !== id), get().selectedPresetId === id ? null : get().selectedPresetId)
    }),
  }
})
