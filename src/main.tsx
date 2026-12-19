import { StrictMode } from 'react'
import { useCategoryStore } from '@/stores/categoryStore'
import { installCategoryColors } from '@/lib/categoryColors'
import { createRoot } from 'react-dom/client'
import { getAdapter } from '@/data/adapterFactory'
import { initRepositories } from '@/data/getRepositories'
import { useEventStore } from '@/stores/eventStore'
import { getWeekStart } from '@/domain/time'
import { installBuiltinPlugins } from '@/plugins'
import type { FileSystemAdapter } from '@/data/adapters/FileSystemAdapter'
import './index.css'
import './styles/tokens.css'
import App from './App.tsx'

/** 启动失败时:强制显示 splash 内容(绕过 300ms 延迟浮现)并写出错误,避免静默白屏。 */
function showSplashError(message: string) {
  const splash = document.getElementById('splash-screen')
  if (splash) splash.classList.add('splash-error')
  const labelEl = document.getElementById('splash-label')
  if (labelEl) labelEl.textContent = message
}

/**
 * 全局错误兜底。ErrorBoundary 只接得住 React 渲染期错误;异步 Promise、事件
 * 回调、文件监听回调里的抛错会绕过它,在 Tauri WebView 里表现为白屏"崩溃"。
 * 这里统一记录,既保证可观测,也阻止未处理 rejection 冒泡成默认崩溃行为。
 */
function installGlobalErrorHandlers() {
  window.addEventListener('error', (e) => {
    console.error('[GlobalError]', e.error ?? e.message)
  })
  window.addEventListener('unhandledrejection', (e) => {
    console.error('[UnhandledRejection]', e.reason)
    e.preventDefault()
  })
}

async function bootstrap() {
  installGlobalErrorHandlers()

  // 插件注册表必须在首次渲染前填充，否则首帧拿不到插件路由 / 导航
  installBuiltinPlugins()

  const adapter = await getAdapter()
  initRepositories(adapter)
  installCategoryColors(useCategoryStore)

  // 开发服务器：事件表为空时播种 28 天模板数据（生产构建里被 DEV 守卫消除）
  if (import.meta.env.DEV) {
    const { seedDemoData } = await import('@/data/seedDemoData')
    await seedDemoData()
  }

  // 桌面默认周视图直接使用已读入的内存索引。跳过空路由和空日历两次绘制。
  // 月视图、设置窗口和指定日期的深链仍交给原来的路由处理。
  if (adapter.storagePath && !window.location.hash && localStorage.getItem('cailens-default-view') !== 'month') {
    window.history.replaceState(window.history.state, '', '#/week')
    // 首屏只消费已读入的当周候选；后台补齐完成后 reloadVisible 会纠正。
    await useEventStore.getState().loadWeek(getWeekStart(new Date(), 1), { allowPartial: true })
  }

  createRoot(document.getElementById('root')!).render(
    <StrictMode>
      <App />
    </StrictMode>,
  )

  // 立即挂载文件监听。当周数据已读入内存 —— 其余历史在后台按月份分批补齐,
  // 批间让出主线程,不挡点击;补完后再静默刷新当前视图为完整数据。
  if (adapter.storagePath && !window.location.hash.startsWith('#/settings-window')) {
    const fsAdapter = adapter as FileSystemAdapter
    useEventStore.getState().setHistoryProgress({ loaded: 0, total: 0 })
    // Register the shared load synchronously so mount effects cannot start a full scan.
    const afterFirstFrame = new Promise<void>((resolve) => {
      const timeout = window.setTimeout(resolve, 300)
      window.requestAnimationFrame(() => {
        window.clearTimeout(timeout)
        window.setTimeout(resolve, 0)
      })
    })
    fsAdapter.loadRemainingEvents(
      () => {
        void useEventStore.getState().reloadVisible()
          .finally(() => useEventStore.getState().setHistoryProgress(null))
      },
      (progress) => useEventStore.getState().setHistoryProgress(progress),
      afterFirstFrame,
    ).catch((err) => {
      console.error('[LoadEvents]', err)
      const detail = err instanceof Error ? err.message : String(err)
      useEventStore.getState().setHistoryProgress(null)
      useEventStore.setState({ loadError: `历史事件补全失败：${detail}` })
    })
    import('./stores/watchdog')
      .then(({ startFsWatcher }) => startFsWatcher(fsAdapter))
      .catch((err) => console.error('[FsWatcher]', err))
  }
}

bootstrap().catch((err) => {
  console.error('[Bootstrap]', err)
  showSplashError(err instanceof Error ? `启动失败：${err.message}` : '启动失败，请重启应用')
})
