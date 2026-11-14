import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { CalendarEvent } from '@/domain/event'
import type { FileEntryWithContent, FsChangeListener } from '../tauriFs'

const fs = vi.hoisted(() => ({
  listener: undefined as FsChangeListener | undefined,
  readDirWithContent: vi.fn<() => Promise<FileEntryWithContent[]>>(),
}))

vi.mock('../tauriFs', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../tauriFs')>()
  return {
    ...actual,
    watchDir: vi.fn(async () => {}),
    stopWatching: vi.fn(async () => {}),
    readDirWithContent: fs.readDirWithContent,
    onFsChange: vi.fn(async (listener: FsChangeListener) => {
      fs.listener = listener
      return () => { fs.listener = undefined }
    }),
  }
})

import { FileSystemAdapter } from '../adapters/FileSystemAdapter'
import { markSelfWrite } from '../tauriFs'

function entry(title: string): FileEntryWithContent {
  const event: CalendarEvent = {
    id: 'external', title, startTime: 100, endTime: 200,
    color: 'stone', categoryId: 'stone', createdAt: 100, updatedAt: 200,
  }
  return {
    path: '/data/events/2026/11/external.json', modified: 200,
    content: JSON.stringify({ schemaVersion: 1, type: 'event', data: event }),
  }
}

function notifyChange() {
  expect(fs.listener).toBeDefined()
  fs.listener?.({ kind: 'modify', path: '/data/events/2026/11/external.json' })
}

describe('FileSystemAdapter file watcher', () => {
  let adapter: FileSystemAdapter
  let changed: ReturnType<typeof vi.fn<() => void>>
  let clock = 1_000_000

  beforeEach(async () => {
    vi.useFakeTimers()
    clock += 10_000
    vi.setSystemTime(clock)
    fs.readDirWithContent.mockReset().mockResolvedValue([entry('external update')])
    adapter = new FileSystemAdapter()
    adapter.setRootPath('/data')
    changed = vi.fn()
    await adapter.startWatching(changed)
  })

  afterEach(async () => {
    await adapter.stopWatching()
    vi.useRealTimers()
  })

  it('loads an external update after the self-write window without another filesystem event', async () => {
    markSelfWrite()
    notifyChange()
    await vi.advanceTimersByTimeAsync(1_499)
    expect(fs.readDirWithContent).not.toHaveBeenCalled()

    await vi.advanceTimersByTimeAsync(251)
    expect(fs.readDirWithContent).toHaveBeenCalledTimes(1)
    expect(await adapter.events.get('external')).toMatchObject({ title: 'external update' })
    expect(changed).toHaveBeenCalledTimes(1)
    await vi.advanceTimersByTimeAsync(5_000)
    expect(fs.readDirWithContent).toHaveBeenCalledTimes(1)
  })

  it('keeps one pending scan and waits for the latest self-write to settle', async () => {
    markSelfWrite()
    notifyChange()
    await vi.advanceTimersByTimeAsync(1_000)
    markSelfWrite()
    notifyChange()
    notifyChange()
    await vi.advanceTimersByTimeAsync(1_499)
    expect(fs.readDirWithContent).not.toHaveBeenCalled()

    await vi.advanceTimersByTimeAsync(251)
    expect(fs.readDirWithContent).toHaveBeenCalledTimes(1)
    expect(changed).toHaveBeenCalledTimes(1)
  })

  it('retries a stale in-flight scan after self-writing, then applies the fresh snapshot', async () => {
    let finishScan: ((entries: FileEntryWithContent[]) => void) | undefined
    fs.readDirWithContent.mockImplementationOnce(() => new Promise((resolve) => { finishScan = resolve }))
    notifyChange()
    await vi.advanceTimersByTimeAsync(250)
    expect(fs.readDirWithContent).toHaveBeenCalledTimes(1)

    markSelfWrite()
    finishScan?.([entry('stale snapshot')])
    await vi.advanceTimersByTimeAsync(0)
    expect(changed).not.toHaveBeenCalled()
    expect(await adapter.events.get('external')).toBeUndefined()

    await vi.advanceTimersByTimeAsync(1_750)
    expect(fs.readDirWithContent).toHaveBeenCalledTimes(2)
    expect(await adapter.events.get('external')).toMatchObject({ title: 'external update' })
    expect(changed).toHaveBeenCalledTimes(1)
  })

  it('cancels a deferred scan when watching stops', async () => {
    markSelfWrite()
    notifyChange()
    await vi.advanceTimersByTimeAsync(250)
    await adapter.stopWatching()
    await vi.advanceTimersByTimeAsync(5_000)
    expect(fs.readDirWithContent).not.toHaveBeenCalled()
    expect(changed).not.toHaveBeenCalled()
  })
})
