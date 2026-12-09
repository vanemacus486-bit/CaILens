import type { CalendarEvent } from '@/domain/event'
import { formatISODate, getWeekStart, parseISODate } from '@/domain/time'

export const STATS_LOG_PATH = '/stats/log'

/** A date bucket is never an event. Only an explicit event selection carries an ID. */
export function statsDateTarget(date: Date, logAvailable: boolean): string {
  const params = new URLSearchParams({ date: formatISODate(date) })
  if (logAvailable) return `${STATS_LOG_PATH}?${params}`
  params.set('week', formatISODate(getWeekStart(date, 1)))
  params.set('view', 'week')
  return `/week?${params}`
}

export function statsEventTarget(event: CalendarEvent): string {
  const params = new URLSearchParams({
    week: formatISODate(getWeekStart(new Date(event.startTime), 1)),
    view: 'week',
    openEvent: event.id,
  })
  return `/week?${params}`
}

export function statsLogDate(value: string | null, fallback = new Date()): Date {
  if (value && /^\d{4}-\d{2}-\d{2}$/.test(value)) {
    const date = parseISODate(value)
    if (!Number.isNaN(date.getTime()) && formatISODate(date) === value) return date
  }
  return new Date(fallback.getFullYear(), fallback.getMonth(), fallback.getDate())
}
