import { describe, it, expect } from 'vitest'
import { layoutDayEvents, layoutDaySegments } from '../layout'
import type { CalendarEvent } from '../event'
import type { EventSegment } from '../eventSegment'

// Reference days
const DAY   = new Date(2026, 3, 20) // Monday
const DAY2  = new Date(2026, 3, 21) // Tuesday

function ts(h: number, m = 0): number {
  return new Date(2026, 3, 20, h, m, 0, 0).getTime()
}

function tsDay2(h: number, m = 0): number {
  return new Date(2026, 3, 21, h, m, 0, 0).getTime()
}

function makeEvent(id: string, startH: number, endH: number, startM = 0, endM = 0): CalendarEvent {
  return {
    id,
    title: id,
    startTime: ts(startH, startM),
    endTime:   ts(endH,   endM),
    color:     'accent',
    categoryId: 'accent',
    createdAt: 0,
    updatedAt: 0,
  }
}

function makeCrossDayEvent(id: string, startH: number, endDay2H: number, startM = 0, endM = 0): CalendarEvent {
  return {
    id,
    title: id,
    startTime: ts(startH, startM),
    endTime:   tsDay2(endDay2H, endM),
    color:     'accent',
    categoryId: 'accent',
    createdAt: 0,
    updatedAt: 0,
  }
}

// ── empty / single event ──────────────────────────────────

describe('empty input', () => {
  it('returns an empty array when no events are given', () => {
    expect(layoutDayEvents([], DAY)).toHaveLength(0)
  })
})

describe('day recall points', () => {
  it('renders midnight once and keeps simultaneous activities visible without adding duration', () => {
    const wake = makeEvent('wake', 0, 0)
    const run = makeEvent('run', 0, 1)
    for (const pair of [[wake, run], [run, wake]]) {
      const result = layoutDayEvents(pair, DAY)
      expect(result.map(x => x.totalColumns)).toEqual([2, 2])
      expect(result.map(x => x.columnIndex)).toEqual([0, 1])
      expect(result.find(x => x.event.id === 'wake')).toMatchObject({ rowStart: 1, rowEnd: 2, event: { endTime: ts(0) } })
    }
    expect(layoutDayEvents([wake], new Date(2026, 3, 19))).toEqual([])
  })
})

describe('single event', () => {
  it('assigns rowStart and rowEnd correctly for an 8:00-9:00 event', () => {
    const result = layoutDayEvents([makeEvent('a', 8, 9)], DAY)
    expect(result).toHaveLength(1)
    const { rowStart, rowEnd } = result[0]
    // slot 0 = 0:00-0:15 → rowStart 1; 8:00 = slot 32 → rowStart 33
    expect(rowStart).toBe(33)
    // 9:00 = slot 36 → rowEnd 37
    expect(rowEnd).toBe(37)
  })

  it('assigns columnIndex=0 and totalColumns=1 for a lone event', () => {
    const result = layoutDayEvents([makeEvent('a', 8, 9)], DAY)
    expect(result[0].columnIndex).toBe(0)
    expect(result[0].totalColumns).toBe(1)
  })

  it('sets startsBeforeDay and endsAfterDay to false for a same-day event', () => {
    const result = layoutDayEvents([makeEvent('a', 8, 9)], DAY)
    expect(result[0].startsBeforeDay).toBe(false)
    expect(result[0].endsAfterDay).toBe(false)
  })

  it('guarantees at least 1 slot (rowEnd > rowStart) for a short event', () => {
    // 15-minute event
    const event: CalendarEvent = {
      id: 'short', title: 'short',
      startTime: ts(8, 0), endTime: ts(8, 15),
      color: 'accent', categoryId: 'accent', createdAt: 0, updatedAt: 0,
    }
    const result = layoutDayEvents([event], DAY)
    expect(result[0].rowEnd).toBeGreaterThan(result[0].rowStart)
  })

  it('two adjacent 15-minute events do not overlap', () => {
    // A: 9:00-9:15, B: 9:15-9:30 — half-open, each fits in its own 15min slot
    const a = makeEvent('a', 9, 9, 0, 15)
    const b = makeEvent('b', 9, 9, 15, 30)
    const result = layoutDayEvents([a, b], DAY)
    expect(result).toHaveLength(2)
    expect(result[0].columnIndex).toBe(0)
    expect(result[1].columnIndex).toBe(0)
    expect(result[0].totalColumns).toBe(1)
    expect(result[1].totalColumns).toBe(1)
  })
})

// ── non-overlapping events ────────────────────────────────

describe('non-overlapping events', () => {
  it('places two events in columnIndex=0 each with totalColumns=1', () => {
    const result = layoutDayEvents(
      [makeEvent('a', 8, 9), makeEvent('b', 10, 11)],
      DAY,
    )
    expect(result).toHaveLength(2)
    expect(result[0].columnIndex).toBe(0)
    expect(result[0].totalColumns).toBe(1)
    expect(result[1].columnIndex).toBe(0)
    expect(result[1].totalColumns).toBe(1)
  })

  it('events touching at a boundary do not count as overlapping', () => {
    // a ends at 9:00, b starts at 9:00 — half-open, no overlap
    const result = layoutDayEvents(
      [makeEvent('a', 8, 9), makeEvent('b', 9, 10)],
      DAY,
    )
    expect(result[0].columnIndex).toBe(0)
    expect(result[1].columnIndex).toBe(0)
    expect(result[0].totalColumns).toBe(1)
    expect(result[1].totalColumns).toBe(1)
  })
})

// ── overlapping events ────────────────────────────────────

describe('two overlapping events', () => {
  it('places them in columns 0 and 1 with totalColumns=2', () => {
    const result = layoutDayEvents(
      [makeEvent('a', 8, 10), makeEvent('b', 9, 11)],
      DAY,
    )
    const a = result.find((r) => r.event.id === 'a')!
    const b = result.find((r) => r.event.id === 'b')!
    expect(a.columnIndex).toBe(0)
    expect(b.columnIndex).toBe(1)
    expect(a.totalColumns).toBe(2)
    expect(b.totalColumns).toBe(2)
  })
})

describe('three overlapping events', () => {
  it('places them in columns 0, 1, 2 with totalColumns=3', () => {
    const result = layoutDayEvents(
      [makeEvent('a', 8, 11), makeEvent('b', 9, 11), makeEvent('c', 10, 11)],
      DAY,
    )
    const cols = result.map((r) => r.columnIndex).sort()
    expect(cols).toEqual([0, 1, 2])
    for (const r of result) expect(r.totalColumns).toBe(3)
  })
})

describe('partially overlapping chain (A-B overlap, B-C overlap, A-C do not)', () => {
  it('assigns independent totalColumns to A and C', () => {
    // A: 8-9, B: 8:30-9:30, C: 9-10
    // A overlaps B. B overlaps C. A and C do NOT overlap (A ends at 9, C starts at 9).
    const result = layoutDayEvents(
      [makeEvent('a', 8, 9), makeEvent('b', 8, 10, 30), makeEvent('c', 9, 10)],
      DAY,
    )
    const a = result.find((r) => r.event.id === 'a')!
    const b = result.find((r) => r.event.id === 'b')!
    const c = result.find((r) => r.event.id === 'c')!

    // A and B overlap → both have totalColumns=2
    expect(a.totalColumns).toBe(2)
    expect(b.totalColumns).toBe(2)
    // C only directly overlaps B → C gets totalColumns=2 (sharing B's column)
    // or totalColumns=1 if C reclaims A's now-free column.
    // The greedy algorithm places C in column 0 (reusing A's freed column).
    expect(c.columnIndex).toBe(0)
  })
})

// ── row calculation ───────────────────────────────────────

describe('row calculation', () => {
  it('midnight start: 0:00 → rowStart=1', () => {
    const result = layoutDayEvents([makeEvent('a', 0, 1)], DAY)
    expect(result[0].rowStart).toBe(1)
  })

  it('11:30 start → rowStart=47 (slot 46 + 1)', () => {
    // 11:30 = 690 minutes / 15 = 46 → rowStart 47
    const event: CalendarEvent = {
      id: 'x', title: 'x',
      startTime: ts(11, 30), endTime: ts(12, 30),
      color: 'accent', categoryId: 'accent', createdAt: 0, updatedAt: 0,
    }
    const result = layoutDayEvents([event], DAY)
    expect(result[0].rowStart).toBe(47)
  })

  it('event ending at 23:30 has rowEnd within grid bounds', () => {
    const result = layoutDayEvents([makeEvent('a', 22, 23, 0, 30)], DAY)
    expect(result[0].rowEnd).toBeLessThanOrEqual(97)
  })
})

// ── events outside the day are filtered out ───────────────

describe('day filtering', () => {
  it('excludes events completely outside the requested day', () => {
    const other: CalendarEvent = {
      id: 'other', title: 'other',
      startTime: new Date(2026, 3, 21, 8, 0).getTime(),
      endTime:   new Date(2026, 3, 21, 9, 0).getTime(),
      color: 'accent', categoryId: 'accent', createdAt: 0, updatedAt: 0,
    }
    expect(layoutDayEvents([other], DAY)).toHaveLength(0)
  })
})

// ── result order ──────────────────────────────────────────

describe('result ordering', () => {
  it('returns events sorted by startTime ascending', () => {
    const result = layoutDayEvents(
      [makeEvent('b', 10, 11), makeEvent('a', 8, 9)],
      DAY,
    )
    expect(result[0].event.id).toBe('a')
    expect(result[1].event.id).toBe('b')
  })
})

// ── cross-day events ────────────────────────────────────────

describe('cross-day events', () => {
  it('include events that overlap the requested day', () => {
    // Event from Mon 23:00 to Tue 07:00 — should appear on Monday
    const result = layoutDayEvents([makeCrossDayEvent('sleep', 23, 7)], DAY)
    expect(result).toHaveLength(1)
    expect(result[0].event.id).toBe('sleep')
  })

  it('set startsBeforeDay=false and endsAfterDay=true on day 1 of a cross-day event', () => {
    // Mon 23:00 – Tue 07:00, viewed on Monday
    const result = layoutDayEvents([makeCrossDayEvent('sleep', 23, 7)], DAY)
    expect(result[0].startsBeforeDay).toBe(false)
    expect(result[0].endsAfterDay).toBe(true)
  })

  it('set startsBeforeDay=true and endsAfterDay=false on day 2 of a cross-day event', () => {
    // Mon 23:00 – Tue 07:00, viewed on Tuesday
    const result = layoutDayEvents([makeCrossDayEvent('sleep', 23, 7)], DAY2)
    expect(result[0].startsBeforeDay).toBe(true)
    expect(result[0].endsAfterDay).toBe(false)
  })

  it('clamp rowStart to 1 for event that started on a previous day', () => {
    // Mon 23:00 – Tue 07:00, viewed on Tuesday: starts at 00:00 → rowStart=1
    const result = layoutDayEvents([makeCrossDayEvent('sleep', 23, 7)], DAY2)
    expect(result[0].rowStart).toBe(1)
  })

  it('clamp rowEnd past slot 96 for event continuing to next day', () => {
    // Mon 23:00 – Tue 07:00, viewed on Monday: ends at 24:00 → rowEnd should be 97
    const result = layoutDayEvents([makeCrossDayEvent('sleep', 23, 7)], DAY)
    // 23:00 = 1380 min / 15 = 92 → rowStart 93. 24:00 = 1440 min / 15 = 96 → rowEnd 97.
    expect(result[0].rowStart).toBe(93)
    expect(result[0].rowEnd).toBe(97)
  })
})

// ── Segment-based layout ───────────────────────────────────

function makeSeg(
  eventId: string,
  dayIndex: number,
  startHour: number,
  endHour: number,
  overrides: Partial<EventSegment> = {},
): EventSegment {
  return {
    eventId,
    segmentStart: new Date(2026, 3, 20 + dayIndex, startHour, 0, 0, 0).getTime(),
    segmentEnd:   new Date(2026, 3, 20 + dayIndex, endHour,   0, 0, 0).getTime(),
    dayIndex,
    isFirstSegment: true,
    isLastSegment:  true,
    ...overrides,
  }
}

function makeEventMap(events: CalendarEvent[]): Map<string, CalendarEvent> {
  return new Map(events.map((e) => [e.id, e]))
}

describe('layoutDaySegments', () => {
  it('returns empty array for no segments', () => {
    expect(layoutDaySegments([], new Map())).toHaveLength(0)
  })

  it('positions a single segment at column 0 with totalColumns=1', () => {
    const seg = makeSeg('a', 0, 8, 9)
    const eventMap = makeEventMap([makeEvent('a', 8, 9)])
    const result = layoutDaySegments([seg], eventMap)
    expect(result).toHaveLength(1)
    expect(result[0].columnIndex).toBe(0)
    expect(result[0].totalColumns).toBe(1)
    expect(result[0].event.id).toBe('a')
    expect(result[0].segment).toBe(seg)
  })

  it('places non-overlapping segments both in column 0', () => {
    const segA = makeSeg('a', 0, 8, 9)
    const segB = makeSeg('b', 0, 10, 11)
    const eventMap = makeEventMap([makeEvent('a', 8, 9), makeEvent('b', 10, 11)])
    const result = layoutDaySegments([segA, segB], eventMap)
    expect(result[0].columnIndex).toBe(0)
    expect(result[1].columnIndex).toBe(0)
    expect(result[0].totalColumns).toBe(1)
    expect(result[1].totalColumns).toBe(1)
  })

  it('places overlapping segments in separate columns', () => {
    const segA = makeSeg('a', 0, 8, 10)
    const segB = makeSeg('b', 0, 9, 11)
    const eventMap = makeEventMap([makeEvent('a', 8, 10), makeEvent('b', 9, 11)])
    const result = layoutDaySegments([segA, segB], eventMap)
    const a = result.find((r) => r.event.id === 'a')!
    const b = result.find((r) => r.event.id === 'b')!
    expect(a.columnIndex).toBe(0)
    expect(b.columnIndex).toBe(1)
    expect(a.totalColumns).toBe(2)
    expect(b.totalColumns).toBe(2)
  })

  it('filters out segments whose eventId is missing from the event map', () => {
    const seg = makeSeg('ghost', 0, 8, 9)
    const result = layoutDaySegments([seg], new Map())
    expect(result).toHaveLength(0)
  })

  it('computes rowStart and rowEnd correctly', () => {
    const seg = makeSeg('a', 0, 8, 9)
    const eventMap = makeEventMap([makeEvent('a', 8, 9)])
    const result = layoutDaySegments([seg], eventMap)
    // 8:00 = 480 min / 15 = 32 → rowStart 33
    expect(result[0].rowStart).toBe(33)
    // 9:00 = 540 min / 15 = 36 → rowEnd 37
    expect(result[0].rowEnd).toBe(37)
  })

  it('sorts segments by segmentStart', () => {
    const segB = makeSeg('b', 0, 10, 11)
    const segA = makeSeg('a', 0, 8, 9)
    const eventMap = makeEventMap([makeEvent('a', 8, 9), makeEvent('b', 10, 11)])
    const result = layoutDaySegments([segB, segA], eventMap)
    expect(result[0].event.id).toBe('a')
    expect(result[1].event.id).toBe('b')
  })
})
