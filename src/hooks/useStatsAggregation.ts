import { useMemo } from 'react'
// Required: npm install date-fns
import {
  startOfDay,
  startOfWeek,
  startOfMonth,
  addDays,
  addWeeks,
  addMonths,
} from 'date-fns'
import { useEventStore } from '@/stores/eventStore'
import { allocateTime } from '@/domain/timeShares'
import type { CategoryId } from '@/domain/category'
import type { CalendarEvent } from '@/domain/event'

export type Granularity = 'day' | 'week' | 'month'

const HOUR_MS = 3_600_000

export interface Bucket {
  start: Date
  end: Date
  byCategory: Record<CategoryId, number>
  byHourSlot: number[][]
  total: number
}

export interface StatsAggregationResult {
  current: Bucket
  history: Bucket[]
  previous: Bucket | null
}

function emptyByCategory(): Record<CategoryId, number> {
  return { accent: 0, sage: 0, sand: 0, sky: 0, rose: 0, stone: 0 }
}

function emptyByHourSlot(): number[][] {
  return Array.from({ length: 7 }, () => Array(24).fill(0))
}

function splitByHour(events: readonly CalendarEvent[], rangeStart: number, rangeEnd: number) {
  const slices: { event: CalendarEvent; startTime: number; endTime: number; weekday: number; hour: number }[] = []
  for (const event of events) {
    if (event.deletedAt) continue
    const end = Math.min(event.endTime, rangeEnd)
    let start = Math.max(event.startTime, rangeStart)
    while (start < end) {
      const date = new Date(start)
      const elapsedInHour = date.getMinutes() * 60_000 + date.getSeconds() * 1000 + date.getMilliseconds()
      const next = Math.min(end, start + HOUR_MS - elapsedInHour)
      slices.push({
        event,
        startTime: start,
        endTime: next,
        weekday: (date.getDay() + 6) % 7,
        hour: date.getHours(),
      })
      start = next
    }
  }
  return slices
}

function getBucketRange(
  anchor: Date,
  granularity: Granularity,
): [number, number] {
  switch (granularity) {
    case 'day': {
      const start = startOfDay(anchor)
      return [start.getTime(), addDays(start, 1).getTime()]
    }
    case 'week': {
      const start = startOfWeek(anchor, { weekStartsOn: 1 })
      return [start.getTime(), addDays(start, 7).getTime()]
    }
    case 'month': {
      const start = startOfMonth(anchor)
      return [start.getTime(), addMonths(start, 1).getTime()]
    }
  }
}

export function computeBucket(
  events: readonly CalendarEvent[],
  rangeStart: number,
  rangeEnd: number,
  titleFilter?: string,
): Bucket {
  const slices = splitByHour(events, rangeStart, rangeEnd)
  const shares = allocateTime(slices)
  const title = titleFilter?.toLowerCase()
  const byCategory = emptyByCategory()
  const byHourSlot = emptyByHourSlot()
  let total = 0
  slices.forEach(({ event, weekday, hour }, index) => {
    if (title && event.title.toLowerCase() !== title) return
    const hours = shares[index] / HOUR_MS
    byCategory[event.categoryId] = (Object.hasOwn(byCategory, event.categoryId) ? byCategory[event.categoryId] : 0) + hours
    byHourSlot[weekday][hour] += hours
    total += hours
  })

  return {
    start: new Date(rangeStart),
    end: new Date(rangeEnd),
    byCategory,
    byHourSlot,
    total,
  }
}

function shiftAnchor(anchor: Date, granularity: Granularity, offset: number): Date {
  switch (granularity) {
    case 'day':     return addDays(anchor, offset)
    case 'week':    return addWeeks(anchor, offset)
    case 'month':   return addMonths(anchor, offset)
  }
}

function computeHistory(
  events: readonly CalendarEvent[],
  anchorDate: Date,
  granularity: Granularity,
  lookbackBuckets: number,
  titleFilter?: string,
): Bucket[] {
  const buckets: Bucket[] = []
  for (let i = lookbackBuckets - 1; i >= 0; i--) {
    const anchor = shiftAnchor(anchorDate, granularity, -i)
    const [start, end] = getBucketRange(anchor, granularity)
    buckets.push(computeBucket(events, start, end, titleFilter))
  }
  return buckets.sort((a, b) => a.start.getTime() - b.start.getTime())
}

export function useStatsAggregation(opts: {
  granularity: Granularity
  anchorDate: Date
  lookbackBuckets?: number
}): StatsAggregationResult {
  const { granularity, anchorDate, lookbackBuckets = 1 } = opts
  const rangeEvents = useEventStore((s) => s.rangeEvents)
  const anchorMs = anchorDate.getTime()

  return useMemo(() => {
    const history = computeHistory(rangeEvents, anchorDate, granularity, lookbackBuckets)
    return {
      current: history[history.length - 1],
      history,
      previous: history.length >= 2 ? history[history.length - 2] : null,
    }
  // anchorMs is the stable dep; anchorDate object reference may change
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [rangeEvents, anchorMs, granularity, lookbackBuckets])
}

/**
 * useTitleStatsAggregation — useStatsAggregation 的变体，增加标题过滤。
 * 当 titleFilter 为空时返回空数据（而非全部事件）。
 */
export function useTitleStatsAggregation(opts: {
  granularity: Granularity
  anchorDate: Date
  lookbackBuckets?: number
  titleFilter: string
}): StatsAggregationResult {
  const { granularity, anchorDate, lookbackBuckets = 1, titleFilter } = opts
  const rangeEvents = useEventStore((s) => s.rangeEvents)
  const anchorMs = anchorDate.getTime()

  return useMemo(() => {
    if (!titleFilter.trim()) {
      const empty = emptyByCategory()
      const emptyBucket: Bucket = {
        start: anchorDate,
        end: anchorDate,
        byCategory: empty,
        byHourSlot: emptyByHourSlot(),
        total: 0,
      }
      return { current: emptyBucket, history: [], previous: null }
    }

    const history = computeHistory(rangeEvents, anchorDate, granularity, lookbackBuckets, titleFilter)
    return {
      current: history[history.length - 1],
      history,
      previous: history.length >= 2 ? history[history.length - 2] : null,
    }
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [rangeEvents, anchorMs, granularity, lookbackBuckets, titleFilter])
}
