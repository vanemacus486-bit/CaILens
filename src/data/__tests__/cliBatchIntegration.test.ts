/// <reference types="node" />
import { execFile } from 'node:child_process'
import { mkdir, mkdtemp, readFile, readdir, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { promisify } from 'node:util'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { CalendarEvent } from '@/domain/event'
import type { Project } from '@/domain/project'
import type { Todo, TodoList } from '@/domain/todo'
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
import { ProjectRepository } from '../projectRepository'
import { TodoRepository } from '../todoRepository'

const runFile = promisify(execFile)
const cli = path.resolve('bin/cailens.js')
const start = '2026-11-14T10:00:00+08:00'
const end = '2026-11-14T11:00:00+08:00'
const updatedEnd = '2026-11-14T11:30:00+08:00'
const sentinelProject: Project = {
  id: 'sentinel-project', name: '保留项目', categoryId: 'sage', status: 'active',
  description: '原有项目', totalMinutes: 42, eventCount: 2, useCount: 3, lastUsedAt: 100,
  sortOrder: 4, createdAt: 100, updatedAt: 100, dailyRepeat: false, deletedAt: null,
}
const sentinelList: TodoList = {
  id: 'sentinel-list', name: '保留清单', categoryId: null, sortOrder: 4,
  createdAt: 100, updatedAt: 100, deletedAt: null,
}
const sentinelTodo: Todo = {
  id: 'sentinel-todo', listId: sentinelList.id, title: '保留待办', description: '原有待办',
  status: 'todo', priority: 'low', domain: null, dueDate: null, sortOrder: 4,
  projectId: sentinelProject.id, categoryId: 'sage', createdAt: 100, updatedAt: 100,
  completedAt: null, repeatPattern: null, goalId: null, isStarred: true,
  archivedAt: null, deletedAt: null,
}
const sentinelEvent: CalendarEvent = {
  id: 'sentinel-event', title: '保留记录', startTime: 100, endTime: 200,
  color: 'sage', categoryId: 'sage', projectId: sentinelProject.id,
  description: '原有事件', createdAt: 100, updatedAt: 100,
}

interface Operation {
  command: string
  as?: string
  options: Record<string, string>
}

interface MutationData {
  changed: boolean
  persisted: boolean
  dryRun: boolean
  project?: Project
  todoList?: TodoList
  todo?: Todo
  event?: CalendarEvent
}

interface BatchResult {
  ok: boolean
  command: string
  data: {
    dryRun: boolean
    total: number
    applied: number
    atomic: boolean
    results: { index: number; as?: string; result: { ok: boolean; command: string; data: MutationData } }[]
  }
}

function linkedOperations(): Operation[] {
  return [
    { command: 'project-create', as: 'p', options: { name: '批量项目', category: 'accent' } },
    { command: 'todo-list-create', as: 'l', options: { name: '批量清单' } },
    { command: 'todo-create', as: 't', options: { title: '批量待办', project: '$p', list: '$l' } },
    { command: 'event-create', as: 'e', options: { title: '批量事件', project: '$p', start, end } },
    { command: 'todo-update', options: { id: '$t', status: 'done', description: '保留字面 $p' } },
    { command: 'event-update', options: { id: '$e', title: '新标题', end: updatedEnd } },
    { command: 'project-update', options: { id: '$p', description: '批量更新项目' } },
    { command: 'todo-list-update', options: { id: '$l', name: '更新清单' } },
  ]
}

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

// Include directories and raw bytes so failed preflight/dry-run also catch new files,
// leftover locks/temp files, and formatting changes to otherwise equivalent JSON.
async function diskSnapshot(root: string, prefix = ''): Promise<Record<string, string>> {
  const snapshot: Record<string, string> = {}
  for (const item of await readdir(root, { withFileTypes: true })) {
    const name = prefix + item.name
    const file = path.join(root, item.name)
    if (item.isDirectory()) {
      snapshot[`${name}/`] = 'directory'
      Object.assign(snapshot, await diskSnapshot(file, `${name}/`))
    } else if (item.isFile()) snapshot[name] = (await readFile(file)).toString('base64')
  }
  return snapshot
}

describe('real batch CLI files loaded through the adapter fs-change bridge', () => {
  let fixture: string
  let root: string
  let planFile: string
  let adapter: FileSystemAdapter
  let projects: ProjectRepository
  let todos: TodoRepository
  let events: EventRepository
  let reloadFinished: (() => void) | undefined
  let reloadCount: number

  beforeEach(async () => {
    fixture = await mkdtemp(path.join(tmpdir(), 'cailens-cli-batch-integration-'))
    root = path.join(fixture, 'data')
    planFile = path.join(fixture, '批量 计划.json')
    await mkdir(root)
    for (const [type, data] of [
      ['categories', [{ id: 'accent', name: '工作', folders: [], weeklyBudget: 0 }]],
      ['projects', [sentinelProject]],
      ['todos', [sentinelTodo]],
      ['todoLists', [sentinelList]],
    ] as const) {
      await writeFile(path.join(root, `${type}.json`), JSON.stringify({ schemaVersion: 1, type, data }, null, 2) + '\n')
    }
    await mkdir(path.join(root, 'events'))
    await writeFile(path.join(root, 'events', 'sentinel.json'), JSON.stringify({
      schemaVersion: 1, type: 'event', data: sentinelEvent,
    }, null, 2) + '\n')
    await writeFile(path.join(root, 'sentinel.bin'), new Uint8Array([0, 255, 13, 10, 128]))
    fs.readDirWithContent.mockReset().mockImplementation(scan)
    adapter = new FileSystemAdapter()
    adapter.setRootPath(root)
    projects = new ProjectRepository(adapter)
    todos = new TodoRepository(adapter)
    events = new EventRepository(adapter)
    await adapter.fullScan()
    fs.readDirWithContent.mockClear()
    reloadCount = 0
    await adapter.startWatching(() => {
      reloadCount++
      reloadFinished?.()
    })
  })

  afterEach(async () => {
    await adapter.stopWatching()
    reloadFinished = undefined
    // fixture is the exact directory returned by mkdtemp for this test.
    await rm(fixture, { recursive: true, force: true })
  })

  async function writePlan(operations: Operation[]) {
    // Keep the plan outside the watched data source and its byte snapshot.
    await writeFile(planFile, JSON.stringify({ version: 1, operations }), 'utf8')
  }

  async function batch(operations: Operation[], dryRun = false): Promise<BatchResult> {
    await writePlan(operations)
    const { stdout, stderr } = await runFile(process.execPath, [
      cli, 'batch', `source=${root}`, `file=${planFile}`, ...(dryRun ? ['dry-run=true'] : []),
    ])
    expect(stderr).toBe('')
    const result: BatchResult = JSON.parse(stdout)
    expect(result).toMatchObject({
      ok: true, command: 'batch',
      data: { dryRun, total: operations.length, applied: dryRun ? 0 : operations.length, atomic: false },
    })
    expect(result.data.results).toHaveLength(operations.length)
    for (const [index, item] of result.data.results.entries()) {
      expect(item).toMatchObject({
        index,
        result: { ok: true, command: operations[index].command, data: { changed: true, persisted: !dryRun, dryRun } },
      })
      expect(item.as).toBe(operations[index].as)
    }
    return result
  }

  async function notifyAndReload() {
    expect(fs.listener).toBeDefined()
    // The native watcher notification is simulated; this does not assert GUI ack.
    await new Promise<void>((resolve) => {
      reloadFinished = resolve
      fs.listener?.({ kind: 'modify', path: root })
    })
    reloadFinished = undefined
    expect(await projects.getById(sentinelProject.id)).toEqual(sentinelProject)
    expect(await todos.getById(sentinelTodo.id)).toEqual(sentinelTodo)
    expect(await events.getById(sentinelEvent.id)).toEqual(sentinelEvent)
    expect(await adapter.todoLists.get(sentinelList.id)).toEqual(sentinelList)
  }

  function assertLinkedResults(result: BatchResult) {
    const rows = result.data.results.map((item) => item.result.data)
    const project = rows[0].project!
    const list = rows[1].todoList!
    const todo = rows[2].todo!
    const event = rows[3].event!
    for (const record of [project, list, todo, event]) expect(record.id).toEqual(expect.any(String))
    expect(new Set([project.id, list.id, todo.id, event.id]).size).toBe(4)
    expect(todo).toMatchObject({ projectId: project.id, listId: list.id, status: 'todo', completedAt: null })
    expect(event).toMatchObject({ projectId: project.id, title: '批量事件' })
    expect(rows[4].todo).toMatchObject({
      id: todo.id, projectId: project.id, listId: list.id, status: 'done',
      description: '保留字面 $p', createdAt: todo.createdAt,
    })
    expect(rows[4].todo?.completedAt).toBeGreaterThan(0)
    expect(rows[5].event).toMatchObject({
      id: event.id, projectId: project.id, title: '新标题', endTime: Date.parse(updatedEnd), createdAt: event.createdAt,
    })
    expect(rows[6].project).toMatchObject({ id: project.id, description: '批量更新项目', createdAt: project.createdAt })
    expect(rows[7].todoList).toMatchObject({ id: list.id, name: '更新清单', createdAt: list.createdAt })
    return { project: rows[6].project!, list: rows[7].todoList!, todo: rows[4].todo!, event: rows[5].event! }
  }

  it('loads generated aliases, cross-record links and later updates from one real file batch', async () => {
    const sentinelBytes = await readFile(path.join(root, 'events', 'sentinel.json'))
    const result = await batch(linkedOperations())
    const records = assertLinkedResults(result)
    expect(await projects.getById(records.project.id)).toBeUndefined()
    expect(await todos.getById(records.todo.id)).toBeUndefined()
    expect(await events.getById(records.event.id)).toBeUndefined()
    expect(await adapter.todoLists.get(records.list.id)).toBeUndefined()
    expect(reloadCount).toBe(0)

    await notifyAndReload()
    expect(await projects.getById(records.project.id)).toEqual(records.project)
    expect(await todos.getById(records.todo.id)).toEqual(records.todo)
    expect(await events.getById(records.event.id)).toEqual(records.event)
    expect(await adapter.todoLists.get(records.list.id)).toEqual(records.list)
    expect(await adapter.projects.get(records.project.id)).toEqual(records.project)
    expect(await adapter.todos.get(records.todo.id)).toEqual(records.todo)
    expect(await adapter.events.get(records.event.id)).toEqual(records.event)
    expect(await projects.getAll()).toHaveLength(2)
    expect(await todos.getAll()).toHaveLength(2)
    expect(await events.getAll()).toHaveLength(2)
    expect(await adapter.todoLists.getAll()).toHaveLength(2)
    expect(await readFile(path.join(root, 'events', 'sentinel.json'))).toEqual(sentinelBytes)
    expect(Array.from(await readFile(path.join(root, 'sentinel.bin')))).toEqual([0, 255, 13, 10, 128])
    expect(reloadCount).toBe(1)
    expect(fs.readDirWithContent).toHaveBeenCalledExactlyOnceWith(root.replace(/\\/g, '/'))
  }, 10_000)

  it('leaves every sentinel byte and directory unchanged when a late preflight step fails', async () => {
    const before = await diskSnapshot(root)
    const operations = [
      ...linkedOperations(),
      { command: 'project-update', options: { id: sentinelProject.id, name: '不应修改已有项目' } },
      { command: 'todo-update', options: { id: sentinelTodo.id, status: 'done' } },
      { command: 'event-update', options: { id: sentinelEvent.id, title: '不应修改已有记录' } },
      { command: 'event-update', options: { id: 'missing-event', title: '不应落盘' } },
    ]
    await writePlan(operations)
    const failure = await runFile(process.execPath, [cli, 'batch', `source=${root}`, `file=${planFile}`])
      .then(() => { throw new Error('Expected batch preflight failure') }, (error: { code: number; stdout: string; stderr: string }) => error)
    expect(failure).toMatchObject({ code: 4, stdout: '' })
    expect(JSON.parse(failure.stderr)).toMatchObject({
      ok: false,
      error: { code: 'NOT_FOUND', details: { phase: 'preflight', failedIndex: operations.length - 1, applied: 0 } },
    })
    expect(await diskSnapshot(root)).toEqual(before)
    await notifyAndReload()
    expect(await projects.getAll()).toEqual([sentinelProject])
    expect(await todos.getAll()).toEqual([sentinelTodo])
    expect(await events.getAll()).toEqual([sentinelEvent])
    expect(await adapter.todoLists.getAll()).toEqual([sentinelList])
    expect(reloadCount).toBe(1)
  }, 10_000)

  it('simulates linked creates and updates during dry-run without writing any storage bytes', async () => {
    const before = await diskSnapshot(root)
    const records = assertLinkedResults(await batch(linkedOperations(), true))
    expect(await diskSnapshot(root)).toEqual(before)
    expect(reloadCount).toBe(0)
    await notifyAndReload()
    expect(await projects.getById(records.project.id)).toBeUndefined()
    expect(await todos.getById(records.todo.id)).toBeUndefined()
    expect(await events.getById(records.event.id)).toBeUndefined()
    expect(await adapter.todoLists.get(records.list.id)).toBeUndefined()
    expect(await projects.getAll()).toEqual([sentinelProject])
    expect(await todos.getAll()).toEqual([sentinelTodo])
    expect(await events.getAll()).toEqual([sentinelEvent])
    expect(await adapter.todoLists.getAll()).toEqual([sentinelList])
    expect(fs.readDirWithContent).toHaveBeenCalledExactlyOnceWith(root.replace(/\\/g, '/'))
  }, 10_000)
})
