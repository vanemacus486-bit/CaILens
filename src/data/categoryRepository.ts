import type { Category, CategoryId, CategoryColor } from '@/domain/category'
import { DEFAULT_CATEGORIES, isCategoryColor, validateCategoryName, validateWeeklyBudget } from '@/domain/category'
import type { StorageAdapter } from './adapters/StorageAdapter'

type CategoryUpdatable = Partial<Pick<Category, 'name' | 'color' | 'folders' | 'weeklyBudget'>>

function normalizeName(name: unknown): string {
  if (typeof name === 'string') return name
  if (typeof name === 'object' && name !== null && 'zh' in name && typeof name.zh === 'string') return name.zh
  return String(name ?? '')
}

export class CategoryRepository {
  private adapter: StorageAdapter

  constructor(adapter: StorageAdapter) { this.adapter = adapter }

  async refresh(): Promise<void> { await this.adapter.categories.refresh?.() }

  /** Includes archived categories so historical event references remain valid. */
  async getAll(): Promise<Category[]> {
    let all = await this.adapter.categories.getAll()
    if (all.length === 0) {
      await this.adapter.categories.bulkPut(structuredClone([...DEFAULT_CATEGORIES]))
      all = await this.adapter.categories.getAll()
    }
    const order = DEFAULT_CATEGORIES.map((c) => c.id)
    const rank = (id: string) => { const i = order.indexOf(id); return i < 0 ? order.length : i }
    return all.map((c) => ({ ...c, name: normalizeName(c.name) }))
      .sort((a, b) => rank(a.id) - rank(b.id) || (a.updatedAt ?? 0) - (b.updatedAt ?? 0))
  }

  async update(id: CategoryId, changes: CategoryUpdatable): Promise<Category> {
    const validated = { ...changes }
    if (validated.name !== undefined) validated.name = validateCategoryName(validated.name)
    if (validated.color !== undefined && !isCategoryColor(validated.color)) throw new Error('无效的分类颜色')
    if (validated.weeklyBudget !== undefined && !validateWeeklyBudget(validated.weeklyBudget)) throw new Error('每周预算须为 1–168 的整数')
    await this.adapter.categories.update(id, { ...validated, updatedAt: Date.now() })
    const updated = await this.adapter.categories.get(id)
    if (!updated) throw new Error(`Category not found: ${id}`)
    return updated
  }

  async add(name: string, color: CategoryColor): Promise<Category> {
    if (!isCategoryColor(color)) throw new Error('无效的分类颜色')
    const category: Category = {
      id: `category-${crypto.randomUUID()}`, name: validateCategoryName(name), color,
      weeklyBudget: 1, folders: [{ id: 'default', name: '默认', keywords: [] }], updatedAt: Date.now(),
    }
    await this.adapter.categories.put(category)
    return category
  }

  async remove(id: CategoryId): Promise<void> {
    if (id === 'sand' || id === 'stone') throw new Error('饮食、卫生和睡眠依赖此分类，可以改名和改色，但不能删除')
    const all = await this.getAll()
    if (!all.some((c) => c.id === id && !c.deletedAt)) throw new Error('分类不存在')
    if (all.filter((c) => !c.deletedAt).length <= 1) throw new Error('至少保留一个分类')
    await this.adapter.categories.update(id, { deletedAt: Date.now(), updatedAt: Date.now() })
  }

  async apply(categories: readonly Category[]): Promise<void> {
    if (!categories.length || !categories.some((c) => c.id === 'sand') || !categories.some((c) => c.id === 'stone')) throw new Error('预设须保留饮食卫生及睡眠分类')
    const ids = new Set<string>()
    for (const c of categories) {
      if (!/^[a-zA-Z0-9_-]+$/.test(c.id) || ids.has(c.id) || !isCategoryColor(c.color) || !validateWeeklyBudget(c.weeklyBudget)) throw new Error('无效的分类预设')
      validateCategoryName(c.name)
      ids.add(c.id)
    }
    const existing = await this.getAll()
    const now = Date.now()
    const archived = existing.filter((c) => !ids.has(c.id)).map((c) => ({ ...c, deletedAt: c.deletedAt || now, updatedAt: now }))
    const active = structuredClone([...categories]).map((c) => ({ ...c, deletedAt: null, updatedAt: now }))
    await this.adapter.categories.transaction('rw', () => this.adapter.categories.bulkPut([...archived, ...active]))
  }
}
