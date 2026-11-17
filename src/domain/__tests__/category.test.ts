import { describe, it, expect } from 'vitest'
import {
  addKeywordIfValid,
  flattenFolderKeywords,
  stripTypedEventKeywords,
  TYPED_EVENT_CATEGORY,
} from '../category'
import type { Category, CategoryId } from '../category'

describe('addKeywordIfValid', () => {
  it('adds a new keyword to the list', () => {
    const result = addKeywordIfValid(['meeting'], 'coding')
    expect(result).toEqual({ ok: true, keywords: ['meeting', 'coding'] })
  })

  it('returns null when candidate is too short', () => {
    expect(addKeywordIfValid([], 'a')).toEqual({ ok: false, reason: 'too-short' })
    expect(addKeywordIfValid([], '')).toEqual({ ok: false, reason: 'too-short' })
    expect(addKeywordIfValid([], '  ')).toEqual({ ok: false, reason: 'too-short' })
  })

  it('returns null when candidate is a duplicate', () => {
    expect(addKeywordIfValid(['coding', 'meeting'], 'coding')).toEqual({ ok: false, reason: 'duplicate' })
    // case-sensitive: exact match after trim
    expect(addKeywordIfValid(['Coding'], 'Coding')).toEqual({ ok: false, reason: 'duplicate' })
  })

  it('allows unlimited keywords (no MAX_KEYWORDS limit)', () => {
    const many = Array.from({ length: 50 }, (_, i) => `kw${i}`)
    const result = addKeywordIfValid(many, 'new-kw')
    expect(result).toEqual({ ok: true, keywords: expect.arrayContaining(['new-kw']) })
  })

  it('trims whitespace before checking', () => {
    const result = addKeywordIfValid(['meeting'], '  coding  ')
    expect(result).toEqual({ ok: true, keywords: ['meeting', 'coding'] })
  })

  it('handles empty initial list', () => {
    const result = addKeywordIfValid([], 'coding')
    expect(result).toEqual({ ok: true, keywords: ['coding'] })
  })

  it('does not mutate the input array', () => {
    const input = ['meeting']
    addKeywordIfValid(input, 'coding')
    expect(input).toEqual(['meeting'])
  })

  it('respects MIN_KEYWORD_LENGTH boundary', () => {
    const justEnough = 'ab'
    expect(addKeywordIfValid([], justEnough).ok).toBe(true)
    expect(addKeywordIfValid([], 'a')).toEqual({ ok: false, reason: 'too-short' })
  })
})

describe('flattenFolderKeywords', () => {
  it('flattens keywords across all folders', () => {
    const folders = [
      { id: 'f1', name: 'Work', keywords: ['meeting', 'coding'] },
      { id: 'f2', name: 'Study', keywords: ['reading', 'writing'] },
    ]
    expect(flattenFolderKeywords(folders)).toEqual(['meeting', 'coding', 'reading', 'writing'])
  })
  it('deduplicates keywords across folders', () => {
    const folders = [
      { id: 'f1', name: 'A', keywords: ['meeting', 'coding'] },
      { id: 'f2', name: 'B', keywords: ['coding', 'reading'] },
    ]
    expect(flattenFolderKeywords(folders)).toEqual(['meeting', 'coding', 'reading'])
  })

  it('returns empty array for empty folders', () => {
    expect(flattenFolderKeywords([])).toEqual([])
    expect(flattenFolderKeywords([{ id: 'f1', name: 'X', keywords: [] }])).toEqual([])
  })
})

describe('TYPED_EVENT_CATEGORY', () => {
  it('饮食与卫生归入庶务，睡眠归入睡眠分类', () => {
    expect(TYPED_EVENT_CATEGORY.meal).toBe('sand')
    expect(TYPED_EVENT_CATEGORY.hygiene).toBe('sand')
    expect(TYPED_EVENT_CATEGORY.sleep).toBe('stone')
  })

  it('只覆盖类型化事件，不新增分类', () => {
    expect(Object.keys(TYPED_EVENT_CATEGORY).sort()).toEqual(['hygiene', 'meal', 'sleep'])
  })
})

// ── 清理历史关键词 ─────────────────────────────────────────

function category(id: CategoryId, keywords: string[]): Category {
  return {
    id,
    name: id,
    color: 'accent',
    weeklyBudget: 5,
    folders: [{ id: 'default', name: '默认', keywords }],
  }
}

const meal = (title: string, categoryId: CategoryId = 'sand') => ({
  title,
  categoryId,
  typedKey: 'meal' as const,
  typedData: {
    type: 'meal' as const,
    mealOrder: 'lunch' as const,
    foodTags: [],
    source: 'home' as const,
  },
})

const plain = (title: string, categoryId: CategoryId = 'sand') => ({ title, categoryId })

describe('stripTypedEventKeywords', () => {
  it('删除来自饮食记录的关键词，保留普通事件关键词', () => {
    const updates = stripTypedEventKeywords(
      [category('sand', ['吃饭', '泡面', '杂事'])],
      [meal('吃饭'), meal('泡面'), plain('杂事')],
    )

    expect(updates).toHaveLength(1)
    expect(updates[0].removed).toBe(2)
    expect(updates[0].folders[0].keywords).toEqual(['杂事'])
  })

  it('同名普通事件还在时保留该关键词', () => {
    const updates = stripTypedEventKeywords(
      [category('sand', ['泡面'])],
      [meal('泡面'), plain('泡面')],
    )

    expect(updates).toEqual([])
  })

  it('只清理类型化事件所在的分类', () => {
    const updates = stripTypedEventKeywords(
      [category('sand', ['吃饭']), category('stone', ['睡觉'])],
      [meal('吃饭', 'sand')],
    )

    expect(updates.map((u) => u.id)).toEqual(['sand'])
  })

  it('没有类型化事件时不做任何改动', () => {
    expect(
      stripTypedEventKeywords([category('sand', ['吃饭'])], [plain('吃饭')]),
    ).toEqual([])
  })
})
