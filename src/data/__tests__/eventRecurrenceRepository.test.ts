import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { CalendarEvent, CreateEventInput, WeeklyRepeatRule } from '@/domain/event'
import { CailensDB } from '../db'
import { IndexedDBAdapter } from '../adapters/IndexedDBAdapter'
import { EventRepository } from '../eventRepository'

const disk = vi.hoisted(() => new Map<string, string>())
vi.mock('../tauriFs', () => ({
  isTauri: () => true,
  readDirWithContent: async () => Array.from(disk, ([path, content]) => ({ path, content, modified: 0 })),
  readTextFile: async (path: string) => {
    const content = disk.get(path)
    if (content === undefined) throw new Error('ENOENT')
    return content
  },
  writeTextFile: async (path: string, content: string) => { disk.set(path, content) },
  deleteFile: async (path: string) => { disk.delete(path) },
  createDirAll: async () => {},
  watchDir: async () => {}, stopWatching: async () => {},
  onFsChange: async () => () => {},
  isWithinSelfWriteWindow: () => false, getSelfWriteSeq: () => 0,
}))
import { FileSystemAdapter } from '../adapters/FileSystemAdapter'

const input: CreateEventInput = {
  title: '课程', startTime: new Date(2027, 0, 4, 23).getTime(),
  endTime: new Date(2027, 0, 5, 1).getTime(), color: 'sky', categoryId: 'sky',
}
const rule: WeeklyRepeatRule = { frequency: 'weekly', intervalWeeks: 1, weekdays: [1, 3], weekCount: 3 }
let db: CailensDB
let adapter: IndexedDBAdapter
let repo: EventRepository
let now: number
let sequence: number
const clock = { now: () => now }
const idGen = { generate: () => `recurrence-${++sequence}` }

beforeEach(() => {
  disk.clear()
  now = 1000
  sequence = 0
  db = new CailensDB(`event-recurrence-${crypto.randomUUID()}`)
  adapter = new IndexedDBAdapter(db)
  repo = new EventRepository(adapter, clock, idGen)
})
afterEach(async () => { vi.restoreAllMocks(); await db.delete() })

function fsAdapter() {
  const result = new FileSystemAdapter()
  result.setRootPath('/recurrence-test')
  return result
}

async function reloadFileRepo() {
  const reloaded = fsAdapter()
  await reloaded.fullScan()
  return new EventRepository(reloaded, clock, idGen)
}

describe('recurring event repository', () => {
  it('persists stable independent IDs and metadata, stripping repeat before every write', async () => {
    const put = vi.spyOn(adapter.events, 'put')
    const events = await repo.createRecurring({ ...input, repeat: rule }, rule)
    expect(events).toHaveLength(6)
    expect(new Set(events.map((event) => event.id)).size).toBe(6)
    expect(new Set(events.map((event) => event.recurrence?.seriesId)).size).toBe(1)
    for (const [index, event] of events.entries()) {
      expect(event.recurrence?.occurrenceStartTime).toBe(event.startTime)
      expect(event.createdAt).toBe(1000)
      expect(event.updatedAt).toBe(1000)
      expect('repeat' in event).toBe(false)
      expect(await db.events.get(event.id)).toEqual(event)
      expect(put.mock.calls[index][0]).toEqual(event)
      expect(new Date(event.endTime).getDate()).toBe(new Date(event.startTime).getDate() + 1)
    }
    expect(sequence).toBe(7)
  })

  it('create repeat delegates to series creation and returns its first occurrence', async () => {
    const first = await repo.create({ ...input, repeat: rule })
    const all = await repo.getAll()
    expect(all).toHaveLength(6)
    expect(all[0]).toEqual(first)
    expect(all.every((event) => !('repeat' in event))).toBe(true)
    const ordinary = await repo.create({ ...input, repeat: undefined })
    expect('repeat' in ordinary).toBe(false)
    expect(ordinary.recurrence).toBeUndefined()
    await repo.bulkCreate([{ ...input, repeat: rule }])
    expect((await repo.getAll()).every((event) => !('repeat' in event))).toBe(true)
  })

  it('cancels from the selected original Monday week including earlier classes, preserving previous records', async () => {
    const events = await repo.createRecurring(input, rule)
    const otherSeries = await repo.createRecurring(input, { ...rule, weekdays: [2] })
    const previous = events.slice(0, 2)
    const selected = events[3]
    // Move the selected lesson to the previous week; its original ownership must stay intact.
    await repo.update({ id: selected.id, startTime: events[0].startTime, endTime: events[0].endTime })
    const expected = await Promise.all(events.slice(2).map((event) => repo.getById(event.id)))
    expect((await repo.getSeriesFromWeek(selected.id)).map((event) => event.id))
      .toEqual(events.slice(2).map((event) => event.id))
    now = 2000
    const removed = await repo.deleteSeriesFromWeek(selected.id)
    expect(removed).toEqual(expected)
    for (const event of removed) {
      expect(event.deletedAt).toBeUndefined()
      expect(await db.events.get(event.id)).toEqual({
        ...event, deletedAt: 2000, updatedAt: 2000,
        cancellationBatch: { id: expect.any(String), anchorEventId: selected.id },
      })
    }
    for (const event of [...previous, ...otherSeries]) expect(await db.events.get(event.id)).toEqual(event)
    expect(await repo.getSeriesFromWeek(selected.id)).toEqual([])
    now = 3000
    const restored = await repo.restoreMany([...removed.map((event) => event.id), removed[0].id, 'missing'])
    expect(restored.map((event) => event.id)).toEqual(removed.map((event) => event.id))
    expect(restored.every((event) => !event.deletedAt && event.updatedAt === 3000)).toBe(true)
    expect((await repo.getAll()).length).toBe(events.length + otherSeries.length)
  })

  it('single deletion affects only one event; legacy and missing events have no series', async () => {
    const events = await repo.createRecurring(input, rule)
    now = 2000
    await repo.delete(events[0].id)
    expect(await repo.getById(events[0].id)).toBeUndefined()
    expect(await repo.getAll()).toHaveLength(5)
    expect(await repo.getById(events[1].id)).toEqual(events[1])
    const ordinary = await repo.create(input)
    expect(await repo.getSeriesFromWeek(ordinary.id)).toEqual([])
    expect(await repo.deleteSeriesFromWeek('missing')).toEqual([])
    expect(await repo.restoreMany([])).toEqual([])
    await repo.restoreMany([events[0].id])
    expect((await repo.getById(events[0].id))?.id).toBe(events[0].id)
  })

  it('validates before persistence and refuses duplicate or colliding generated IDs', async () => {
    const put = vi.spyOn(adapter.events, 'put')
    await expect(repo.createRecurring(input, { ...rule, weekdays: [] })).rejects.toThrow()
    await expect(repo.createRecurring({ ...input, endTime: NaN }, rule)).rejects.toThrow()
    expect(put).not.toHaveBeenCalled()
    const duplicateRepo = new EventRepository(adapter, clock, { generate: () => 'duplicate' })
    await expect(duplicateRepo.createRecurring(input, rule)).rejects.toThrow('duplicate')
    const original = await duplicateRepo.create(input)
    await expect(duplicateRepo.createRecurring(input, { ...rule, weekdays: [1], weekCount: 1 }))
      .rejects.toThrow('already exists')
    expect(await repo.getById(original.id)).toEqual(original)
  })

  it('reloads persisted series, deletes and restores original IDs on the file adapter', async () => {
    const files = fsAdapter()
    const fileRepo = new EventRepository(files, clock, idGen)
    const events = await fileRepo.createRecurring(input, { ...rule, intervalWeeks: 2 })
    expect(events).toHaveLength(4)
    now = 2000
    const cold = await reloadFileRepo()
    const deleted = await cold.deleteSeriesFromWeek(events[3].id)
    expect(deleted.map((event) => event.id)).toEqual(events.slice(2).map((event) => event.id))
    expect(await (await reloadFileRepo()).getAll()).toEqual(events.slice(0, 2))
    now = 3000
    await (await reloadFileRepo()).restoreMany(deleted.map((event) => event.id))
    const restored = await (await reloadFileRepo()).getAll()
    expect(restored.map((event) => event.id)).toEqual(events.map((event) => event.id))
    expect(restored.slice(0, 2)).toEqual(events.slice(0, 2))
    expect(restored.slice(2).every((event) => event.updatedAt === 3000 && !event.deletedAt)).toBe(true)
  })

  it('compensates partial file writes without relying on bulkPut or transactions', async () => {
    const files = fsAdapter()
    const fileRepo = new EventRepository(files, clock, idGen)
    const legacy = await fileRepo.create(input)
    const realPut = files.events.put.bind(files.events)
    let calls = 0
    vi.spyOn(files.events, 'put').mockImplementation(async (event) => {
      calls++
      await realPut(event)
      if (calls === 3) throw new Error('disk full after write')
    })
    const bulk = vi.spyOn(files.events, 'bulkPut')
    await expect(fileRepo.createRecurring(input, rule)).rejects.toThrow('rolled back: disk full after write')
    expect(bulk).not.toHaveBeenCalled()
    expect(await fileRepo.getAll()).toEqual([legacy])
    expect(await (await reloadFileRepo()).getAll()).toEqual([legacy])
    expect(disk.size).toBe(1)
  })

  it('rolls back a partially deleted or restored series', async () => {
    const events = await repo.createRecurring(input, rule)
    const realPut = adapter.events.put.bind(adapter.events)
    const failSecond = () => {
      let count = 0
      return vi.spyOn(adapter.events, 'put').mockImplementation(async (event: CalendarEvent) => {
        await realPut(event)
        if (++count === 2) throw new Error('write failure')
      })
    }
    let spy = failSecond()
    await expect(repo.deleteSeriesFromWeek(events[0].id)).rejects.toThrow('rolled back')
    expect(await repo.getAll()).toEqual(events)
    spy.mockRestore()
    now = 2000
    await repo.deleteSeriesFromWeek(events[0].id)
    const tombstones = await db.events.toArray()
    spy = failSecond()
    await expect(repo.restoreMany(events.map((event) => event.id))).rejects.toThrow('rolled back')
    expect(await db.events.toArray()).toEqual(tombstones)
    spy.mockRestore()
  })

  it('reports rollback failures and keeps trying remaining compensation writes', async () => {
    const realPut = adapter.events.put.bind(adapter.events)
    let count = 0
    vi.spyOn(adapter.events, 'put').mockImplementation(async (event) => {
      if (++count === 3) throw new Error('disk unavailable')
      await realPut(event)
    })
    const realDelete = adapter.events.delete.bind(adapter.events)
    const deletes = vi.spyOn(adapter.events, 'delete').mockImplementation(async (id) => {
      if (id === 'recurrence-3') throw new Error('cannot remove')
      await realDelete(id)
    })
    await expect(repo.createRecurring(input, rule)).rejects.toThrow('rollback failed for IDs: recurrence-3')
    expect(deletes).toHaveBeenCalledTimes(3)
    expect((await repo.getAll()).map((event) => event.id)).toEqual(['recurrence-3'])
  })
})
