import type { WeeklyRepeatRule } from '@/domain/event'
import { getRecurrenceWeekStart } from '@/domain/eventRecurrence'

const WEEKDAYS = [1, 2, 3, 4, 5, 6, 0]

export function getWeeklyRepeatPreview(rule: WeeklyRepeatRule, startTime: number, en = false) {
  if (!Number.isFinite(startTime)) return { error: en ? 'Set a valid start time.' : '请设置有效开始时间' }
  if (!Number.isInteger(rule.intervalWeeks) || rule.intervalWeeks < 1 || rule.intervalWeeks > 12) {
    return { error: en ? 'Interval must be 1–12 weeks.' : '重复间隔须为 1–12 周的整数' }
  }
  if (!Number.isInteger(rule.weekCount) || rule.weekCount < 1 || rule.weekCount > 52) {
    return { error: en ? 'Duration must be 1–52 weeks.' : '重复范围须为 1–52 周的整数' }
  }
  if (!rule.weekdays.length || new Set(rule.weekdays).size !== rule.weekdays.length || rule.weekdays.some(day => !Number.isInteger(day) || day < 0 || day > 6)) {
    return { error: en ? 'Select at least one weekday.' : '请至少选择一个星期几' }
  }
  const weekStart = getRecurrenceWeekStart(startTime)
  const end = new Date(weekStart)
  end.setDate(end.getDate() + rule.weekCount * 7 - 1)
  const start = new Date(startTime)
  let count = 0
  let first: number | undefined
  for (let week = 0; week < rule.weekCount; week += rule.intervalWeeks) {
    for (const weekday of WEEKDAYS.filter(day => rule.weekdays.includes(day))) {
      const date = new Date(weekStart)
      date.setDate(date.getDate() + week * 7 + (weekday + 6) % 7)
      date.setHours(start.getHours(), start.getMinutes(), start.getSeconds(), start.getMilliseconds())
      if (date.getTime() >= startTime) {
        first ??= date.getTime()
        count++
      }
    }
  }
  if (count === 0) return { error: en ? 'No matching dates in this range. Extend the duration.' : '此范围内没有匹配日期，请增加重复周数' }
  if (count > 366) return { error: en ? 'A series can contain at most 366 events.' : '一个系列最多创建 366 次事件' }
  return { count, first, weekStart, end: end.getTime() }
}

