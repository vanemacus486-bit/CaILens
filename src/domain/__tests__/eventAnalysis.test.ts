import { describe, expect, it } from 'vitest'
import type { CalendarEvent } from '../event'
import { analyzeEvent, computeSleepAssociation, groupEventsByTitle, normalizeEventTitle } from '../eventAnalysis'

function event(id: string, title: string, day: number, hour: number, minutes = 60): CalendarEvent {
  const startTime = new Date(2026, 6, 1 + day, hour).getTime()
  return {
    id,
    title,
    startTime,
    endTime: startTime + minutes * 60_000,
    color: 'sky',
    categoryId: 'sky',
    createdAt: startTime,
    updatedAt: startTime,
  }
}

describe('event analysis', () => {
  it('normalizes only whitespace and case', () => {
    expect(normalizeEventTitle('  Morning   READ  ')).toBe('morning read')
    expect(normalizeEventTitle('晨间阅读')).not.toBe(normalizeEventTitle('阅读'))
  })

  it('groups exact normalized titles and chooses the most common display variant', () => {
    const groups = groupEventsByTitle([
      event('1', 'Morning Read', 0, 8),
      event('2', ' morning read ', 1, 9),
      event('3', 'Reading', 2, 8),
    ])
    expect(groups).toHaveLength(2)
    expect(groups.find((group) => group.key === 'morning read')?.count).toBe(2)
  })

  it('computes event duration and calendar distributions', () => {
    const analysis = analyzeEvent([
      event('1', '晨间阅读', 0, 8, 30),
      event('2', '晨间阅读', 1, 8, 60),
      event('3', '晨间阅读', 2, 9, 120),
    ], '晨间阅读')
    expect(analysis?.count).toBe(3)
    expect(analysis?.totalMinutes).toBe(210)
    expect(analysis?.medianMinutes).toBe(60)
    expect(analysis?.hourly[8].count).toBe(2)
    expect(analysis?.durations.map((bucket) => bucket.count)).toEqual([0, 1, 1, 1])
  })

  it('uses each record’s share in title totals, median and distributions', () => {
    const first = event('1', 'Read', 0, 8, 31)
    const second = event('2', ' read ', 1, 8, 60)
    const events = [
      first,
      second,
      event('3', 'Meeting', 0, 8, 31),
      { ...event('4', 'Deleted', 1, 8, 60), deletedAt: second.startTime },
    ]
    const groups = groupEventsByTitle(events)
    expect(groups.find(({ key }) => key === 'read')?.totalMinutes).toBe(75.5)
    expect(groups.find(({ key }) => key === 'meeting')?.totalMinutes).toBe(15.5)
    const analysis = analyzeEvent(events, 'READ')
    expect(analysis?.records).toEqual([second, first])
    expect(analysis?.totalMinutes).toBe(75.5)
    expect(analysis?.medianMinutes).toBe(37.75)
    expect(analysis?.hourly[8]).toMatchObject({ count: 2, totalMinutes: 75.5 })
    expect(analysis?.weekdays[new Date(first.startTime).getDay()]).toMatchObject({ count: 1, totalMinutes: 15.5 })
    expect(analysis?.durations.map(({ count, totalMinutes }) => [count, totalMinutes]))
      .toEqual([[1, 15.5], [0, 0], [1, 60], [0, 0]])
    expect(first.endTime - first.startTime).toBe(31 * 60_000)
  })

  it('uses actual sleep duration for the sleep association threshold', () => {
    const mainSleep = (id: string, day: number, hours: number): CalendarEvent => {
      const record = event(id, 'Sleep', day, 0, hours * 60)
      return {
        ...record,
        typedData: { type: 'sleep', sleepType: 'main', bedtime: record.startTime, wakeTime: record.endTime },
      }
    }
    const result = computeSleepAssociation([
      mainSleep('1', 0, 7),
      event('2', 'Read', 0, 6),
      mainSleep('3', 1, 6),
    ], 'read', 1)
    expect(result).toMatchObject({
      status: 'ready', restedDays: 1, shortSleepDays: 1,
      restedOccurrenceRate: 1, shortSleepOccurrenceRate: 0,
    })
  })

  it('reports insufficient sleep samples before producing a relationship', () => {
    const result = computeSleepAssociation([event('1', '晨间阅读', 0, 8)], '晨间阅读')
    expect(result.status).toBe('insufficient')
  })
})
