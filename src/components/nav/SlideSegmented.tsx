/**
 * # SlideSegmented — 通用滑块分段切换
 *
 * 单个滑块在分段间 translateX + width 滑动（0.26s 缓动）。
 * 支持两种形态：
 *  - 纯文字（周/月）
 *  - expand：激活项展开「图标 + 文字」，未激活仅图标（日历/复盘）
 *
 * **跨实例接力（shareKey）**：日历页(CalendarHeader)与复盘页(TopNavBar)各渲染
 * 一份域切换器，切换域会导航路由 → 组件 mount/unmount，普通做法下滑块无法滑动。
 * 传相同 shareKey 时，卸载的实例把滑块屏幕坐标存入模块表，新挂载的实例据此从
 * 上一处「滑入」到自己的位置，视觉上连成一次滑动。失败时静默退化为无动画。
 */

import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import { type LucideIcon } from 'lucide-react'
import { HoverCard } from '@/components/ui/hover-card'

interface SlideItem<T extends string> {
  id: T
  label: string
  icon?: LucideIcon
}

interface Props<T extends string> {
  items: readonly SlideItem<T>[]
  value: T
  onChange: (id: T) => void
  /** 激活项展开显示文字，未激活仅图标（需配合 icon 使用） */
  expand?: boolean
  /** 跨 mount/unmount 接力滑块用的共享键（同一逻辑切换器在不同路由各一份时设相同值） */
  shareKey?: string
  /** 撑满父宽，各项等分（用于侧边栏等固定宽度容器） */
  stretch?: boolean
  /** 快捷键映射：item.id → 快捷键文字（如 'Alt+1'），会触发 HoverCard 展示 */
  shortcuts?: Record<string, string>
}

// 卸载实例 → 模块表保存滑块屏幕位置；新实例据此滑入。TTL 防陈旧。
const sharedPillRects = new Map<string, { left: number; width: number; time: number }>()
const SHARE_TTL = 1200
const EASE = 'transform 0.26s cubic-bezier(0.32,0.72,0,1), width 0.26s cubic-bezier(0.32,0.72,0,1)'

/**
 * 这些能力检测不是洁癖：`matchMedia` / `ResizeObserver` 在部分 WebView 里缺失
 * （旧 Android WebView、某些 Linux webkit 构建）。它们在本组件的 useLayoutEffect
 * 里被直接调用，一旦缺失就是 render 期 TypeError，而本组件是顶栏域切换器、
 * CompactSidebar、TopNavBar 共用的——一崩就是「顶栏出错了」。
 * 缺失时降级为「无动画 / 无快捷键提示」，而不是把整个顶栏带下水。
 */
function supportsMatchMedia(): boolean {
  return typeof window !== 'undefined' && typeof window.matchMedia === 'function'
}

function supportsResizeObserver(): boolean {
  return typeof ResizeObserver === 'function'
}

function prefersReducedMotion(): boolean {
  if (!supportsMatchMedia()) return false
  return window.matchMedia('(prefers-reduced-motion: reduce)').matches
}

export function SlideSegmented<T extends string>({ items, value, onChange, expand = false, shareKey, stretch = false, shortcuts }: Props<T>) {
  const trackRef = useRef<HTMLDivElement>(null)
  const indicatorRef = useRef<HTMLSpanElement>(null)
  const [pos, setPos] = useState<{ left: number; width: number } | null>(null)
  // entry = 接力滑入的起点（新实例从上一处屏幕位置开始）
  const [entry, setEntry] = useState<{ left: number; width: number } | null>(null)
  const [animated, setAnimated] = useState(false)
  const [showShortcutHints, setShowShortcutHints] = useState(true)

  // 含 label：语言切换只改文字不改 id，靠 id-only key 测不出按钮宽度已变，滑块会卡在旧位置
  const itemsKey = items.map((it) => `${it.id}:${it.label}`).join('|')

  useEffect(() => {
    if (!supportsMatchMedia()) return
    const mq = window.matchMedia('(max-width: 767px), (pointer: coarse)')
    const sync = () => setShowShortcutHints(!mq.matches)
    sync()
    // 老 Safari/WebView 只有 addListener/removeListener，没有 addEventListener
    if (typeof mq.addEventListener === 'function') {
      mq.addEventListener('change', sync)
      return () => mq.removeEventListener('change', sync)
    }
    mq.addListener(sync)
    return () => mq.removeListener(sync)
  }, [])

  // 测量激活按钮位置 → 定位滑块；ResizeObserver 处理字体/断点变化后的重对齐
  useLayoutEffect(() => {
    const track = trackRef.current
    if (!track) return
    const measure = () => {
      const idx = items.findIndex((it) => it.id === value)
      const btn = track.querySelectorAll<HTMLButtonElement>('[data-seg-btn]')[idx]
      if (!btn) return
      setPos({ left: btn.offsetLeft, width: btn.offsetWidth })
    }
    measure()
    if (!supportsResizeObserver()) return
    const ro = new ResizeObserver(measure)
    ro.observe(track)
    return () => ro.disconnect()
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [value, itemsKey, expand])

  // 挂载时：若有上一处保存的新鲜滑块位置，换算到本 track 局部坐标作为滑入起点
  useLayoutEffect(() => {
    if (!shareKey || prefersReducedMotion()) return
    const track = trackRef.current
    const saved = sharedPillRects.get(shareKey)
    if (track && saved && Date.now() - saved.time < SHARE_TTL) {
      sharedPillRects.delete(shareKey) // 一次性，避免无关重挂载复用
      const trackLeft = track.getBoundingClientRect().left
      setEntry({ left: saved.left - trackLeft, width: saved.width })
    }
    // 仅挂载
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  // 首帧定位后开启过渡：无 entry 直接开；有 entry 先画一帧起点再滑到 pos。
  //
  // 用 ref 锁死「每次挂载只跑一次」。原先靠 [pos, animated, entry] 三元组自身收敛，
  // 但 entry 会被 setEntry(null) 清掉、pos 又会在每次 measure 时换成新对象，
  // 两者交替变化会让这个 effect 在 setAnimated 提交前反复重入，最终抛
  // "Maximum update depth exceeded" —— 跨域切换（shareKey 接力）时必现。
  const startedRef = useRef(false)
  useLayoutEffect(() => {
    if (startedRef.current || !pos) return
    startedRef.current = true
    if (prefersReducedMotion() || !entry) {
      setAnimated(true)
      return
    }
    let raf2 = 0
    const raf1 = requestAnimationFrame(() => {
      raf2 = requestAnimationFrame(() => {
        setAnimated(true)
        setEntry(null)
      })
    })
    return () => {
      cancelAnimationFrame(raf1)
      if (raf2) cancelAnimationFrame(raf2)
    }
  }, [pos, entry])

  const shown = entry ?? pos
  const hasIndicator = shown !== null

  // 捕获已提交的实际节点；初次测量后滑块才挂载，不能在卸载时再读已清空的 ref。
  useLayoutEffect(() => {
    if (!shareKey || !hasIndicator) return
    const el = indicatorRef.current
    if (!el) return
    return () => {
      const r = el.getBoundingClientRect()
      sharedPillRects.set(shareKey, { left: r.left, width: r.width, time: Date.now() })
    }
  }, [shareKey, hasIndicator])

  return (
    <div
      ref={trackRef}
      className={`relative items-center bg-surface-sunken rounded-lg p-[3px] gap-0.5 ${stretch ? 'flex w-full' : 'inline-flex'}`}
    >
      {shown && (
        <span
          ref={indicatorRef}
          className="absolute top-[3px] bottom-[3px] left-0 rounded-md bg-surface-raised shadow-sm pointer-events-none"
          style={{
            transform: `translateX(${shown.left}px)`,
            width: shown.width,
            transition: animated ? EASE : 'none',
          }}
        />
      )}
      {items.map((it) => {
        const isActive = it.id === value
        const Icon = it.icon
        const showLabel = !expand || isActive
        const btn = (
          <button
            key={it.id}
            data-seg-btn
            type="button"
            onClick={() => onChange(it.id)}
            title={showLabel ? undefined : it.label}
            aria-label={it.label}
            className={`relative z-[1] flex items-center justify-center rounded-md cursor-pointer border-none bg-transparent font-sans font-medium transition-colors duration-200 ${
              stretch ? 'flex-1 min-w-0 flex-col gap-0.5 py-1.5 px-1 text-xs' : 'inline-flex h-8 gap-1.5 px-3 text-sm'
            } ${
              isActive ? 'text-accent' : 'text-text-tertiary hover:text-text-secondary'
            }`}
          >
            {Icon && <Icon size={stretch ? 15 : 18} strokeWidth={1.75} className="flex-shrink-0" />}
            {showLabel && (
              <span className={stretch ? 'break-words text-center leading-tight line-clamp-2' : 'whitespace-nowrap'}>
                {it.label}
              </span>
            )}
          </button>
        )
        if (!showLabel) {
          return (
            <HoverCard key={it.id} content={it.label} shortcut={showShortcutHints ? shortcuts?.[it.id] : undefined} position="right" delay={300}>
              {btn}
            </HoverCard>
          )
        }
        return btn
      })}
    </div>
  )
}
