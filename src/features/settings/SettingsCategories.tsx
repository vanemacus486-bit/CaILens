import { Fragment, useMemo } from 'react'
import { CategoryPresetEditor, CategoryAppearanceEditor } from './CategoryPresetEditor'
import { startOfWeek, addDays } from 'date-fns'
import { fireAndForget } from '@/lib/fireAndForget'
import { useAppSettingsStore } from '@/stores/settingsStore'
import { useCategoryStore } from '@/stores/categoryStore'
import { useEventStore } from '@/stores/eventStore'
import { computeBucket } from '@/hooks/useStatsAggregation'
import type { CategoryId } from '@/domain/category'
import { BudgetBar } from './BudgetBar'
import { CategorySettingItem } from './CategorySettingItem'
import { SettingsSection } from './ui'

/**
 * 分类配置：预算条 + 每个分类一行。
 *
 * 它内嵌在「核心插件」页里，不再自带页头；外层用 `SettingsSection`，
 * 分类行与插件行共享同一套卡片与分隔线，不再各自画一张小卡。
 */
export function SettingsCategories() {
  const categories = useCategoryStore((s) => s.categories)
  const rangeEvents = useEventStore((s) => s.rangeEvents)
  const language = useAppSettingsStore((s) => s.settings.language)
  const updateCategory = useCategoryStore((s) => s.updateCategory)
  const reclassifyAllEvents = useEventStore((s) => s.reclassifyAllEvents)

  // Compute this week's per-category tracked hours
  const trackedByCategory = useMemo(() => {
    const now = new Date()
    const weekStart = startOfWeek(now, { weekStartsOn: 1 })
    const weekEnd = addDays(weekStart, 7)
    const bucket = computeBucket(rangeEvents, weekStart.getTime(), weekEnd.getTime())
    return bucket.byCategory
  }, [rangeEvents])

  const handleNameCommit = (id: CategoryId, newName: string) => {
    fireAndForget(updateCategory(id, { name: newName }), 'update category name')
  }

  const handleBudgetChange = (id: CategoryId, value: number) => {
    if (value > 0 && value <= 168) {
      fireAndForget(updateCategory(id, { weeklyBudget: value }), 'update budget')
    }
  }

  const persistFolders = (id: CategoryId, folders: typeof categories[0]['folders']) => {
    void updateCategory(id, { folders }).then(() => reclassifyAllEvents()).catch((err) => {
      console.error('[SettingsCategories] update folders:', err)
    })
  }

  const handleAddKeyword = (id: CategoryId, keyword: string) => {
    const cat = categories.find((c) => c.id === id)
    if (!cat) return
    const folders = cat.folders.map((f) => ({ ...f, keywords: [...f.keywords] }))
    if (folders.length === 0) return
    if (!folders[0].keywords.includes(keyword)) {
      folders[0].keywords = [...folders[0].keywords, keyword]
    }
    persistFolders(id, folders)
  }

  const handleRemoveKeyword = (id: CategoryId, keyword: string) => {
    const cat = categories.find((c) => c.id === id)
    if (!cat) return
    const folders = cat.folders.map((f) => ({
      ...f,
      keywords: f.keywords.filter((k) => k !== keyword),
    }))
    persistFolders(id, folders)
  }

  return (
    <SettingsSection
      anchor="categories-budget"
      title="每周预算"
      description="每周 168 小时如何分配 · 普通事件按标题关键词归到这里"
    >
      <CategoryPresetEditor />
      <BudgetBar categories={categories.filter((c) => !c.deletedAt)} />
      {categories.filter((c) => !c.deletedAt).map((cat) => (
        <Fragment key={cat.id}>
        <CategorySettingItem
          key={cat.id}
          category={cat}
          language={language}
          trackedHours={trackedByCategory[cat.id] ?? 0}
          onNameCommit={handleNameCommit}
          onBudgetChange={handleBudgetChange}
          onAddKeyword={handleAddKeyword}
          onRemoveKeyword={handleRemoveKeyword}
        />
        <CategoryAppearanceEditor category={cat} />
        </Fragment>
      ))}
    </SettingsSection>
  )
}
