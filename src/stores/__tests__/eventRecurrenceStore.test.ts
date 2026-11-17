import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { CalendarEvent, CreateEventInput, WeeklyRepeatRule } from '@/domain/event'

const mocks = vi.hoisted(() => ({
  create: vi.fn(),
  createRecurring: vi.fn(),
  getSeriesFromWeek: vi.fn(),
  deleteSeriesFromWeek: vi.fn(),
  restoreMany: vi.fn(),
  getByTimeRange: vi.fn(),
  getById: vi.fn(),
  getAll: vi.fn(),
  update: vi.fn(),
  delete: vi.fn(),
  restore: vi.fn(),
  broadcastWrite: vi.fn(),
}))

vi.mock('@/data/getRepositories', () => ({ getEventRepo: () => mocks }))
vi.mock('@/lib/crossWindowSync', () => ({ broadcastWrite: mocks.broadcastWrite }))
vi.mock('@/use-cases/classifyAndLearnKeyword', () => ({ tryLearnAndReclassify: vi.fn(async () => {}) }))

import { clearEventCache, useEventStore } from '../eventStore'
import { useCategoryStore } from '../categoryStore'
import { tryLearnAndReclassify } from '@/use-cases/classifyAndLearnKeyword'

const rule: WeeklyRepeatRule = { frequency: 'weekly', intervalWeeks: 1, weekdays: [1, 5], weekCount: 16 }
const input: CreateEventInput = {
  title: '高等数学', startTime: new Date(2026, 10, 16, 9).getTime(),
  endTime: new Date(2026, 10, 16, 10, 30).getTime(), color: 'accent', categoryId: 'accent',
}
function event(id: string, week = 0): CalendarEvent {
  const start = new Date(2026, 10, 16 + week * 7, 9).getTime()
  return {
    ...input, id, startTime: start, endTime: start + 90 * 60_000, createdAt: 1, updatedAt: 1,
    recurrence: { ...rule, seriesId: 'course-series', occurrenceStartTime: start },
  }
}

beforeEach(() => {
  vi.resetAllMocks()
  clearEventCache()
  mocks.getAll.mockResolvedValue([])
  useEventStore.setState({ events: [], rangeEvents: [], allEvents: [], isLoading: false, isFetching: false, loadError: null })
})

describe('recurring events in the store', () => {
  it('creates the complete series through both ordinary createEvent callers and updates all views', async () => {
    const created = [event('first'), event('second', 1), event('third', 2)]
    mocks.createRecurring.mockResolvedValueOnce(created)
    const returned = await useEventStore.getState().createEvent({ ...input, repeat: rule })
    expect(returned.id).toBe('first')
    expect(mocks.createRecurring).toHaveBeenCalledWith({ ...input, repeat: rule }, rule)
    expect(mocks.create).not.toHaveBeenCalled()
    for (const list of ['events', 'rangeEvents', 'allEvents'] as const) {
      expect(useEventStore.getState()[list]).toEqual(created)
    }
    expect(mocks.broadcastWrite).toHaveBeenCalledWith('events')
  })

  it('cancels all persisted matching instances while keeping earlier weeks and unrelated events', async () => {
    const earlier = event('earlier', -1)
    const monday = event('monday')
    const future = event('future', 1)
    const unrelated = { ...event('other'), recurrence: undefined }
    for (const list of ['events', 'rangeEvents', 'allEvents'] as const) {
      useEventStore.setState({ [list]: [earlier, monday, future, unrelated] })
    }
    mocks.deleteSeriesFromWeek.mockResolvedValueOnce([monday, future])
    const ids = await useEventStore.getState().cancelSeriesFromWeek('monday')
    expect(ids).toEqual(['monday', 'future'])
    expect(mocks.deleteSeriesFromWeek).toHaveBeenCalledWith('monday')
    for (const list of ['events', 'rangeEvents', 'allEvents'] as const) {
      expect(useEventStore.getState()[list]).toEqual([earlier, unrelated])
    }
  })

  it('gets the impact list from persistence, including instances outside the loaded week', async () => {
    const persisted = [event('monday'), event('outside-current-week', 15)]
    mocks.getSeriesFromWeek.mockResolvedValueOnce(persisted)
    expect(await useEventStore.getState().getSeriesFromWeek('monday')).toEqual(persisted)
  })

  it('restores every cancelled ID with no duplicates, preserving original identities', async () => {
    const earlier = event('earlier', -1)
    const first = event('first')
    const second = event('second', 1)
    useEventStore.setState({ events: [earlier, first], rangeEvents: [earlier], allEvents: [earlier] })
    mocks.restoreMany.mockResolvedValueOnce([first, second])
    await useEventStore.getState().restoreEvents(['first', 'second', 'first'])
    expect(mocks.restoreMany).toHaveBeenCalledWith(['first', 'second'])
    for (const list of ['events', 'rangeEvents', 'allEvents'] as const) {
      expect(useEventStore.getState()[list]).toEqual([earlier, first, second])
    }
  })

  it('does not report a failed cancellation as successful or remove visible events', async () => {
    const original = event('original')
    useEventStore.setState({ events: [original], rangeEvents: [original], allEvents: [original] })
    mocks.getAll.mockResolvedValueOnce([original])
    mocks.deleteSeriesFromWeek.mockRejectedValueOnce(new Error('disk unavailable'))
    await expect(useEventStore.getState().cancelSeriesFromWeek('original')).rejects.toThrow('disk unavailable')
    expect(useEventStore.getState().events).toEqual([original])
    expect(mocks.broadcastWrite).toHaveBeenCalledWith('events')
  })

  it('invalidates cached future weeks after cancellation', async () => {
    const future = event('future', 1)
    mocks.getByTimeRange.mockResolvedValueOnce([future])
    const week = new Date(2026, 10, 23)
    await useEventStore.getState().loadWeek(week)
    mocks.deleteSeriesFromWeek.mockResolvedValueOnce([future])
    await useEventStore.getState().cancelSeriesFromWeek('future')
    mocks.getByTimeRange.mockResolvedValueOnce([])
    await useEventStore.getState().loadWeek(week)
    expect(mocks.getByTimeRange).toHaveBeenCalledTimes(2)
    expect(useEventStore.getState().events).toEqual([])
  })

  it('does not let an older in-flight weekly load resurrect cancelled instances', async () => {
    const cancelled = event('cancelled')
    let finish!: (events: CalendarEvent[]) => void
    mocks.getByTimeRange.mockImplementationOnce(() => new Promise<CalendarEvent[]>((resolve) => { finish = resolve }))
    const pending = useEventStore.getState().loadWeek(new Date(2026, 10, 16))
    mocks.deleteSeriesFromWeek.mockResolvedValueOnce([cancelled])
    await useEventStore.getState().cancelSeriesFromWeek('cancelled')
    finish([cancelled])
    await pending
    expect(useEventStore.getState().events).toEqual([])
    expect(useEventStore.getState().isFetching).toBe(false)
  })

  it('does not let an older in-flight monthly load resurrect cancelled instances', async () => {
    const cancelled = event('cancelled')
    let finish!: (events: CalendarEvent[]) => void
    mocks.getByTimeRange.mockImplementationOnce(() => new Promise<CalendarEvent[]>((resolve) => { finish = resolve }))
    const pending = useEventStore.getState().loadRange(input.startTime, input.endTime)
    mocks.deleteSeriesFromWeek.mockResolvedValueOnce([cancelled])
    await useEventStore.getState().cancelSeriesFromWeek('cancelled')
    finish([cancelled])
    await pending
    expect(useEventStore.getState().rangeEvents).toEqual([])
  })

  it('does not turn a saved series into a failed save when optional keyword learning fails', async () => {
    const created = [event('first'), event('second', 1)]
    mocks.createRecurring.mockResolvedValueOnce(created)
    vi.mocked(tryLearnAndReclassify).mockRejectedValueOnce(new Error('category disk full'))
    const result = await useEventStore.getState().createEvent({ ...input, repeat: rule })
    expect(result.id).toBe('first')
    expect(useEventStore.getState().events).toEqual(created)
    expect(useCategoryStore.getState().error).toContain('事件已保存')
    expect(useCategoryStore.getState().error).toContain('category disk full')
    expect(mocks.createRecurring).toHaveBeenCalledTimes(1)
  })

  it('does not let an older all-events load resurrect cancelled instances', async () => {
    const cancelled = event('cancelled')
    let finish!: (events: CalendarEvent[]) => void
    mocks.getByTimeRange.mockImplementationOnce(() => new Promise<CalendarEvent[]>((resolve) => { finish = resolve }))
    const pending = useEventStore.getState().loadAllEvents()
    mocks.deleteSeriesFromWeek.mockResolvedValueOnce([cancelled])
    await useEventStore.getState().cancelSeriesFromWeek('cancelled')
    finish([cancelled])
    await pending
    expect(useEventStore.getState().allEvents).toEqual([])
  })

  it('refreshes all lists from persistence after a partially failed cancellation', async () => {
    const earlier = event('earlier', -1)
    const removed = event('removed')
    const remaining = event('remaining', 1)
    useEventStore.setState({ events: [earlier, removed, remaining], rangeEvents: [earlier, removed, remaining], allEvents: [earlier, removed, remaining] })
    mocks.getAll.mockResolvedValueOnce([earlier, remaining])
    mocks.deleteSeriesFromWeek.mockRejectedValueOnce(new Error('rollback failed for IDs: removed'))
    await expect(useEventStore.getState().cancelSeriesFromWeek('removed')).rejects.toThrow('rollback failed')
    expect(useEventStore.getState().allEvents).toEqual([earlier, remaining])
    expect(useEventStore.getState().events.some(e => e.id === 'removed')).toBe(false)
    expect(useEventStore.getState().rangeEvents.some(e => e.id === 'removed')).toBe(false)
  })

  it('does not let single-occurrence deletion be undone by a stale weekly read', async () => {
    const original = event('single')
    let finish!: (events: CalendarEvent[]) => void
    mocks.getByTimeRange.mockImplementationOnce(() => new Promise<CalendarEvent[]>((resolve) => { finish = resolve }))
    const pending = useEventStore.getState().loadWeek(new Date(2026, 10, 16))
    await useEventStore.getState().deleteEvent(original.id)
    finish([original])
    await pending
    expect(useEventStore.getState().events).toEqual([])
    expect(useEventStore.getState().isFetching).toBe(false)
  })

  it('does not let single-occurrence edits be overwritten by a stale read', async () => {
    const original = event('single')
    const edited = { ...original, title: '临时调课' }
    useEventStore.setState({ events: [original], rangeEvents: [original], allEvents: [original] })
    let finish!: (events: CalendarEvent[]) => void
    mocks.getByTimeRange.mockImplementationOnce(() => new Promise<CalendarEvent[]>((resolve) => { finish = resolve }))
    const pending = useEventStore.getState().loadWeek(new Date(2026, 10, 16))
    mocks.update.mockResolvedValueOnce(edited)
    await useEventStore.getState().updateEvent({ id: original.id, title: edited.title })
    finish([original])
    await pending
    expect(useEventStore.getState().events).toEqual([edited])
  })

  it('does not let a background reload of an old week overwrite the newly selected week', async () => {
    const old = event('old')
    const next = event('next', 1)
    mocks.getByTimeRange.mockResolvedValueOnce([old])
    await useEventStore.getState().loadWeek(new Date(2026, 10, 16))
    let finish!: (events: CalendarEvent[]) => void
    mocks.getByTimeRange.mockImplementationOnce(() => new Promise<CalendarEvent[]>((resolve) => { finish = resolve }))
    const pending = useEventStore.getState().reloadVisible()
    mocks.getByTimeRange.mockResolvedValueOnce([next])
    await useEventStore.getState().loadWeek(new Date(2026, 10, 23))
    finish([old])
    await pending
    expect(useEventStore.getState().events).toEqual([next])
  })

  it('leaves the ordinary create path unchanged', async () => {
    const single = { ...event('single'), recurrence: undefined }
    mocks.create.mockResolvedValueOnce(single)
    expect(await useEventStore.getState().createEvent(input)).toEqual(single)
    expect(mocks.createRecurring).not.toHaveBeenCalled()
  })
})
