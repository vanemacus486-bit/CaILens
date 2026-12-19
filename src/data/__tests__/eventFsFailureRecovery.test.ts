import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { CalendarEvent, CreateEventInput, WeeklyRepeatRule } from '@/domain/event'

const fs = vi.hoisted(() => {
  const disk = new Map<string, string>()
  return {
    disk,
    write: vi.fn(async (path: string, content: string) => { disk.set(path, content) }),
    remove: vi.fn(async (path: string) => { disk.delete(path) }),
    scan: vi.fn(async () => Array.from(disk, ([path, content]) => ({ path, content, modified: 0 }))),
  }
})
vi.mock('../tauriFs', () => ({
  isTauri: () => true,
  readDirWithContent: fs.scan,
  readTextFile: async (path: string) => {
    const content = fs.disk.get(path)
    if (content === undefined) throw new Error('ENOENT')
    return content
  },
  writeTextFile: fs.write,
  deleteFile: fs.remove,
  createDirAll: async () => {},
  watchDir: async () => {}, stopWatching: async () => {},
  onFsChange: async () => () => {},
  isWithinSelfWriteWindow: () => false, getSelfWriteSeq: () => 0,
}))
import { FileSystemAdapter } from '../adapters/FileSystemAdapter'
import { EventRepository } from '../eventRepository'
import type { RecallEventInput } from '../eventRepository'

const input: CreateEventInput = {
  title: 'lesson', startTime: new Date(2027, 0, 4, 10).getTime(),
  endTime: new Date(2027, 0, 4, 11).getTime(), color: 'sky', categoryId: 'sky',
}
const rule: WeeklyRepeatRule = { frequency: 'weekly', intervalWeeks: 1, weekdays: [1, 3], weekCount: 3 }
const recallDay = new Date(2027, 0, 4).getTime()
const recallDayEnd = new Date(2027, 0, 5).getTime()
const recallInputs: RecallEventInput[] = [
  { ...input, title: '起床', startTime: recallDay, endTime: recallDay, dayRecall: { kind: 'wake', estimated: false } },
  { ...input, dayRecall: { kind: 'activity', estimated: true } },
]
let sequence: number
let now: number
const clock = { now: () => now }
const ids = { generate: () => `failure-${++sequence}` }
function adapter() {
  const result = new FileSystemAdapter()
  result.setRootPath('/failure-test')
  return result
}
async function cold() {
  const files = adapter()
  await files.fullScan()
  return { files, repo: new EventRepository(files, clock, ids) }
}
function eventAt(path: string): CalendarEvent {
  return JSON.parse(fs.disk.get(path)!).data
}

beforeEach(() => {
  fs.disk.clear()
  sequence = 0
  now = 1000
  fs.write.mockReset().mockImplementation(async (path, content) => { fs.disk.set(path, content) })
  fs.remove.mockReset().mockImplementation(async (path) => { fs.disk.delete(path) })
  fs.scan.mockReset().mockImplementation(async () => Array.from(fs.disk, ([path, content]) => ({ path, content, modified: 0 })))
})

describe('FS day recall batch recovery', () => {
  it('removes every attempted creation after a later file write persists and rejects', async () => {
    const { repo } = await cold()
    const legacy = await repo.create({ ...input, title: '原记录', startTime: input.endTime, endTime: input.endTime + 60_000 })
    let writes = 0
    fs.write.mockImplementation(async (path, content) => {
      fs.disk.set(path, content)
      if (++writes === 2) throw new Error('recall write rejected after persistence')
    })
    await expect(repo.createRecallBatch(recallDay, recallDayEnd, recallInputs)).rejects.toThrow('was rolled back')
    expect(await repo.getAll()).toEqual([legacy])
    expect(await (await cold()).repo.getAll()).toEqual([legacy])
    expect(fs.disk.size).toBe(1)
  })

  it('restores earlier soft deletions after undo fails, then permits a complete retry', async () => {
    const { repo } = await cold()
    const created = await repo.createRecallBatch(recallDay, recallDayEnd, recallInputs)
    let writes = 0
    fs.write.mockImplementation(async (path, content) => {
      fs.disk.set(path, content)
      if (++writes === 2) throw new Error('undo write rejected after persistence')
    })
    await expect(repo.undoRecallBatch(created)).rejects.toThrow('was rolled back')
    const reloaded = await cold()
    expect(await reloaded.repo.getRecallEvents(recallDay, recallDayEnd)).toEqual(created)
    await reloaded.repo.undoRecallBatch(created)
    expect(await (await cold()).repo.getAll()).toEqual([])
    expect(fs.disk.size).toBe(2)
  })

  it('loads the desktop history before checking for conflicts, propagating scan errors', async () => {
    const { repo } = await cold()
    const existing = await repo.create(input)
    const fresh = adapter()
    const freshRepo = new EventRepository(fresh, clock, ids)
    // The new adapter starts without an event index, as during staged app startup.
    fs.scan.mockRejectedValueOnce(new Error('scan denied'))
    await expect(freshRepo.getRecallEvents(recallDay, recallDayEnd)).rejects.toThrow('scan denied')
    await expect(freshRepo.createRecallBatch(recallDay, recallDayEnd, recallInputs)).rejects.toThrow('重复或重叠')
    expect(await freshRepo.getRecallEvents(recallDay, recallDayEnd)).toEqual([existing])
  })
})

describe('FS event failure recovery at the filesystem boundary', () => {
  it('compensates a second write that persists and then rejects, preserving existing records', async () => {
    const { files, repo } = await cold()
    const legacy = await repo.create(input)
    let writes = 0
    fs.write.mockImplementation(async (path, content) => {
      fs.disk.set(path, content)
      if (++writes === 2) throw new Error('write rejected after persistence')
    })
    await expect(repo.createRecurring(input, rule)).rejects.toThrow('was rolled back')
    expect(await files.events.getAll()).toEqual([legacy])
    expect(await (await cold()).repo.getAll()).toEqual([legacy])
    expect(fs.disk.size).toBe(1)
    expect(fs.remove.mock.calls.every(([path]) => eventAtSafe(path)?.id !== legacy.id)).toBe(true)
  })

  it('reports failed deletion compensation and retains the actual persisted event in both indexes', async () => {
    const { files, repo } = await cold()
    let writes = 0
    fs.write.mockImplementation(async (path, content) => {
      fs.disk.set(path, content)
      if (++writes === 2) throw new Error('write rejected after persistence')
    })
    fs.remove.mockImplementation(async (path) => {
      if (eventAt(path).id === 'failure-3') throw new Error('delete denied')
      fs.disk.delete(path)
    })
    await expect(repo.createRecurring(input, rule)).rejects.toThrow('rollback failed for IDs: failure-3')
    const remaining = await files.events.getAll()
    expect(remaining.map((event) => event.id)).toEqual(['failure-3'])
    expect(await files.events.query({ where: { key: 'startTime', op: 'between', value: [0, Infinity] } })).toEqual(remaining)
    expect(await (await cold()).files.events.getAll()).toEqual(remaining)
    expect(fs.disk.size).toBe(1)
    expect(fs.remove).toHaveBeenCalledTimes(2)
  })

  it('only ignores a rejected delete after a successful scan confirms absence', async () => {
    const { files, repo } = await cold()
    const event = await repo.create(input)
    fs.remove.mockImplementation(async (path) => {
      fs.disk.delete(path)
      throw new Error('rejected after removal')
    })
    await expect(files.events.delete(event.id)).resolves.toBeUndefined()
    expect(await files.events.get(event.id)).toBeUndefined()
    expect(await (await cold()).files.events.getAll()).toEqual([])
  })

  it('preserves the entry and propagates delete failure when absence cannot be verified', async () => {
    const { files, repo } = await cold()
    const event = await repo.create(input)
    fs.remove.mockRejectedValue(new Error('delete denied'))
    fs.scan.mockRejectedValueOnce(new Error('scan denied'))
    await expect(files.events.delete(event.id)).rejects.toThrow('file may remain on disk')
    expect(await files.events.get(event.id)).toEqual(event)
    expect(await (await cold()).files.events.getAll()).toEqual([event])
  })

  it('reconciles rejected updates with disk and repairs startTime queries even if the write never lands', async () => {
    const { files, repo } = await cold()
    const event = await repo.create(input)
    const updated = { ...event, startTime: event.startTime + 86400000 }
    fs.write.mockImplementationOnce(async (path, content) => {
      fs.disk.set(path, content)
      throw new Error('persisted update rejected')
    })
    await expect(files.events.put(updated)).rejects.toThrow('persisted update rejected')
    expect(await files.events.get(event.id)).toEqual(updated)
    expect(await files.events.query({ where: { key: 'startTime', op: 'below', value: updated.startTime } })).toEqual([])
    fs.write.mockRejectedValueOnce(new Error('write denied'))
    await expect(files.events.put(event)).rejects.toThrow('write denied')
    expect(await files.events.get(event.id)).toEqual(updated)
    expect(await (await cold()).files.events.get(event.id)).toEqual(updated)
  })

  it('does not index a new event whose rejected write never persisted', async () => {
    const { files, repo } = await cold()
    fs.write.mockRejectedValueOnce(new Error('write denied'))
    await expect(repo.create(input)).rejects.toThrow('write denied')
    expect(await files.events.getAll()).toEqual([])
    expect(await files.events.query({ where: { key: 'startTime', op: 'below', value: Infinity } })).toEqual([])
    expect(await (await cold()).repo.getAll()).toEqual([])
  })

  it('retries a failed cancellation after reload and undoes all six original IDs without restoring an older independent deletion', async () => {
    const { repo } = await cold()
    // Seven occurrences: one historical independent deletion and six batch candidates.
    const events = await repo.createRecurring(input, { ...rule, weekdays: [1], weekCount: 7 })
    now = 1500
    await repo.delete(events[6].id)
    const historicPath = [...fs.disk.keys()].find((path) => eventAt(path).id === events[6].id)!
    const historicContent = fs.disk.get(historicPath)
    now = 2000
    let cancellationWrites = 0
    fs.write.mockImplementation(async (path, content) => {
      const event: CalendarEvent = JSON.parse(content).data
      if (event.deletedAt && ++cancellationWrites === 2) throw new Error('cancel write denied')
      if (!event.deletedAt && event.id === events[0].id) throw new Error('restore denied')
      fs.disk.set(path, content)
    })
    await expect(repo.deleteSeriesFromWeek(events[0].id)).rejects.toThrow(`rollback failed for IDs: ${events[0].id}`)
    const afterFailure = await cold()
    expect(await afterFailure.repo.getById(events[0].id)).toBeUndefined()
    expect(await afterFailure.repo.getAll()).toHaveLength(5)
    expect((await afterFailure.files.events.get(events[0].id))?.cancellationBatch?.anchorEventId).toBe(events[0].id)
    fs.write.mockImplementation(async (path, content) => { fs.disk.set(path, content) })
    now = 3000
    const cancelled = await afterFailure.repo.deleteSeriesFromWeek(events[0].id)
    expect(cancelled.map((event) => event.id)).toEqual(events.slice(0, 6).map((event) => event.id))
    expect(cancelled.every((event) => !event.deletedAt && !event.cancellationBatch)).toBe(true)
    const retryAgain = await (await cold()).repo.deleteSeriesFromWeek(events[0].id)
    expect(retryAgain.map((event) => event.id)).toEqual(cancelled.map((event) => event.id))
    now = 4000
    const reloaded = await cold()
    const restored = await reloaded.repo.restoreMany(cancelled.map((event) => event.id))
    expect(restored.map((event) => event.id)).toEqual(events.slice(0, 6).map((event) => event.id))
    const final = await cold()
    expect((await final.repo.getAll()).map((event) => event.id)).toEqual(events.slice(0, 6).map((event) => event.id))
    for (const event of await final.repo.getAll()) {
      expect(event.cancellationBatch).toBeUndefined()
      expect(event.deletedAt).toBeUndefined()
      expect(event.updatedAt).toBe(4000)
    }
    expect(fs.disk.get(historicPath)).toBe(historicContent)
    expect(fs.disk.size).toBe(7)
    expect(fs.remove).not.toHaveBeenCalled()
    expect(await final.repo.getById(events[6].id)).toBeUndefined()
    const recancelled = await final.repo.deleteSeriesFromWeek(events[0].id)
    expect(recancelled).toHaveLength(6)
  })
})

function eventAtSafe(path: string): CalendarEvent | undefined {
  const content = fs.disk.get(path)
  return content === undefined ? undefined : JSON.parse(content).data
}
