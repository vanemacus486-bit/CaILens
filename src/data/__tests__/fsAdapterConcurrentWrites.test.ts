import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { CalendarEvent } from '@/domain/event'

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
  // Two callers may observe the same on-disk maximum before either write lands.
  getNextSequence: async () => 1,
  watchDir: async () => {},
  stopWatching: async () => {},
  onFsChange: async () => () => {},
  isWithinSelfWriteWindow: () => false,
  getSelfWriteSeq: () => 0,
}))

import { FileSystemAdapter } from '../adapters/FileSystemAdapter'

const event = (id: string): CalendarEvent => ({
  id, title: id, startTime: 1_800_000_000_000, endTime: 1_800_003_600_000,
  color: 'sage', categoryId: 'sage', createdAt: 0, updatedAt: 0,
})

function adapter() {
  const result = new FileSystemAdapter()
  result.setRootPath('/data')
  return result
}

beforeEach(() => disk.clear())

describe('new event file allocation', () => {
  it('preserves parallel new events on disk and after a fresh scan', async () => {
    const a = adapter()
    await Promise.all([a.events.put(event('first')), a.events.put(event('second'))])
    expect(disk.size).toBe(2)
    const reloaded = adapter()
    await reloaded.fullScan()
    expect((await reloaded.events.getAll()).map(e => e.id).sort()).toEqual(['first', 'second'])
  })

  it('allocates independent paths across adapter instances without using IDs as paths', async () => {
    await Promise.all([adapter().events.put(event('../first')), adapter().events.put(event('second'))])
    expect(disk.size).toBe(2)
    for (const path of disk.keys()) {
      expect(path).toMatch(/^\/data\/events\/\d{4}\/\d{2}\/[^/]+\.json$/)
      expect(path).not.toContain('..')
    }
  })

  it('updates an existing legacy numbered file in place', async () => {
    const path = '/data/events/2027/01/2027-01-15-001.json'
    disk.set(path, JSON.stringify({ schemaVersion: 1, type: 'event', data: event('legacy') }))
    const a = adapter()
    await a.fullScan()
    await a.events.update('legacy', { title: 'updated' })
    expect(disk.size).toBe(1)
    expect(JSON.parse(disk.get(path)!).data.title).toBe('updated')
  })
})
