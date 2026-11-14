/// <reference types="node" />
import { execFile } from 'node:child_process'
import { mkdtemp, readFile, readdir, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { promisify } from 'node:util'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { FileEntryWithContent, FsChangeListener } from '../tauriFs'

const fs = vi.hoisted(() => ({
  listener: undefined as FsChangeListener | undefined,
  readDirWithContent: vi.fn<(root: string) => Promise<FileEntryWithContent[]>>(),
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
import { EventRepository } from '../eventRepository'

const runFile = promisify(execFile)
const cli = path.resolve('bin/cailens.js')
const start = '2026-11-14T09:00:00+08:00'
const end = '2026-11-14T10:00:00+08:00'
const updatedEnd = '2026-11-14T11:00:00+08:00'

async function scan(root: string): Promise<FileEntryWithContent[]> {
  const entries: FileEntryWithContent[] = []
  for (const item of await readdir(root, { withFileTypes: true })) {
    const file = path.join(root, item.name)
    if (item.isDirectory()) entries.push(...await scan(file))
    else if (item.isFile() && item.name.endsWith('.json')) {
      entries.push({ path: file, modified: 0, content: await readFile(file, 'utf8') })
    }
  }
  return entries
}

describe('real CLI writes loaded by the desktop adapter watcher', () => {
  let root: string
  let adapter: FileSystemAdapter
  let repository: EventRepository
  let reloadFinished: (() => void) | undefined
  let reloadCount: number

  beforeEach(async () => {
    root = await mkdtemp(path.join(tmpdir(), 'cailens-cli-adapter-'))
    await writeFile(path.join(root, 'categories.json'), JSON.stringify({
      schemaVersion: 1,
      type: 'categories',
      data: ['stone', 'sage'].map((id) => ({ id, name: id, folders: [], weeklyBudget: 0 })),
    }))
    fs.readDirWithContent.mockReset().mockImplementation(scan)
    adapter = new FileSystemAdapter()
    adapter.setRootPath(root)
    repository = new EventRepository(adapter)
    reloadCount = 0
    await adapter.startWatching(() => {
      reloadCount++
      reloadFinished?.()
    })
  })

  afterEach(async () => {
    await adapter.stopWatching()
    reloadFinished = undefined
    // root is the exact directory returned by mkdtemp for this test.
    await rm(root, { recursive: true, force: true })
  })

  async function mutate(command: string, ...args: string[]) {
    const { stdout, stderr } = await runFile(process.execPath, [cli, command, `source=${root}`, ...args])
    expect(stderr).toBe('')
    expect(JSON.parse(stdout)).toMatchObject({ ok: true, command, data: { changed: true, persisted: true } })
  }

  async function notifyAndReload() {
    expect(fs.listener).toBeDefined()
    await new Promise<void>((resolve) => {
      reloadFinished = resolve
      fs.listener?.({ kind: 'modify', path: root })
    })
    reloadFinished = undefined
  }

  it('loads create/update/soft-delete/restore from actual CLI event files', async () => {
    const id = 'cli-adapter-integration'
    await mutate('event-create', `id=${id}`, 'title=CLI created', `start=${start}`, `end=${end}`, 'category=stone')
    expect(await adapter.events.get(id)).toBeUndefined()
    await notifyAndReload()
    const created = await repository.getById(id)
    expect(created).toMatchObject({
      id, title: 'CLI created', startTime: Date.parse(start), endTime: Date.parse(end),
      color: 'stone', categoryId: 'stone',
    })
    expect((await adapter.categories.getAll()).map((category) => category.id)).toEqual(expect.arrayContaining(['stone', 'sage']))

    await mutate('event-update', `id=${id}`, 'title=CLI updated', `end=${updatedEnd}`, 'category=sage')
    await notifyAndReload()
    const updated = await repository.getById(id)
    expect(updated).toMatchObject({
      id, title: 'CLI updated', startTime: Date.parse(start), endTime: Date.parse(updatedEnd),
      color: 'sage', categoryId: 'sage', createdAt: created?.createdAt,
    })
    expect(updated?.updatedAt).toBeGreaterThan(created?.updatedAt ?? 0)

    await mutate('event-delete', `id=${id}`)
    await notifyAndReload()
    expect(await repository.getById(id)).toBeUndefined()
    expect(await repository.getAll()).toEqual([])
    const deleted = await adapter.events.get(id)
    expect(deleted?.deletedAt).toBeGreaterThan(0)
    expect(deleted).toMatchObject({ id, title: 'CLI updated', createdAt: created?.createdAt })
    expect((await scan(root)).filter((entry) => JSON.parse(entry.content).type === 'event')).toHaveLength(1)

    await mutate('event-restore', `id=${id}`)
    await notifyAndReload()
    const restored = await repository.getById(id)
    expect(restored).toMatchObject({
      id, title: 'CLI updated', endTime: Date.parse(updatedEnd), createdAt: created?.createdAt,
    })
    expect(restored).not.toHaveProperty('deletedAt')
    expect(restored?.updatedAt).toBeGreaterThan(deleted?.updatedAt ?? 0)
    expect(await repository.getAll()).toHaveLength(1)
    expect(reloadCount).toBe(4)
    expect(fs.readDirWithContent).toHaveBeenCalledTimes(4)
  }, 15_000)
})
