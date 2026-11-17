import { describe, expect, it } from 'vitest'
import type { CreateEventInput, WeeklyRepeatRule } from '../event'
import { buildWeeklyEventInputs, getRecurrenceWeekStart } from '../eventRecurrence'

const time = (day: number, hour = 9, month = 0) => new Date(2027, month, day, hour, 15, 30, 123).getTime()
const input: CreateEventInput = {
  title: '课程', startTime: time(4), endTime: time(4, 10), color: 'sky', categoryId: 'sky',
}
const rule: WeeklyRepeatRule = { frequency: 'weekly', intervalWeeks: 1, weekdays: [1, 3], weekCount: 3 }
const build = (overrides: Partial<WeeklyRepeatRule> = {}, data = input) =>
  buildWeeklyEventInputs(data, { ...rule, ...overrides }, 'series')

describe('weekly event recurrence', () => {
  it('generates only selected weekdays, sorted and deduplicated, without mutating input', () => {
    const data = { ...input, repeat: rule }
    const before = structuredClone(data)
    const events = build({ weekdays: [3, 1, 3] }, data)
    expect(events.map((event) => new Date(event.startTime).getDate())).toEqual([4, 6, 11, 13, 18, 20])
    expect(events).toHaveLength(6)
    expect(data).toEqual(before)
    expect(events.every((event) => !('repeat' in event))).toBe(true)
    for (const event of events) {
      expect(event.recurrence).toEqual({ ...rule, seriesId: 'series', occurrenceStartTime: event.startTime })
    }
  })

  it('uses calendar week intervals inside the covered natural weeks', () => {
    expect(build({ intervalWeeks: 2, weekCount: 4, weekdays: [1] })
      .map((event) => new Date(event.startTime).getDate())).toEqual([4, 18])
  })

  it('never generates earlier than the starting date and includes Sunday explicitly', () => {
    const events = build({ weekdays: [0, 1, 3], weekCount: 1 }, {
      ...input, startTime: time(6), endTime: time(6, 10),
    })
    expect(events.map((event) => new Date(event.startTime).getDate())).toEqual([6, 10])
    expect(() => build({ weekdays: [1], weekCount: 1 }, {
      ...input, startTime: time(6), endTime: time(6, 10),
    })).toThrow('at least one')
  })

  it('uses Monday midnight including Sunday and year boundaries', () => {
    expect(getRecurrenceWeekStart(time(10))).toBe(new Date(2027, 0, 4).getTime())
    expect(getRecurrenceWeekStart(time(11))).toBe(new Date(2027, 0, 11).getTime())
    expect(getRecurrenceWeekStart(new Date(2027, 0, 1, 23).getTime()))
      .toBe(new Date(2026, 11, 28).getTime())
  })

  it('preserves local start/end clocks and calendar day offset across months', () => {
    const events = build({ weekdays: [0], weekCount: 3 }, {
      ...input, startTime: time(31, 23), endTime: time(2, 2, 1),
    })
    for (const event of events) {
      const start = new Date(event.startTime)
      const end = new Date(event.endTime)
      expect([start.getHours(), start.getMinutes(), start.getSeconds(), start.getMilliseconds()])
        .toEqual([23, 15, 30, 123])
      expect([end.getHours(), end.getMinutes(), end.getSeconds(), end.getMilliseconds()])
        .toEqual([2, 15, 30, 123])
      const expected = new Date(start)
      expected.setDate(expected.getDate() + 2)
      expect(end.toDateString()).toBe(expected.toDateString())
    }
  })

  it('keeps local clocks across both DST transitions when run in America/New_York', () => {
    for (const [month, day] of [[2, 7], [9, 31]]) {
      const start = new Date(2027, month, day, 9).getTime()
      const end = new Date(2027, month, day, 10).getTime()
      const events = build({ weekdays: [0], weekCount: 3 }, { ...input, startTime: start, endTime: end })
      expect(events.map((event) => new Date(event.startTime).getHours())).toEqual([9, 9, 9])
      expect(events.map((event) => new Date(event.endTime).getHours())).toEqual([10, 10, 10])
      const offsets = events.map((event) => new Date(event.startTime).getTimezoneOffset())
      if (new Intl.DateTimeFormat().resolvedOptions().timeZone === 'America/New_York') {
        expect(new Set(offsets).size).toBe(2)
        expect(events[1].startTime - events[0].startTime).not.toBe(7 * 86_400_000)
      }
    }
  })

  it('preserves overnight wall clocks across daylight saving weekends', () => {
    for (const [month, day] of [[2, 6], [9, 30]]) {
      const events = build({ weekdays: [6], weekCount: 3 }, {
        ...input,
        startTime: new Date(2027, month, day, 23, 45).getTime(),
        endTime: new Date(2027, month, day + 1, 4, 15).getTime(),
      })
      for (const event of events) {
        const start = new Date(event.startTime)
        const end = new Date(event.endTime)
        expect([start.getHours(), start.getMinutes()]).toEqual([23, 45])
        expect([end.getHours(), end.getMinutes()]).toEqual([4, 15])
        const nextDay = new Date(start)
        nextDay.setDate(nextDay.getDate() + 1)
        expect(end.toDateString()).toBe(nextDay.toDateString())
      }
      if (new Intl.DateTimeFormat().resolvedOptions().timeZone === 'America/New_York') {
        expect(events[1].endTime - events[1].startTime).not.toBe(events[0].endTime - events[0].startTime)
      }
    }
  })

  it('caps coverage at 52 weeks and produces at most 366 events', () => {
    expect(build({ weekdays: [0, 1, 2, 3, 4, 5, 6], weekCount: 52 })).toHaveLength(364)
  })

  it.each([
    { intervalWeeks: 0 }, { intervalWeeks: -1 }, { intervalWeeks: 1.5 }, { intervalWeeks: Infinity },
    { weekCount: 0 }, { weekCount: 53 }, { weekCount: 1.5 }, { weekCount: NaN },
    { weekdays: [] }, { weekdays: [-1] }, { weekdays: [7] }, { weekdays: [1.5] }, { weekdays: [NaN] },
  ])('rejects invalid rules %j', (invalid) => {
    expect(() => build(invalid)).toThrow('Invalid weekly repeat rule')
  })

  it.each([NaN, Infinity, -Infinity, 8.64e15 + 1])('rejects invalid timestamps %s', (timestamp) => {
    expect(() => getRecurrenceWeekStart(timestamp)).toThrow()
    expect(() => build({}, { ...input, startTime: timestamp })).toThrow()
    expect(() => build({}, { ...input, endTime: timestamp })).toThrow()
  })

  it('rejects nonpositive duration, empty series IDs and date overflow', () => {
    expect(() => build({}, { ...input, endTime: input.startTime })).toThrow()
    expect(() => build({}, { ...input, endTime: input.startTime - 1 })).toThrow()
    expect(() => buildWeeklyEventInputs(input, rule, ' ')).toThrow('seriesId')
    expect(() => build({ weekdays: [0, 1, 2, 3, 4, 5, 6] }, {
      ...input, startTime: 8.64e15 - 86_400_000, endTime: 8.64e15,
    })).toThrow()
  })
})
