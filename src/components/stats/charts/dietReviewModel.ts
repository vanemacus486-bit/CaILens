import { addDays, addMonths, differenceInCalendarDays, startOfMonth, startOfWeek } from 'date-fns'
import type { CalendarEvent, MealOrder } from '@/domain/event'
import { isMealData } from '@/domain/event'
import { groupMealsByDay, type DailyMeal } from '@/domain/dietStats'
import { formatISODate } from '@/domain/time'

export type DietScope = 'week' | 'month'
export const DIET_ORDERS: MealOrder[] = ['breakfast', 'lunch', 'dinner', 'night_snack']
export const DIET_COLORS: Record<MealOrder, string> = {
  breakfast: 'accent', lunch: 'sage', dinner: 'sky', night_snack: 'rose',
}

export function dietReviewRange(anchor: Date, scope: DietScope) {
  const start = scope === 'month' ? startOfMonth(anchor) : startOfWeek(anchor, { weekStartsOn: 1 })
  const end = scope === 'month' ? addMonths(start, 1) : addDays(start, 7)
  return { start, end }
}

export function dietReviewDays(events: CalendarEvent[], anchor: Date, scope: DietScope) {
  const { start, end } = dietReviewRange(anchor, scope)
  const active = events.filter((event) => !event.deletedAt && event.typedData && isMealData(event.typedData))
  // Aggregate existing titles verbatim; a record can describe several foods.
  const grouped = groupMealsByDay(active, { start: start.getTime(), end: end.getTime() })
  const byDate = new Map(grouped.map((day) => [day.date, day.meals]))
  return Array.from({ length: differenceInCalendarDays(end, start) }, (_, index) => {
    const date = addDays(start, index)
    return {
      date,
      key: formatISODate(date),
      meals: [...(byDate.get(formatISODate(date)) ?? [])].sort((a, b) => a.startTime - b.startTime || a.eventId.localeCompare(b.eventId)),
    }
  })
}

export function dietFrequencyRows(days: ReturnType<typeof dietReviewDays>, scope: DietScope) {
  const firstDay = days[0]?.date
  if (!firstDay) return { columns: [], rows: [] }
  const base = startOfWeek(firstDay, { weekStartsOn: 1 })
  const columns = scope === 'week'
    ? days.map((day, index) => ({ key: index, start: day.date, end: day.date }))
    : Array.from({ length: Math.floor(differenceInCalendarDays(days[days.length - 1].date, base) / 7) + 1 }, (_, index) => {
      const start = addDays(base, index * 7)
      const end = addDays(start, 6)
      return { key: index, start: start < firstDay ? firstDay : start, end: end > days[days.length - 1].date ? days[days.length - 1].date : end }
    })
  const byTitle = new Map<string, { title: string; total: number; cells: DailyMeal[][] }>()
  days.forEach((day, dayIndex) => {
    const column = scope === 'week' ? dayIndex : Math.floor(differenceInCalendarDays(day.date, base) / 7)
    day.meals.forEach((meal) => {
      let row = byTitle.get(meal.title)
      if (!row) {
        row = { title: meal.title, total: 0, cells: columns.map(() => []) }
        byTitle.set(meal.title, row)
      }
      row.total += 1
      row.cells[column].push(meal)
    })
  })
  return { columns, rows: [...byTitle.values()].sort((a, b) => b.total - a.total || a.title.localeCompare(b.title, 'zh-CN')) }
}

/** Readable cards retain exact-time markers when nearby records need extra space. */
export function dietTimelineStartHour(days: ReturnType<typeof dietReviewDays>) {
  return days.flatMap((day) => day.meals).some((meal) => {
    const time = new Date(meal.startTime)
    return time.getHours() + time.getMinutes() / 60 < 6
  }) ? 0 : 6
}

export function dietTimelineLayout(days: ReturnType<typeof dietReviewDays>, pixelsPerHour = 30) {
  const all = days.flatMap((day) => day.meals)
  const hour = (meal: DailyMeal) => {
    const time = new Date(meal.startTime)
    return time.getHours() + time.getMinutes() / 60
  }
  const startHour = all.some((meal) => hour(meal) < 6) ? 0 : 6
  const cardHeight = Math.max(52, Math.min(64, Math.round(pixelsPerHour * 1.9)))
  let height = (24 - startHour) * pixelsPerHour + 8
  const columns = days.map((day) => {
    let lastBottom = -8
    return day.meals.map((meal) => {
      const actualTop = (hour(meal) - startHour) * pixelsPerHour + 8
      const top = Math.max(actualTop, lastBottom + 8)
      lastBottom = top + cardHeight
      height = Math.max(height, lastBottom + 12)
      return { meal, top, actualTop }
    })
  })
  return { startHour, pixelsPerHour, cardHeight, height, columns }
}
