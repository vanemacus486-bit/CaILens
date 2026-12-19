import { describe, expect, it } from 'vitest'
import type { CalendarEvent } from '../event'
import { customDurationRange, durationAxis, seasonAt, seasonRange, summarizeEventDuration } from '../eventDuration'

const time = (value: string) => +new Date(value)
function event(id: string, start: string, end: string, patch: Partial<CalendarEvent> = {}): CalendarEvent {
  return { id, title: '英语精读', startTime: time(start), endTime: time(end), categoryId: 'sky', color: 'sky', createdAt: 0, updatedAt: 0, ...patch }
}

describe('event duration', () => {
  it('uses local calendar boundaries and associates January and February with the previous winter', () => {
    expect(seasonAt(new Date(2024, 1, 29))).toEqual({ year: 2023, season: 3 })
    expect(seasonRange(2023, 3)).toEqual({ start: +new Date(2023, 11, 1), end: +new Date(2024, 2, 1) })
    expect(customDurationRange('2024-02-29', '2024-02-29')).toEqual({ start: +new Date(2024, 1, 29), end: +new Date(2024, 2, 1) })
    expect(customDurationRange('2024-03-01', '2024-02-29')).toBeNull()
  })

  it('clips both edges, excludes points and deleted records, and keeps same-name categories separate', () => {
    const range = customDurationRange('2026-09-01', '2026-09-10')!
    const events = [
      event('1', '2026-08-31T22:00', '2026-09-01T01:00'),
      event('2', '2026-09-01T20:00', '2026-09-01T21:00'),
      event('3', '2026-09-10T23:00', '2026-09-11T01:00'),
      event('4', '2026-09-04T20:00', '2026-09-04T20:00'),
      event('5', '2026-09-04T20:00', '2026-09-04T23:00', { deletedAt: 10 }),
      event('6', '2026-09-05T20:00', '2026-09-05T22:00', { categoryId: 'rose', color: 'rose' }),
      event('7', '2026-09-11T00:00', '2026-09-11T02:00'),
    ]
    const result = summarizeEventDuration(events, range)
    expect(result).toMatchObject([
      { categoryId: 'sky', milliseconds: 3 * 3600000, span: 10, days: 2 },
      { categoryId: 'rose', milliseconds: 2 * 3600000, span: 1, days: 1 },
    ])
    expect(result[0].entries.map(entry => entry.id)).toEqual(['1', '2', '3'])
    expect(result[0].entries[0].start).toBe(range.start)
    expect(result[0].entries[2].end).toBe(range.end)
  })

  it('counts occupied days once across overlapping records and excludes the ending midnight', () => {
    const range = customDurationRange('2026-09-01', '2026-09-08')!
    const result = summarizeEventDuration([
      event('1', '2026-09-01T22:00', '2026-09-04T00:00'),
      event('2', '2026-09-02T21:00', '2026-09-05T00:00'),
      event('3', '2026-09-08T00:00', '2026-09-08T01:00'),
    ], range)
    expect(result[0]).toMatchObject({ days: 5, span: 8 })
  })

  it('measures bar width against four equal divisions in the active unit', () => {
    expect(durationAxis(2265, 'time')).toEqual({ hours: true, max: 2400, ticks: [0, 10, 20, 30, 40] })
    expect(durationAxis(91, 'span')).toEqual({ hours: false, max: 100, ticks: [0, 25, 50, 75, 100] })
  })
})
