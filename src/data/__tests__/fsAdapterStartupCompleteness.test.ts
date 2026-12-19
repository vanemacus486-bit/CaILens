import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { CalendarEvent, CreateEventInput } from '@/domain/event'

interface Row { path: string; modified: number; content: string }

const fs = vi.hoisted(() => {
  const disk = new Map<string, string>()
  return {
    disk,
    failEventsDirRead: false,
    failReadFiles: false,
    readFilesHook: null as null | ((paths: string[]) => Promise<Row[]>),
  }
})

vi.mock('../tauriFs', () => {
  const rows = (): Row[] => Array.from(fs.disk, ([path, content]) => ({ path, content, modified: 0 }))
  const under = (dir: string): Row[] => rows().filter((row) => row.path.startsWith(`${dir}/`))
  return {
    isTauri: () => true,
    readTextFile: async () => { throw new Error('ENOENT') },
    readDirWithContent: async (path: string): Promise<Row[]> => {
      const p = String(path).replace(/\\/g, '/').replace(/\/$/, '')
      if (p === '/data/events' && fs.failEventsDirRead) throw new Error('scan denied')
      if (p === '/data' || p === '/data/events') return rows()
      if (p.endsWith('/estimates')) return []
      return under(p)
    },
    readEventFilesInRange: async (_path: string, from: string, to: string): Promise<Row[]> =>
      rows().filter((row) => {
        const name = row.path.split('/').pop() ?? ''
        const date = name.slice(0, 10)
        return /^\d{4}-\d{2}-\d{2}$/.test(date) && date >= from && date < to
      }),
    listDirFiles: async (path: string) => {
      const dir = String(path).replace(/\\/g, '/').replace(/\/$/, '')
      return under(dir).map((row) => ({ path: row.path, modified: row.modified }))
    },
    readFiles: async (paths: string[]): Promise<Row[]> => {
      if (fs.readFilesHook) return fs.readFilesHook(paths)
      if (fs.failReadFiles) throw new Error('batch denied')
      return paths.map((path) => {
        const content = fs.disk.get(path)
        if (content === undefined) throw new Error(`FS_PATH: missing ${path}`)
        return { path, modified: 0, content }
      })
    },
    writeTextFile: async (path: string, content: string) => { fs.disk.set(path, content) },
    deleteFile: async (path: string) => { fs.disk.delete(path) },
    createDirAll: async () => {},
    getNextSequence: async () => 1,
    watchDir: async () => {},
    stopWatching: async () => {},
    onFsChange: async () => () => {},
    isWithinSelfWriteWindow: () => false,
    getSelfWriteSeq: () => 0,
    markSelfWrite: () => {},
  }
})

import { FileSystemAdapter } from '../adapters/FileSystemAdapter'
import { EventRepository } from '../eventRepository'

const at = (y: number, m: number, d: number, h: number, min = 0) => new Date(y, m - 1, d, h, min).getTime()
const weekStart = at(2027, 1, 4, 0)
const weekEnd = at(2027, 1, 11, 0)

const paths = {
  normal: '/data/events/2027/01/2027-01-05-0001.json',
  sundaySleep: '/data/events/2027/01/2027-01-03-0001.json',
  moved: '/data/events/2026/11/2026-11-20-0001.json',
  legacy: '/data/events/2026/12/legacy-event.json',
  long: '/data/events/2026/12/2026-12-15-0001.json',
  old: '/data/events/2026/01/2026-01-01-old.json',
}

function event(id: string, startTime: number, endTime: number, title = id): CalendarEvent {
  return {
    id, title, startTime, endTime, color: 'sage', categoryId: 'sage',
    createdAt: 0, updatedAt: 0,
  }
}

function put(path: string, value: CalendarEvent): CalendarEvent {
  fs.disk.set(path, JSON.stringify({ schemaVersion: 1, type: 'event', data: value }))
  return value
}

function seedEvents(): void {
  put(paths.normal, event('normal', at(2027, 1, 5, 10), at(2027, 1, 5, 11)))
  put(paths.sundaySleep, event('sunday-sleep', at(2027, 1, 3, 23), at(2027, 1, 4, 7)))
  // File name is the old day (2026-11-20) because the event was moved later.
  put(paths.moved, event('moved', at(2027, 1, 5, 12), at(2027, 1, 5, 13)))
  // Old file name without a YYYY-MM-DD prefix.
  put(paths.legacy, event('legacy', at(2027, 1, 6, 9), at(2027, 1, 6, 10)))
  // Starts 20 days before the week and still overlaps it, beyond the candidate window.
  put(paths.long, event('long', at(2026, 12, 15, 12), at(2027, 1, 5, 8)))
  // Ended long ago; must never leak into a current-week query.
  put(paths.old, event('old', at(2026, 1, 1, 9), at(2026, 1, 1, 10)))
}

function deferred<T>() {
  let resolve!: (value: T) => void
  let reject!: (reason?: unknown) => void
  const promise = new Promise<T>((res, rej) => { resolve = res; reject = rej })
  return { promise, resolve, reject }
}

function adapter(): FileSystemAdapter {
  const result = new FileSystemAdapter()
  result.setRootPath('/data')
  return result
}

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] })
  vi.setSystemTime(new Date(2027, 0, 6, 12)) // Wednesday of the 2027-01-04 week
  fs.disk.clear()
  fs.failEventsDirRead = false
  fs.failReadFiles = false
  fs.readFilesHook = null
  seedEvents()
})

afterEach(() => {
  vi.useRealTimers()
})

describe('startup candidates and complete history boundary', () => {
  it('first paint uses only current-week candidates; completion adds moved, legacy and long overlaps', async () => {
    const files = adapter()
    await files.quickScanInitial()
    const repo = new EventRepository(files)

    const candidates = await repo.getByTimeRange(weekStart, weekEnd, { allowPartial: true })
    expect(candidates.map((item) => item.id).sort()).toEqual(['normal', 'sunday-sleep'])

    let ready = 0
    const progress: { loaded: number; total: number }[] = []
    await files.loadRemainingEvents(() => { ready++ }, (p) => progress.push(p))
    expect(ready).toBe(1)
    expect(progress[0]).toEqual({ loaded: 2, total: 6 })
    expect(progress[progress.length - 1]).toEqual({ loaded: 6, total: 6 })

    const complete = await repo.getByTimeRange(weekStart, weekEnd)
    expect(complete.map((item) => item.id).sort()).toEqual(['legacy', 'long', 'moved', 'normal', 'sunday-sleep'])
  })

  it('bounds individual batches even when one month contains more than 140 files', async () => {
    for (let i = 0; i < 300; i++) {
      const start = at(2026, 9, 1, 0) + i * 60_000
      put(`/data/events/2026/09/2026-09-01-${i}.json`, event(`sep-${i}`, start, start + 30_000))
    }
    const files = adapter()
    await files.quickScanInitial()
    const sizes: number[] = []
    fs.readFilesHook = async (paths) => {
      sizes.push(paths.length)
      return paths.map((path) => ({ path, modified: 0, content: fs.disk.get(path)! }))
    }
    await files.loadRemainingEvents()
    expect(sizes).toEqual([140, 140, 24])
    expect(await files.events.getAll()).toHaveLength(306)
  })

  it('reads a requested week while the background history loader waits', async () => {
    const files = adapter()
    await files.quickScanInitial()
    const repo = new EventRepository(files)
    const start = deferred<void>()
    const loading = files.loadRemainingEvents(undefined, undefined, start.promise)
    try {
      const previous = await repo.getByTimeRange(at(2025, 12, 29, 0), at(2026, 1, 5, 0), { readCandidates: true })
      expect(previous.map(({ id }) => id)).toEqual(['old'])
      expect(await files.events.get('legacy')).toBeUndefined()
    } finally {
      start.resolve()
      await loading
    }
    expect(await files.events.get('legacy')).toBeDefined()
  })

  it('complete queries wait for the in-flight staged completion', async () => {
    const files = adapter()
    await files.quickScanInitial()
    const repo = new EventRepository(files)

    const gate = deferred<Row[]>()
    let pendingPaths: string[] = []
    let started = false
    fs.readFilesHook = (batch) => {
      pendingPaths = batch
      started = true
      return gate.promise
    }
    let ready = 0
    const loading = files.loadRemainingEvents(() => { ready++ })
    await vi.waitFor(() => expect(started).toBe(true))

    let resolved = false
    const navigation = repo.getByTimeRange(weekStart, weekEnd).then((events) => {
      resolved = true
      return events
    })
    await new Promise((resolve) => setTimeout(resolve, 0))
    expect(resolved).toBe(false)

    gate.resolve(pendingPaths.map((path) => ({ path, modified: 0, content: fs.disk.get(path)! })))
    await loading
    const events = await navigation
    expect(ready).toBe(1)
    expect(events.map((item) => item.id).sort()).toEqual(['legacy', 'long', 'moved', 'normal', 'sunday-sleep'])
  })
})

describe('staged completion failures never mark the index complete', () => {
  it('propagates when both staged reading and the fallback scan fail, then recovers on retry', async () => {
    const files = adapter()
    await files.quickScanInitial()
    const repo = new EventRepository(files)

    fs.failReadFiles = true
    fs.failEventsDirRead = true
    let ready = 0
    await expect(files.loadRemainingEvents(() => { ready++ })).rejects.toThrow('scan denied')
    expect(ready).toBe(0)
    await expect(repo.getByTimeRange(weekStart, weekEnd)).rejects.toThrow('scan denied')

    fs.failReadFiles = false
    fs.failEventsDirRead = false
    const complete = await repo.getByTimeRange(weekStart, weekEnd)
    expect(complete.map((item) => item.id).sort()).toEqual(['legacy', 'long', 'moved', 'normal', 'sunday-sleep'])
  })

  it('falls back to an authoritative scan when staged read fails, and only then reports ready', async () => {
    const files = adapter()
    await files.quickScanInitial()
    const repo = new EventRepository(files)

    fs.failReadFiles = true
    let ready = 0
    await files.loadRemainingEvents(() => { ready++ })
    expect(ready).toBe(1)
    const complete = await repo.getByTimeRange(weekStart, weekEnd)
    expect(complete.map((item) => item.id).sort()).toEqual(['legacy', 'long', 'moved', 'normal', 'sunday-sleep'])
  })

  it('does not expose partially merged history as complete after a later batch fails', async () => {
    for (let i = 0; i < 100; i++) {
      const month = String(i + 1).padStart(2, '0')
      const path = `/data/events/2026/09/2026-09-01-${String(i).padStart(4, '0')}.json`
      put(path, event(`sep-${month}`, at(2026, 9, 1, 0) + i * 60_000, at(2026, 9, 1, 0) + i * 60_000 + 30_000))
    }
    for (let i = 0; i < 100; i++) {
      const path = `/data/events/2026/10/2026-10-01-${String(i).padStart(4, '0')}.json`
      put(path, event(`oct-${i}`, at(2026, 10, 1, 0) + i * 60_000, at(2026, 10, 1, 0) + i * 60_000 + 30_000))
    }
    const files = adapter()
    await files.quickScanInitial()
    const repo = new EventRepository(files)

    let batch = 0
    fs.readFilesHook = async (batchPaths) => {
      batch++
      if (batch === 2) throw new Error('second batch denied')
      return batchPaths.map((path) => ({ path, modified: 0, content: fs.disk.get(path)! }))
    }
    fs.failEventsDirRead = true
    let ready = 0
    await expect(files.loadRemainingEvents(() => { ready++ })).rejects.toThrow('scan denied')
    expect(ready).toBe(0)
    expect(batch).toBe(2)
    // First batch was merged into memory, but the index is still not complete.
    await expect(repo.getByTimeRange(weekStart, weekEnd)).rejects.toThrow('scan denied')

    fs.readFilesHook = null
    fs.failEventsDirRead = false
    const complete = await repo.getByTimeRange(weekStart, weekEnd)
    expect(complete.map((item) => item.id).sort()).toEqual(['legacy', 'long', 'moved', 'normal', 'sunday-sleep'])
  })
})

describe('concurrent changes while staged history loads', () => {
  it('keeps events written during the load and does not overwrite them with the batch', async () => {
    const files = adapter()
    await files.quickScanInitial()
    const repo = new EventRepository(files)

    const gate = deferred<Row[]>()
    let pendingPaths: string[] = []
    let started = false
    fs.readFilesHook = (batch) => {
      pendingPaths = batch
      started = true
      return gate.promise
    }
    const loading = files.loadRemainingEvents()
    await vi.waitFor(() => expect(started).toBe(true))

    const input: CreateEventInput = {
      title: 'created during load',
      startTime: at(2027, 1, 7, 10),
      endTime: at(2027, 1, 7, 11),
      color: 'sage',
      categoryId: 'sage',
    }
    const created = await repo.create(input)
    gate.resolve(pendingPaths.map((path) => ({ path, modified: 0, content: fs.disk.get(path)! })))
    await loading

    const events = await repo.getByTimeRange(weekStart, weekEnd)
    expect(events.map((item) => item.id)).toContain(created.id)
    expect(events.find((item) => item.id === created.id)?.title).toBe('created during load')
    expect(events.map((item) => item.id).sort()).toEqual(['legacy', 'long', 'moved', 'normal', 'sunday-sleep', created.id].sort())
  })

  it('drops a stale staged batch after an authoritative full scan replaced the index', async () => {
    const files = adapter()
    await files.quickScanInitial()
    const repo = new EventRepository(files)

    const gate = deferred<Row[]>()
    let staleBatch: Row[] = []
    let started = false
    fs.readFilesHook = (batch) => {
      staleBatch = batch.map((path) => ({ path, modified: 0, content: fs.disk.get(path)! }))
      started = true
      return gate.promise
    }
    let ready = 0
    const loading = files.loadRemainingEvents(() => { ready++ })
    await vi.waitFor(() => expect(started).toBe(true))

    // External change + watcher-style authoritative scan while the batch is still in flight.
    fs.disk.delete(paths.moved)
    await files.fullScan()
    gate.resolve(staleBatch)
    await loading

    const events = await repo.getByTimeRange(weekStart, weekEnd)
    expect(ready).toBe(1)
    expect(events.map((item) => item.id).sort()).toEqual(['legacy', 'long', 'normal', 'sunday-sleep'])
  })
})
