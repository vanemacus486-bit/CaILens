/**
 * # watchdog — 文件系统变更监听 → Store 自动刷新
 *
 * 当用户直接在文件夹中修改 todos.json / events.json 等数据文件时，
 * FileSystemAdapter 能监听到变更并更新内存索引，但 Zustand stores
 * 不会自动感知。此模块连接两端。
 */

import type { FileSystemAdapter } from '@/data/adapters/FileSystemAdapter'
import { clearEventCache } from './eventStore'
import { useCategoryStore } from './categoryStore'
import { useEventStore } from './eventStore'
import { useTodoStore } from './todoStore'
import { useTodoListStore } from './todoListStore'
import { useProjectStore } from './projectStore'
import { useAppSettingsStore } from './settingsStore'
import { showErrorSnackbar } from '@/components/ui/snackbar'

/**
 * 挂起文件系统监听，数据变更时自动刷新所有相关 store。
 *
 * 在 App 启动时（main.tsx bootstrap）调用一次即可。
 */
export async function startFsWatcher(adapter: FileSystemAdapter): Promise<void> {
  await adapter.startWatching(async () => {
    // 清空事件缓存，确保下次读取从磁盘重新加载
    clearEventCache()

    // 并行刷新各 store（各自从已更新的 MemoryIndex 读取）。
    // 事件用 reloadVisible 而非 loadAllEvents —— 后者只更新 allEvents（统计用），
    // 当前周视图读的是 events，外部改文件时不会刷新（与本模块「外部编辑即时同步」
    // 的职责相悖）。reloadVisible 会同时刷新可见周/区间 + allEvents。
    await Promise.all([
      useCategoryStore.getState().loadCategories(),
      useAppSettingsStore.getState().loadSettings().catch((error: unknown) => {
        console.error('[watchdog] settings refresh failed', error)
        showErrorSnackbar('设置刷新失败，请重新打开设置后重试')
      }),
      useTodoStore.getState().loadTodos().catch(() => {}),
      useTodoListStore.getState().loadLists().catch(() => {}),
      useProjectStore.getState().loadAll().catch(() => {}),
      useEventStore.getState().reloadVisible().catch(() => {}),
    ])
  })
}
