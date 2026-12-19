import { useEffect, useState } from 'react'
import { Minus, Square, Copy, X, Maximize2, Minimize2 } from 'lucide-react'
import { getCurrentWindow } from '@tauri-apps/api/window'
import { isTauriDesktop } from '@/lib/platform'

const BTN_BASE =
  'w-8 h-8 flex items-center justify-center rounded-lg text-text-tertiary transition-colors cursor-pointer'

interface WindowControlsProps {
  /**
   * 是否在最小化左侧插入「全屏」按钮。
   *
   * 主窗口默认不开：它是常驻的主界面，用户要全屏直接双击标题栏（系统行为）。
   * 独立设置窗口开：它是用户主动拉出来的工具窗口，全屏是明确需求。
   */
  fullscreenToggle?: boolean
}

/**
 * 自绘窗口控制按钮（全屏 / 最小化 / 最大化-还原 / 关闭）。
 *
 * 仅在 Tauri 桌面端渲染——网页端返回 null（它没有自绘标题栏）。
 * 配合 `tauri.conf.json` 的 `decorations: false` 与顶栏上的 `data-tauri-drag-region`，
 * 把原生标题栏那一行并入应用顶栏。无分隔线，关闭键悬停实心系统红 + 白 ✕。
 */
export function WindowControls({ fullscreenToggle = false }: WindowControlsProps) {
  const [maximized, setMaximized] = useState(false)
  const [fullscreen, setFullscreen] = useState(false)

  useEffect(() => {
    if (!isTauriDesktop()) return
    const win = getCurrentWindow()
    let unlisten: (() => void) | undefined
    let disposed = false
    const sync = () => {
      win.isMaximized().then((value) => { if (!disposed) setMaximized(value) }).catch(() => {})
      win.isFullscreen().then((value) => { if (!disposed) setFullscreen(value) }).catch(() => {})
    }
    sync()
    win.onResized(sync).then((unsubscribe) => {
      if (disposed) unsubscribe()
      else unlisten = unsubscribe
    }).catch(() => {})
    return () => {
      disposed = true
      unlisten?.()
    }
  }, [])

  if (!isTauriDesktop()) return null

  const win = getCurrentWindow()
  return (
    <div className="flex items-center gap-0.5 ml-1">
      {fullscreenToggle && (
        <button
          type="button"
          onClick={() => { win.setFullscreen(!fullscreen).catch(() => {}) }}
          className={`${BTN_BASE} hover:text-text-primary hover:bg-surface-hover`}
          aria-label={fullscreen ? '退出全屏' : '全屏'}
        >
          {fullscreen
            ? <Minimize2 size={14} strokeWidth={1.75} />
            : <Maximize2 size={14} strokeWidth={1.75} />}
        </button>
      )}
      <button
        type="button"
        onClick={() => { win.minimize().catch(() => {}) }}
        className={`${BTN_BASE} hover:text-text-primary hover:bg-surface-hover`}
        aria-label="最小化"
      >
        <Minus size={16} strokeWidth={1.75} />
      </button>
      <button
        type="button"
        onClick={() => {
          void win.toggleMaximize()
            .then(() => win.isMaximized())
            .then(setMaximized)
            .catch((error: unknown) => console.error('[WindowControls] 切换最大化失败', error))
        }}
        className={`${BTN_BASE} hover:text-text-primary hover:bg-surface-hover`}
        aria-label={maximized ? '还原' : '最大化'}
      >
        {maximized
          ? <Copy size={13} strokeWidth={1.75} />
          : <Square size={13} strokeWidth={1.75} />}
      </button>
      <button
        type="button"
        onClick={() => { win.close().catch(() => {}) }}
        className={`${BTN_BASE} window-close-button duration-75`}
        aria-label="关闭"
      >
        <X size={16} strokeWidth={2} />
      </button>
    </div>
  )
}
