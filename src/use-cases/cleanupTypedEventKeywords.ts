/**
 * # 清理类型化事件遗留的关键词
 *
 * 旧版本把饮食 / 卫生 / 睡眠事件的标题也学进了分类关键词，导致
 * 「庶务时间」里堆着几百个食物名。类型化事件现在不再学习标题，但已经
 * 学进去的词要清一次，否则分类页看起来仍然混在一起。
 *
 * 纯计算在 `domain/category` 的 `stripTypedEventKeywords`；这里只负责
 * 编排「加载全量事件 → 计算 → 写回分类」，副作用通过 deps 注入。
 */

import type { Category, CategoryId, KeywordFolder, TypedKeywordScanEvent } from '@/domain/category'
import { stripTypedEventKeywords } from '@/domain/category'
import { useEventStore } from '@/stores/eventStore'
import { useCategoryStore } from '@/stores/categoryStore'

export interface TypedKeywordCleanupDeps {
  loadAllEvents: () => Promise<void>
  getEvents: () => readonly TypedKeywordScanEvent[]
  getCategories: () => readonly Category[]
  updateFolders: (id: CategoryId, folders: KeywordFolder[]) => Promise<void>
}

/** 执行一次清理，返回被移除的关键词总数。 */
export async function runTypedKeywordCleanup(
  deps: TypedKeywordCleanupDeps,
): Promise<number> {
  await deps.loadAllEvents()

  const updates = stripTypedEventKeywords(deps.getCategories(), deps.getEvents())
  for (const update of updates) {
    await deps.updateFolders(update.id, update.folders)
  }

  return updates.reduce((sum, update) => sum + update.removed, 0)
}

let pending: Promise<number> | null = null
let cleanedThisSession = false

/**
 * 分类页挂载时调用。同一窗口内并发调用共享同一次执行，
 * 避免 StrictMode 双挂载把全量事件读两遍；清理成功后本会话不再重跑。
 */
export function cleanupTypedEventKeywords(): Promise<number> {
  if (cleanedThisSession) return Promise.resolve(0)
  if (!pending) {
    pending = runTypedKeywordCleanup({
      loadAllEvents: () => useEventStore.getState().loadAllEvents(),
      getEvents: () => useEventStore.getState().allEvents,
      getCategories: () => useCategoryStore.getState().categories,
      updateFolders: (id, folders) =>
        useCategoryStore.getState().updateCategory(id, { folders }),
    })
      .then((removed) => {
        cleanedThisSession = true
        return removed
      })
      .finally(() => { pending = null })
  }
  return pending
}
