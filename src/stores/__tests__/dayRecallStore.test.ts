import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { CailensDB } from '@/data/db'
import { IndexedDBAdapter } from '@/data/adapters/IndexedDBAdapter'
import { getEventRepo, initRepositories } from '@/data/getRepositories'
import type { RecallItem } from '@/domain/dayRecall'
import { broadcastWrite } from '@/lib/crossWindowSync'
import { loadRecallEvents, saveDayRecall } from '../dayRecallStore'
import { clearEventCache, useEventStore } from '../eventStore'

vi.mock('@/lib/crossWindowSync', () => ({ broadcastWrite: vi.fn() }))

const day = '2026-12-14'
const at = (date: number, hour = 0) => new Date(2026, 11, date, hour).getTime()
const activity: RecallItem = { title: '写代码', start: 9 * 60, end: 10 * 60, kind: 'activity', color: 'accent', estimated: false }
const wake: RecallItem = { title: '起床', start: 0, end: 0, kind: 'wake', color: 'stone', estimated: false }
const meal: RecallItem = { title: '吃牛肉面', start: 12 * 60, end: 13 * 60, kind: 'meal', color: 'sand', estimated: true }

let db: CailensDB

beforeEach(() => {
  db = new CailensDB(`day-recall-${crypto.randomUUID()}`)
  initRepositories(new IndexedDBAdapter(db))
  clearEventCache()
  useEventStore.setState(useEventStore.getInitialState())
  vi.clearAllMocks()
  vi.spyOn(Date, 'now').mockReturnValue(at(15, 12))
})

afterEach(async () => {
  vi.restoreAllMocks()
  await db.delete()
})

function seed(title: string, startTime: number, endTime: number) {
  return getEventRepo().create({ title, startTime, endTime, color: 'sky', categoryId: 'sky' })
}

describe('saveDayRecall', () => {
  it('commits to IndexedDB, updates loaded week and stats, and undoes only the created IDs once', async () => {
    const previous = await seed('会议', at(14, 10), at(14, 11))
    const store = useEventStore.getState()
    await store.loadWeek(new Date(at(14)))
    await store.loadRange(at(14), at(15))
    await store.loadAllEvents()
    await store.queryRange(at(14), at(15))

    const undo = await saveDayRecall(day, [activity, wake, meal])
    const events = await store.queryRange(at(14), at(15))
    expect(events.map((event) => event.title)).toEqual(['起床', '写代码', '会议', '吃牛肉面'])
    expect(events[0]).toMatchObject({ startTime: at(14), endTime: at(14), dayRecall: { kind: 'wake', estimated: false } })
    expect(events[0].typedData).toBeUndefined()
    expect(events[1]).toMatchObject({ categoryId: 'accent', color: 'accent' })
    expect(events[3]).toMatchObject({ categoryId: 'sand', dayRecall: { kind: 'meal', estimated: true } })
    expect(events[3].typedData).toBeUndefined()
    expect(useEventStore.getState()).toMatchObject({ events, rangeEvents: events, allEvents: events })
    expect(broadcastWrite).toHaveBeenCalledExactlyOnceWith('events')

    await Promise.all([undo(), undo()])
    expect(await db.events.count()).toBe(4)
    expect(await getEventRepo().getAll()).toEqual([previous])
    expect(await store.queryRange(at(14), at(15))).toEqual([previous])
    expect(useEventStore.getState()).toMatchObject({ events: [previous], rangeEvents: [previous], allEvents: [previous] })
    expect(broadcastWrite).toHaveBeenCalledTimes(2)
  })

  it('retries a stats range request that was still reading the previous snapshot when save committed', async () => {
    const repo = getEventRepo()
    const read = repo.getByTimeRange.bind(repo)
    let release = () => {}
    const previousSnapshot = new Promise<void>((resolve) => { release = resolve })
    vi.spyOn(repo, 'getByTimeRange').mockImplementationOnce(async (start, end) => {
      const events = await read(start, end)
      await previousSnapshot
      return events
    })

    const loading = useEventStore.getState().loadRange(at(14), at(15))
    await saveDayRecall(day, [activity])
    release()
    await loading
    expect(useEventStore.getState().rangeEvents.map((event) => event.title)).toEqual(['写代码'])
    expect(useEventStore.getState().isFetching).toBe(false)
  })

  it('rejects a racing submit and a later duplicate, and preserves existing events on preview conflicts', async () => {
    const saves = await Promise.allSettled([saveDayRecall(day, [wake, activity]), saveDayRecall(day, [wake, activity])])
    expect(saves.map((result) => result.status)).toEqual(['fulfilled', 'rejected'])
    await expect(saveDayRecall(day, [wake])).rejects.toThrow('重复或重叠')
    await expect(saveDayRecall(day, [meal, { ...activity, start: 570, end: 630 }])).rejects.toThrow('重复或重叠')
    await expect(saveDayRecall(day, [meal, { ...meal, start: 730 }])).rejects.toThrow('重复或重叠')
    expect(await db.events.count()).toBe(2)
  })

  it('rechecks the database even when a different repository instance writes the conflict', async () => {
    const repo = getEventRepo()
    const other = new IndexedDBAdapter(db)
    const date = at(14)
    // A new write in another repository must be seen even with a cached empty day in the store.
    await useEventStore.getState().queryRange(date, at(15))
    await other.events.put({ id: 'existing', title: '跨日会议', startTime: at(13, 23), endTime: at(14, 10),
      color: 'sky', categoryId: 'sky', createdAt: 1, updatedAt: 1 })
    await expect(saveDayRecall(day, [meal, activity])).rejects.toThrow('重复或重叠')
    expect((await repo.getAll()).map((event) => event.id)).toEqual(['existing'])
  })

  it('rejects invalid dates or minutes and permits 24:00 as a duration endpoint', async () => {
    await expect(saveDayRecall('2026-02-29', [activity])).rejects.toThrow('日期无效')
    await expect(saveDayRecall('2026-12-16', [activity])).rejects.toThrow('晚于今天')
    await expect(saveDayRecall('2026-12-15', [meal])).rejects.toThrow('晚于现在')
    await expect(saveDayRecall(day, [{ ...wake, start: 1440, end: 1440 }])).rejects.toThrow('时间无效')
    await expect(saveDayRecall(day, [{ ...activity, start: 60.5 }])).rejects.toThrow('时间无效')
    await expect(saveDayRecall(day, [{ ...activity, start: 600 }])).rejects.toThrow('时间无效')
    await expect(saveDayRecall(day, [{ ...activity, title: ' ' }])).rejects.toThrow('标题不能为空')
    expect(await db.events.count()).toBe(0)
    await saveDayRecall(day, [{ ...activity, start: 23 * 60, end: 1440 }])
    expect((await getEventRepo().getAll())[0].endTime).toBe(at(15))
  })

  it('keeps the full batch when a member was edited before undo', async () => {
    const undo = await saveDayRecall(day, [activity, meal])
    const events = await loadRecallEvents(day)
    await getEventRepo().update({ id: events[1].id, title: '已手动补充' })
    await expect(undo()).rejects.toThrow('已修改')
    expect((await loadRecallEvents(day)).map((event) => event.title)).toEqual(['写代码', '已手动补充'])
  })
})

describe('loadRecallEvents', () => {
  it('loads 31 local dates in time order, excluding soft deletes and next-day points', async () => {
    await seed('过早', new Date(2026, 10, 13, 23).getTime(), new Date(2026, 10, 14).getTime())
    const oldest = await seed('起床', new Date(2026, 10, 14).getTime(), new Date(2026, 10, 14).getTime())
    const deleted = await seed('已删', at(13, 10), at(13, 11))
    await getEventRepo().delete(deleted.id)
    const current = await seed('当日', at(14, 10), at(14, 11))
    await seed('次日', at(15), at(15))
    expect(await loadRecallEvents(day)).toEqual([oldest, current])
  })

  it('recognizes the wake time of a main sleep that ends at midnight', async () => {
    const startTime = at(13, 22)
    const endTime = at(14)
    await getEventRepo().create({ title: '睡觉', startTime, endTime, color: 'stone', categoryId: 'stone',
      typedData: { type: 'sleep', sleepType: 'main', bedtime: startTime, wakeTime: endTime } })
    await expect(saveDayRecall(day, [wake])).rejects.toThrow('重复或重叠')
    expect(await db.events.count()).toBe(1)
  })
})
