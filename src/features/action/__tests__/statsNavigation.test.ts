import { describe, expect, it } from 'vitest'
import { statsDateTarget, statsEventTarget, statsLogDate } from '../statsNavigation'
import type { CalendarEvent } from '@/domain/event'

describe('stats navigation', () => {
  it('opens a date log without inventing an event ID', () => {
    expect(statsDateTarget(new Date(2026, 0, 1), true)).toBe('/stats/log?date=2026-01-01')
  })
  it('falls back to the correct calendar week across a year boundary', () => {
    expect(statsDateTarget(new Date(2026, 0, 1), false)).toBe('/week?date=2026-01-01&week=2025-12-29&view=week')
  })
  it('only an explicit event supplies its encoded ID and actual starting week', () => {
    const event: CalendarEvent = { id: 'a & b', title: 'night', color: 'accent', categoryId: 'accent',
      startTime: new Date(2025, 11, 28, 23).getTime(), endTime: new Date(2025, 11, 29, 1).getTime(), createdAt: 0, updatedAt: 0 }
    expect(statsEventTarget(event)).toBe('/week?week=2025-12-22&view=week&openEvent=a+%26+b')
  })
  it('validates dates and preserves local midnight', () => {
    const fallback = new Date(2026, 10, 23, 12)
    for (const value of [null, '', 'bad', '2026-02-30', '2026-11-23T00:00Z']) {
      expect(statsLogDate(value, fallback)).toEqual(new Date(2026, 10, 23))
    }
    expect(statsLogDate('2024-02-29')).toEqual(new Date(2024, 1, 29))
  })
})
