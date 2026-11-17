import { describe, it, expect, vi } from 'vitest'
import type { Category } from '@/domain/category'
import { runTypedKeywordCleanup } from '../cleanupTypedEventKeywords'

const sand: Category = {
  id: 'sand',
  name: '庶务时间',
  color: 'sand',
  weeklyBudget: 5,
  folders: [{ id: 'default', name: '默认', keywords: ['吃饭', '泡面', '杂事'] }],
}

const meal = (title: string) => ({
  title,
  categoryId: 'sand' as const,
  typedKey: 'meal' as const,
  typedData: {
    type: 'meal' as const,
    mealOrder: 'lunch' as const,
    foodTags: [],
    source: 'home' as const,
  },
})

describe('runTypedKeywordCleanup', () => {
  it('加载全量事件后写回被清理的分类，并返回删除数', async () => {
    const loadAllEvents = vi.fn(async () => {})
    const updateFolders = vi.fn(async () => {})

    const removed = await runTypedKeywordCleanup({
      loadAllEvents,
      getEvents: () => [meal('吃饭'), meal('泡面'), { title: '杂事', categoryId: 'sand' }],
      getCategories: () => [sand],
      updateFolders,
    })

    expect(loadAllEvents).toHaveBeenCalledTimes(1)
    expect(removed).toBe(2)
    expect(updateFolders).toHaveBeenCalledWith('sand', [
      { id: 'default', name: '默认', keywords: ['杂事'] },
    ])
  })

  it('没有可清理项时不写回', async () => {
    const updateFolders = vi.fn(async () => {})

    const removed = await runTypedKeywordCleanup({
      loadAllEvents: async () => {},
      getEvents: () => [{ title: '杂事', categoryId: 'sand' }],
      getCategories: () => [sand],
      updateFolders,
    })

    expect(removed).toBe(0)
    expect(updateFolders).not.toHaveBeenCalled()
  })
})
