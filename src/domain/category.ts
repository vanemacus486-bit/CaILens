import type { CalendarEvent } from './event'
import { isTypedEvent } from './event'

/** Stable identity; legacy IDs remain valid and are never reassigned. */
export type CategoryId = string
export type CategoryColor = 'accent' | 'sage' | 'sand' | 'sky' | 'rose' | 'stone' | `#${string}`

export interface CategoryPreset {
  id: string
  name: string
  categories: Category[]
}

export interface CategoryPresetState {
  selectedId: string | null
  presets: CategoryPreset[]
}

export const DEFAULT_CATEGORY_PRESET_ID = 'builtin-default'
export const CATEGORY_COLOR_OPTIONS: readonly CategoryColor[] = [
  'accent', 'sage', 'sand', 'sky', 'rose', 'stone',
  '#8464a0', '#467bb0', '#338577', '#ad627e', '#a66d38', '#657839',
  '#b64c48', '#517f9c', '#796eab', '#438c94', '#94674f', '#737d89',
]

export function isCategoryColor(value: string): value is CategoryColor {
  return CATEGORY_COLOR_OPTIONS.includes(value as CategoryColor) || /^#[0-9a-f]{6}$/i.test(value)
}

export function validateCategoryName(value: string): string {
  const name = value.trim()
  if (!name || name.length > CATEGORY_NAME_MAX_LENGTH) {
    throw new Error(`分类名称须为 1–${CATEGORY_NAME_MAX_LENGTH} 个字符 / Category name must be 1–${CATEGORY_NAME_MAX_LENGTH} characters`)
  }
  return name
}

export type CategoryName = string

export interface KeywordFolder {
  id: string       // unique within the category
  name: string     // user-editable folder name
  keywords: readonly string[]
}

export interface Category {
  id: CategoryId
  name: CategoryName
  color: CategoryColor
  /** Soft deletion preserves identity for old files and saved presets. */
  deletedAt?: number | null
  weeklyBudget: number
  folders: KeywordFolder[]
  updatedAt?: number
}

export const DEFAULT_CATEGORIES: readonly Category[] = [
  { id: 'accent', name: '主要矛盾', color: 'accent', weeklyBudget: 20, folders: [{ id: 'default', name: '默认', keywords: [] }] },
  { id: 'sage',   name: '次要矛盾', color: 'sage',   weeklyBudget: 10, folders: [{ id: 'default', name: '默认', keywords: [] }] },
  { id: 'sand',   name: '庶务时间', color: 'sand',   weeklyBudget: 5,  folders: [{ id: 'default', name: '默认', keywords: [] }] },
  { id: 'sky',    name: '个人提升', color: 'sky',    weeklyBudget: 5,  folders: [{ id: 'default', name: '默认', keywords: [] }] },
  { id: 'rose',   name: '休息娱乐', color: 'rose',   weeklyBudget: 5,  folders: [{ id: 'default', name: '默认', keywords: [] }] },
  { id: 'stone',  name: '睡眠时长', color: 'stone',  weeklyBudget: 3,  folders: [{ id: 'default', name: '默认', keywords: [] }] },
] as const

export const CATEGORY_NAME_MAX_LENGTH = 20
export const MIN_KEYWORD_LENGTH = 2

/**
 * 类型化事件（饮食 / 卫生 / 睡眠）的固定归属。
 *
 * 这些事件由 `typedData` 决定归类，**不吃关键词**：创建时不学标题，
 * 全量重分类时也跳过。否则「牛肉面」会被学进庶务的关键词，
 * 庶务与饮食在分类页里就纠缠在一起了。
 */
export const TYPED_EVENT_CATEGORY = {
  meal: 'sand',
  hygiene: 'sand',
  sleep: 'stone',
} as const satisfies Record<string, CategoryId>

export type TypedEventKind = keyof typeof TYPED_EVENT_CATEGORY

export interface CategoryFolderUpdate {
  id: CategoryId
  folders: KeywordFolder[]
  /** 被移除的关键词数量（用于给用户一个明确回执）。 */
  removed: number
}

/** 清理关键词时只需要事件的这几个字段。 */
export type TypedKeywordScanEvent = Pick<
  CalendarEvent,
  'title' | 'categoryId' | 'typedData' | 'typedKey'
>

/**
 * 清掉历史遗留在分类关键词里的「类型化事件标题」。
 *
 * 旧版本会把饮食 / 卫生 / 睡眠事件的标题也学成关键词，于是庶务时间里
 * 堆满了「泡面」「猪肘饭」。现在类型化事件不再学习标题，但已经学进去的
 * 词需要一次性清掉，否则分类页看起来仍然混在一起。
 *
 * 只删**同时满足**两条的词：是某条类型化事件的标题，且没有同分类的普通
 * 事件用同一个标题。这样普通事件学到的关键词不会被误删。
 */
export function stripTypedEventKeywords(
  categories: readonly Category[],
  events: readonly TypedKeywordScanEvent[],
): CategoryFolderUpdate[] {
  const typedTitles = new Map<CategoryId, Set<string>>()
  const plainTitles = new Map<CategoryId, Set<string>>()

  for (const event of events) {
    const title = event.title.trim()
    if (!title) continue
    const target = isTypedEvent(event) ? typedTitles : plainTitles
    const titles = target.get(event.categoryId) ?? new Set<string>()
    titles.add(title)
    target.set(event.categoryId, titles)
  }

  const updates: CategoryFolderUpdate[] = []
  for (const category of categories) {
    const typed = typedTitles.get(category.id)
    if (!typed || typed.size === 0) continue
    const plain = plainTitles.get(category.id)

    let removed = 0
    const folders = category.folders.map((folder) => {
      const keywords = folder.keywords.filter((keyword) => {
        const drop = typed.has(keyword) && !plain?.has(keyword)
        if (drop) removed++
        return !drop
      })
      return keywords.length === folder.keywords.length
        ? folder
        : { ...folder, keywords }
    })

    if (removed > 0) updates.push({ id: category.id, folders, removed })
  }

  return updates
}

export type AddKeywordResult =
  | { ok: true; keywords: string[] }
  | { ok: false; reason: 'too-short' | 'duplicate' }

/** 尝试将候选词加入关键词列表。返回 AddKeywordResult。 */
export function addKeywordIfValid(
  keywords: readonly string[],
  candidate: string,
): AddKeywordResult {
  const trimmed = candidate.trim()
  if (trimmed.length < MIN_KEYWORD_LENGTH) return { ok: false, reason: 'too-short' }
  if (keywords.includes(trimmed)) return { ok: false, reason: 'duplicate' }
  return { ok: true, keywords: [...keywords, trimmed] }
}

/** 按 ID 查找分类 */
export function getCategoryById(
  categories: readonly Category[],
  id: CategoryId,
): Category | undefined {
  return categories.find((c) => c.id === id)
}

/** 在分类中按 folderId 查找文件夹 */
export function findFolder(
  category: Category,
  folderId: string,
): KeywordFolder | undefined {
  return category.folders.find((f) => f.id === folderId)
}

/** 校验 weeklyBudget：必须是 1–168 之间的整数 */
export function validateWeeklyBudget(n: number): boolean {
  return Number.isInteger(n) && n >= 1 && n <= 168
}

/** 折叠所有文件夹的关键词为一个去重数组 */
export function flattenFolderKeywords(folders: readonly KeywordFolder[]): string[] {
  const seen = new Set<string>()
  const result: string[] = []
  for (const f of folders) {
    for (const kw of f.keywords) {
      if (!seen.has(kw)) { seen.add(kw); result.push(kw) }
    }
  }
  return result
}
