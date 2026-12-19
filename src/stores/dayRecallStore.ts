import { addDays } from 'date-fns'
import { getEventRepo } from '@/data/getRepositories'
import type { RecallEventInput } from '@/data/eventRepository'
import { TYPED_EVENT_CATEGORY } from '@/domain/category'
import type { RecallItem } from '@/domain/dayRecall'
import type { CalendarEvent } from '@/domain/event'
import { MINUTES_PER_DAY } from '@/domain/minuteAxis'
import { formatISODate, getDayStart, getMinutesFromDayStart, parseISODate } from '@/domain/time'
import { useCategoryStore } from './categoryStore'
import { saveRecallBatch } from './eventStore'

const pendingDays = new Set<string>()

function parseRecallDay(day: string): Date {
  const date = parseISODate(day)
  if (!/^\d{4}-\d{2}-\d{2}$/.test(day) || !Number.isFinite(date.getTime()) || formatISODate(date) !== day) {
    throw new Error('补记日期无效，请选择有效日期。')
  }
  return new Date(getDayStart(date))
}

function localTime(date: Date, minute: number): number {
  if (minute === MINUTES_PER_DAY) return getDayStart(addDays(date, 1))
  const time = new Date(date)
  time.setHours(Math.floor(minute / 60), minute % 60, 0, 0)
  if (getMinutesFromDayStart(time.getTime()) !== minute) {
    throw new Error('补记时间落在本地时钟跳过的时段，请调整时间。')
  }
  return time.getTime()
}

/** Read active events for the selected date and the preceding 30 local calendar dates. */
export async function loadRecallEvents(day: string): Promise<CalendarEvent[]> {
  const date = parseRecallDay(day)
  return getEventRepo().getRecallEvents(getDayStart(addDays(date, -30)), getDayStart(addDays(date, 1)))
}

/** Commit the preview as a batch. The returned undo soft-deletes only this batch. */
export async function saveDayRecall(day: string, items: readonly RecallItem[]): Promise<() => Promise<void>> {
  const date = parseRecallDay(day)
  const now = Date.now()
  if (date.getTime() > now) throw new Error('补记日期不能晚于今天。')
  if (items.length === 0) throw new Error('没有可保存的补记。')
  if (pendingDays.has(day)) throw new Error('这一天的补记正在保存。')

  const categories = useCategoryStore.getState().categories.filter((category) => !category.deletedAt)
  const inputs = items.map((item): RecallEventInput => {
    const { kind, start, end, estimated } = item
    const title = item.title.trim()
    if (!title) throw new Error('补记标题不能为空。')
    if (kind !== 'wake' && kind !== 'meal' && kind !== 'activity') throw new Error('补记类型无效。')
    if (!Number.isInteger(start) || !Number.isInteger(end) || start < 0 || start >= MINUTES_PER_DAY
      || end > MINUTES_PER_DAY || (kind === 'wake' ? end !== start : end <= start)) {
      throw new Error(`「${title}」的时间无效，请检查所选日期和起止时间。`)
    }

    const startTime = localTime(date, start)
    const endTime = localTime(date, end)
    if (endTime > now) throw new Error(`「${title}」的时间晚于现在，请调整时间。`)
    const categoryId = kind === 'wake' ? TYPED_EVENT_CATEGORY.sleep : kind === 'meal' ? TYPED_EVENT_CATEGORY.meal
      : categories.find((category) => category.id === item.color)?.id ?? TYPED_EVENT_CATEGORY.meal
    return {
      title,
      startTime,
      endTime,
      color: categoryId,
      categoryId,
      dayRecall: { kind, estimated },
    }
  })
  pendingDays.add(day)
  try {
    return await saveRecallBatch(date.getTime(), getDayStart(addDays(date, 1)), inputs)
  } finally {
    pendingDays.delete(day)
  }
}
