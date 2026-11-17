import { useEffect, useState } from 'react'
import { useAppSettingsStore } from '@/stores/settingsStore'
import { useCategoryStore } from '@/stores/categoryStore'
import { TYPED_EVENT_CATEGORY } from '@/domain/category'
import type { CategoryId } from '@/domain/category'
import { cleanupTypedEventKeywords } from '@/use-cases/cleanupTypedEventKeywords'
import { SettingsCategories } from './SettingsCategories'
import { SettingsHeader, SettingsNotice, SettingsRow, SettingsSection } from './ui'

/** 内置类型化事件（饮食 / 卫生 / 睡眠）的固定归属与说明。 */
const TYPED_ROWS = [
  {
    kind: 'meal',
    labelZh: '饮食',
    labelEn: 'Meals',
    descZh: '输入「午饭 牛肉面」或点「饮食」记录；食物名不会被学成关键词。',
    descEn: 'Record with “lunch noodles” or the Meal button; food names never become keywords.',
  },
  {
    kind: 'hygiene',
    labelZh: '卫生',
    labelEn: 'Hygiene',
    descZh: '洗澡、刷牙等按活动记录；同样不参与关键词分类。',
    descEn: 'Showers, brushing and other activities; also excluded from keyword matching.',
  },
  {
    kind: 'sleep',
    labelZh: '睡眠',
    labelEn: 'Sleep',
    descZh: '按入睡 / 醒来时间记录，固定归入睡眠分类。',
    descEn: 'Recorded by bedtime / wake time, always mapped to the sleep category.',
  },
] as const

/**
 * 「分类」页：每周预算 + 关键词分类 + 按类型记录的固定归属。
 *
 * 两种归类方式必须分开讲：
 * - **关键词分类** —— 标题命中关键词就归到该分类，用户可编辑关键词。
 * - **按类型记录** —— 饮食 / 卫生 / 睡眠由事件类型决定归属，不学习标题、
 *   也不被关键词重分类改写。把这条写出来，用户才不会在庶务的关键词里
 *   找饮食记录。
 */
export function SettingsCategoriesPage() {
  const language = useAppSettingsStore((s) => s.settings.language)
  const categories = useCategoryStore((s) => s.categories)
  const [cleanedKeywords, setCleanedKeywords] = useState(0)
  const tl = (zh: string, en: string): string => (language === 'zh' ? zh : en)

  // 清掉旧版本学进分类关键词的类型化事件标题（饮食 / 卫生 / 睡眠）。
  // 只在本页挂载时跑一次；清理后类型化事件不会再产生这类关键词。
  useEffect(() => {
    let cancelled = false
    cleanupTypedEventKeywords()
      .then((removed) => {
        if (!cancelled && removed > 0) setCleanedKeywords(removed)
      })
      .catch((err) => {
        console.error('[SettingsCategoriesPage] 清理类型化事件关键词失败', err)
      })
    return () => { cancelled = true }
  }, [])

  const categoryName = (id: CategoryId): string =>
    categories.find((category) => category.id === id)?.name ?? id

  return (
    <div className="flex flex-col gap-7">
      <SettingsHeader
        title={tl('分类', 'Categories')}
        description={tl('每周 168 小时如何分配，以及事件如何自动归类', 'Allocate 168 hours a week and control how events are classified')}
      />

      <SettingsCategories />

      <SettingsSection
        anchor="categories-typed"
        title={tl('按类型记录', 'Typed records')}
        description={tl(
          '这些记录由事件类型决定归属，不学习标题，也不参与关键词自动分类。',
          'These records are classified by event type — they never learn titles or take part in keyword matching.',
        )}
      >
        {TYPED_ROWS.map((row) => {
          const target = TYPED_EVENT_CATEGORY[row.kind]
          return (
            <SettingsRow
              key={row.kind}
              anchor={`categories-typed-${row.kind}`}
              title={
                <span className="inline-flex items-center gap-2">
                  <span
                    className="inline-block h-2 w-2 flex-shrink-0 rounded-full"
                    style={{ backgroundColor: `var(--event-${target}-text)` }}
                    aria-hidden="true"
                  />
                  {tl(row.labelZh, row.labelEn)}
                </span>
              }
              description={tl(row.descZh, row.descEn)}
            >
              <span className="font-sans text-xs text-text-tertiary">
                {tl('归入', 'Filed under')}{' '}
                <span className="text-text-secondary">{categoryName(target)}</span>
              </span>
            </SettingsRow>
          )
        })}
      </SettingsSection>

      {cleanedKeywords > 0 && (
        <SettingsNotice tone="info">
          {tl(
            `已从分类关键词中清理 ${cleanedKeywords} 个由饮食 / 卫生 / 睡眠记录自动学到的旧词条。`,
            `Removed ${cleanedKeywords} legacy keywords that had been learned from meal / hygiene / sleep records.`,
          )}
        </SettingsNotice>
      )}
    </div>
  )
}
