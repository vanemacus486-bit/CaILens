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
import { mergeIntervals } from '@/domain/stats'
import type { CategoryId } from '@/domain/category'
import type { CalendarEvent } from '@/domain/event'

export type Granularity = 'day' | 'week' | 'month'

const CATEGORY_IDS: CategoryId[] = ['accent', 'sage', 'sand', 'sky', 'rose', 'stone']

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

function sumMerged(intervals: Array<[number, number]>): number {
  return intervals.reduce((acc, [s, e]) => acc + (e - s), 0)
}

function clipEvent(
  event: CalendarEvent,
  rangeStart: number,
  rangeEnd: number,
): CalendarEvent | null {
  const start = Math.max(event.startTime, rangeStart)
  const end = Math.min(event.endTime, rangeEnd)
  return end > start ? { ...event, startTime: start, endTime: end } : null
}

function computeByCategory(clipped: CalendarEvent[]): Record<CategoryId, number> {
  const result = emptyByCategory()
  if (clipped.length === 0) return result

  for (const catId of new Set([...CATEGORY_IDS, ...clipped.map((e) => e.categoryId)])) {
    const intervals: Array<[number, number]> = clipped
      .filter((e) => e.categoryId === catId)
      .map((e) => [e.startTime, e.endTime])
    if (intervals.length === 0) continue
    result[catId] = sumMerged(mergeIntervals(intervals)) / 3_600_000
  }

  return result
}

function computeByHourSlot(clipped: CalendarEvent[]): number[][] {
  const grid = emptyByHourSlot()

  for (const event of clipped) {
    const startMs = event.startTime
    const endMs = event.endTime
    const startDate = new Date(startMs)

    let cursor = new Date(
      startDate.getFullYear(),
      startDate.getMonth(),
      startDate.getDate(),
      startDate.getHours(),
    )

    while (cursor.getTime() < endMs) {
      const nextHour = new Date(cursor.getTime() + 3_600_000)
      const overlapStart = Math.max(startMs, cursor.getTime())
      const overlapEnd = Math.min(endMs, nextHour.getTime())
      const overlapHours = Math.max(0, overlapEnd - overlapStart) / 3_600_000

      const dayOfWeek = (cursor.getDay() + 6) % 7
      const hour = cursor.getHours()

      grid[dayOfWeek][hour] += overlapHours
      cursor = nextHour
    }
  }

  return grid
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
  const rawFiltered = titleFilter
    ? events.filter((e) => e.title.toLowerCase() === titleFilter.toLowerCase())
    : events

  const clipped = rawFiltered
    .map((e) => clipEvent(e, rangeStart, rangeEnd))
    .filter((e): e is CalendarEvent => e !== null)

  const byCategory = computeByCategory(clipped)
  const byHourSlot = computeByHourSlot(clipped)

  const allIntervals: Array<[number, number]> = clipped.map((e) => [e.startTime, e.endTime])
  const totalMs = sumMerged(mergeIntervals(allIntervals))
  const total = totalMs / 3_600_000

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
