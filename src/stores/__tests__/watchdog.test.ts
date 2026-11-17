import { beforeEach, describe, expect, it, vi } from 'vitest'
import { FileSystemAdapter } from '@/data/adapters/FileSystemAdapter'

const mocks = vi.hoisted(() => ({
  clearEventCache: vi.fn<() => void>(),
  loadTodos: vi.fn<() => Promise<void>>(),
  loadLists: vi.fn<() => Promise<void>>(),
  loadProjects: vi.fn<() => Promise<void>>(),
  reloadVisible: vi.fn<() => Promise<void>>(),
  loadSettings: vi.fn<() => Promise<void>>(),
}))

vi.mock('../eventStore', () => ({
  clearEventCache: mocks.clearEventCache,
  useEventStore: { getState: () => ({ reloadVisible: mocks.reloadVisible }) },
}))

vi.mock('../todoStore', () => ({
  useTodoStore: { getState: () => ({ loadTodos: mocks.loadTodos }) },
}))

vi.mock('../todoListStore', () => ({
  useTodoListStore: { getState: () => ({ loadLists: mocks.loadLists }) },
}))

vi.mock('../projectStore', () => ({
  useProjectStore: { getState: () => ({ loadAll: mocks.loadProjects }) },
}))

vi.mock('../settingsStore', () => ({
  useAppSettingsStore: { getState: () => ({ loadSettings: mocks.loadSettings }) },
}))
vi.mock('@/components/ui/snackbar', () => ({ showErrorSnackbar: vi.fn() }))

import { startFsWatcher } from '../watchdog'

const refreshers = ['loadTodos', 'loadLists', 'loadProjects', 'reloadVisible', 'loadSettings'] as const

beforeEach(() => {
  vi.resetAllMocks()
  for (const name of refreshers) {
    mocks[name].mockResolvedValue(undefined)
  }
})

async function registerWatcher() {
  const adapter = new FileSystemAdapter()
  const startWatching = vi.spyOn(adapter, 'startWatching').mockResolvedValue(undefined)
  await startFsWatcher(adapter)
  expect(startWatching).toHaveBeenCalledTimes(1)
  return startWatching.mock.calls[0][0]
}

describe('startFsWatcher', () => {
  it('文件变更时清除事件缓存并刷新待办、清单、项目和可见事件', async () => {
    const onChange = await registerWatcher()
    expect(mocks.clearEventCache).not.toHaveBeenCalled()
    for (const name of refreshers) {
      expect(mocks[name]).not.toHaveBeenCalled()
    }

    await onChange()

    expect(mocks.clearEventCache).toHaveBeenCalledTimes(1)
    for (const name of refreshers) {
      expect(mocks[name]).toHaveBeenCalledTimes(1)
      expect(mocks.clearEventCache.mock.invocationCallOrder[0])
        .toBeLessThan(mocks[name].mock.invocationCallOrder[0])
    }
  })

  it.each(refreshers)('%s 失败被消费且不阻止其他刷新及后续变更', async (failedRefresher) => {
    const onChange = await registerWatcher()
    mocks[failedRefresher].mockRejectedValue(new Error('refresh failed'))

    await expect(Promise.resolve(onChange())).resolves.toBeUndefined()
    await expect(Promise.resolve(onChange())).resolves.toBeUndefined()

    expect(mocks.clearEventCache).toHaveBeenCalledTimes(2)
    for (const name of refreshers) {
      expect(mocks[name]).toHaveBeenCalledTimes(2)
    }
  })
})
