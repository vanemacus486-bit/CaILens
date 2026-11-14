/// <reference types="node" />
import { execFile } from 'node:child_process'
import { mkdtemp, readFile, readdir, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { promisify } from 'node:util'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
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
import { ProjectRepository } from '../projectRepository'
import { TodoRepository } from '../todoRepository'
import { TodoListRepository } from '../todoListRepository'

const runFile = promisify(execFile)
const cli = path.resolve('bin/cailens.js')
const sentinelProject: Project = {
  id: 'sentinel-project', name: '保留项目', categoryId: 'sage', status: 'active',
  description: '原有项目', totalMinutes: 42, eventCount: 2, useCount: 3, lastUsedAt: 100,
  sortOrder: 4, createdAt: 100, updatedAt: 100, dailyRepeat: false, deletedAt: null,
}
const sentinelList: TodoList = {
  id: 'sentinel-list', name: '保留清单', categoryId: null, sortOrder: 4,
  createdAt: 100, updatedAt: 100, deletedAt: null,
}
const defaultList: TodoList = { ...sentinelList, id: 'default', name: '默认', sortOrder: -1 }
const sentinelTodo: Todo = {
  id: 'sentinel-todo', listId: sentinelList.id, title: '保留待办', description: '原有待办',
  status: 'todo', priority: 'low', domain: null, dueDate: null, sortOrder: 4,
  projectId: sentinelProject.id, categoryId: 'sage', createdAt: 100, updatedAt: 100,
  completedAt: null, repeatPattern: null, goalId: null, isStarred: true,
  archivedAt: null, deletedAt: null,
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

describe('real planning CLI writes loaded by the desktop adapter watcher', () => {
  let root: string
  let adapter: FileSystemAdapter
  let projects: ProjectRepository
  let todos: TodoRepository
  let lists: TodoListRepository
  let reloadFinished: (() => void) | undefined
  let reloadCount: number

  beforeEach(async () => {
    root = await mkdtemp(path.join(tmpdir(), 'cailens-cli-planning-'))
    for (const [type, data] of [
      ['categories', [{ id: 'accent', name: '工作', folders: [], weeklyBudget: 0 }]],
      ['projects', [sentinelProject]],
      ['todos', [sentinelTodo]],
      ['todoLists', [defaultList, sentinelList]],
    ] as const) {
      await writeFile(path.join(root, `${type}.json`), JSON.stringify({ schemaVersion: 1, type, data }))
    }
    fs.readDirWithContent.mockReset().mockImplementation(scan)
    adapter = new FileSystemAdapter()
    adapter.setRootPath(root)
    projects = new ProjectRepository(adapter)
    todos = new TodoRepository(adapter)
    lists = new TodoListRepository(adapter)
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

  async function assertSentinelsOnDisk() {
    for (const [type, sentinel] of [
      ['projects', sentinelProject], ['todos', sentinelTodo], ['todoLists', sentinelList],
    ] as const) {
      const envelope = JSON.parse(await readFile(path.join(root, `${type}.json`), 'utf8'))
      expect(envelope).toMatchObject({ schemaVersion: 1, type })
      expect(envelope.data).toContainEqual(sentinel)
    }
  }

  async function mutate(command: string, ...args: string[]) {
    const { stdout, stderr } = await runFile(process.execPath, [cli, command, `source=${root}`, ...args])
    expect(stderr).toBe('')
    expect(JSON.parse(stdout)).toMatchObject({ ok: true, command, data: { changed: true, persisted: true } })
    await assertSentinelsOnDisk()
  }

  async function notifyAndReload() {
    expect(fs.listener).toBeDefined()
    await new Promise<void>((resolve) => {
      reloadFinished = resolve
      fs.listener?.({ kind: 'modify', path: root })
    })
    reloadFinished = undefined
    expect(await projects.getById(sentinelProject.id)).toEqual(sentinelProject)
    expect(await todos.getById(sentinelTodo.id)).toEqual(sentinelTodo)
    expect(await lists.getById(sentinelList.id)).toEqual(sentinelList)
  }

  it('keeps files unchanged when deleting the default list or a list with a live todo', async () => {
    await mutate('todo-list-create', 'id=l', 'name=清单')
    await mutate('todo-create', 'id=t', 'title=待办', 'list=l')
    await notifyAndReload()

    const files = ['projects.json', 'todos.json', 'todoLists.json']
    const before = await Promise.all(files.map((file) => readFile(path.join(root, file), 'utf8')))
    for (const id of ['default', 'l']) {
      await expect(runFile(process.execPath, [cli, 'todo-list-delete', `source=${root}`, `id=${id}`]))
        .rejects.toMatchObject({
          code: 2, stdout: '', stderr: expect.stringContaining('"code":"INVALID_ARGUMENT"'),
        })
      expect(await Promise.all(files.map((file) => readFile(path.join(root, file), 'utf8')))).toEqual(before)
      await assertSentinelsOnDisk()
    }

    await notifyAndReload()
    expect(await lists.getById('default')).toEqual(defaultList)
    expect(await lists.getById('l')).toMatchObject({ id: 'l', name: '清单' })
    expect(await todos.getById('t')).toMatchObject({ id: 't', listId: 'l', status: 'todo' })
  }, 10_000)

  it('round-trips linked project/todo/list lifecycles without replacing same-table records', async () => {
    await mutate('project-create', 'id=p', 'name=项目', 'category=accent')
    expect(await projects.getById('p')).toBeUndefined()
    await notifyAndReload()
    const project = await projects.getById('p')
    expect(project).toMatchObject({ id: 'p', name: '项目', categoryId: 'accent', status: 'active' })

    await mutate('todo-list-create', 'id=l', 'name=清单')
    expect(await lists.getById('l')).toBeUndefined()
    await notifyAndReload()
    const list = await lists.getById('l')
    expect(list).toMatchObject({ id: 'l', name: '清单', categoryId: null })

    await mutate('todo-create', 'id=t', 'title=待办', 'project=p', 'list=l')
    expect(await todos.getById('t')).toBeUndefined()
    await notifyAndReload()
    const todo = await todos.getById('t')
    expect(todo).toMatchObject({ id: 't', title: '待办', projectId: 'p', listId: 'l', status: 'todo', completedAt: null })

    await mutate('todo-update', 'id=t', 'status=done')
    expect((await todos.getById('t'))?.status).toBe('todo')
    await notifyAndReload()
    const completed = await todos.getById('t')
    expect(completed).toMatchObject({ status: 'done', createdAt: todo?.createdAt, projectId: 'p', listId: 'l' })
    expect(completed?.completedAt).toBeGreaterThan(0)

    await mutate('todo-archive', 'id=t')
    await notifyAndReload()
    expect((await todos.getById('t'))?.archivedAt).toBeGreaterThan(0)
    // Archived rows stay available to repositories; deletion alone hides a row.
    expect((await todos.getAll()).map((row) => row.id)).toContain('t')
    await mutate('todo-unarchive', 'id=t')
    await notifyAndReload()
    expect((await todos.getById('t'))?.archivedAt).toBeNull()

    await mutate('project-archive', 'id=p')
    await notifyAndReload()
    expect((await projects.getById('p'))?.status).toBe('archived')
    expect((await projects.getAll()).map((row) => row.id)).toContain('p')
    expect((await projects.getRecent()).map((row) => row.id)).not.toContain('p')
    await mutate('project-unarchive', 'id=p')
    await notifyAndReload()
    expect((await projects.getById('p'))?.status).toBe('active')
    expect((await projects.getRecent()).map((row) => row.id)).toContain('p')

    await mutate('todo-delete', 'id=t')
    await notifyAndReload()
    expect(await todos.getById('t')).toBeUndefined()
    expect((await todos.getAll()).map((row) => row.id)).toEqual([sentinelTodo.id])
    expect((await adapter.todos.get('t'))?.deletedAt).toBeGreaterThan(0)

    await mutate('todo-list-delete', 'id=l')
    await notifyAndReload()
    expect(await lists.getById('l')).toBeUndefined()
    expect((await lists.getAll()).map((row) => row.id)).not.toContain('l')
    expect((await adapter.todoLists.get('l'))?.deletedAt).toBeGreaterThan(0)
    await mutate('todo-list-restore', 'id=l')
    await notifyAndReload()
    expect(await lists.getById('l')).toMatchObject({ id: 'l', name: '清单', createdAt: list?.createdAt })
    expect((await lists.getById('l'))?.deletedAt).toBeFalsy()

    await mutate('project-delete', 'id=p')
    await notifyAndReload()
    expect(await projects.getById('p')).toBeUndefined()
    expect((await projects.getAll()).map((row) => row.id)).toEqual([sentinelProject.id])
    expect((await adapter.projects.get('p'))?.deletedAt).toBeGreaterThan(0)
    await mutate('project-restore', 'id=p')
    await notifyAndReload()
    expect(await projects.getById('p')).toMatchObject({ id: 'p', name: '项目', createdAt: project?.createdAt })
    expect((await projects.getById('p'))?.deletedAt).toBeFalsy()

    await mutate('todo-restore', 'id=t')
    await notifyAndReload()
    expect(await todos.getById('t')).toMatchObject({
      id: 't', title: '待办', status: 'done', createdAt: todo?.createdAt,
      completedAt: completed?.completedAt, projectId: 'p', listId: 'l',
    })
    expect((await todos.getById('t'))?.deletedAt).toBeFalsy()
    expect(await todos.getAll()).toHaveLength(2)
    expect(await projects.getAll()).toHaveLength(2)
    expect(await lists.getAll()).toHaveLength(3)
    expect(reloadCount).toBe(14)
    expect(fs.readDirWithContent).toHaveBeenCalledTimes(14)
  }, 20_000)
})
