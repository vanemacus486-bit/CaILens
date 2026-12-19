/**
 * # AppHeader — 统一桌面端顶栏
 *
 * 始终渲染 ☰（侧栏切换）+ 🔍（搜索）。
 *
 * ← → 的语义完全由插件在 `PluginDomain.headerStepKind` 里声明，主体只按语义分派：
 * - 日历域（主体）：导航周 / 月 + 年月标签 + W/M 切换
 * - 'date-step'：按域内子视图的时间步长步进日期（趋势=日/周/月，热力=年，睡眠=月，其他=周）
 * - 'filter-cycle'：循环切换域内的 ?filter= 参数
 * - 'history'（默认）：前进/后退一条浏览器历史
 *
 * 移动端用原有的 TopNavBar，本组件仅在桌面端渲染。
 */

import { useCallback, useEffect, useMemo, useState } from 'react'
import { useLocation, useNavigate, useSearchParams } from 'react-router-dom'
import { ChevronLeft, ChevronRight, Search, Menu, NotebookPen, Sparkles, Loader2 } from 'lucide-react'
import { isTauri } from '@/data/tauriFs'
import { addMonths, addYears, addDays } from 'date-fns'
import { addWeeks, formatISODate, getWeekStart, parseISODate } from '@/domain/time'
import { useAppSettingsStore } from '@/stores/settingsStore'
import { collectDomainViews, findDomainPlugin } from '@/plugins/registry'
import { useUIStore } from '@/stores/uiStore'
import { useEventStore } from '@/stores/eventStore'
import { useT } from '@/i18n/useT'
import type { AppLanguage } from '@/i18n/types'
import { LANGUAGE_LOCALE } from '@/i18n/types'
import { WindowControls } from './WindowControls'
import { HoverMenu } from '@/components/ui/hover-menu'
import { cycleActionFilter } from '@/lib/actionFilterCycle'
import { CompactSidebar } from './CompactSidebar'
import { fireAndForget } from '@/lib/fireAndForget'

function formatYearMonth(date: Date, language: AppLanguage): string {
  const locale = LANGUAGE_LOCALE[language] ?? 'zh-CN'
  return date.toLocaleDateString(locale, { year: 'numeric', month: 'long' })
}

/**
 * 顶栏图标按钮的唯一尺寸：32×32，圆角 sm，图标 16 / strokeWidth 1.75。
 * 之前这里是 w-9 / w-8 / w-7 三种混用 + strokeWidth 1.75 与 2 混用，
 * 一排按钮看起来「不齐」就是尺寸没有阶梯造成的。
 */
const ICON_BTN =
  'w-[var(--icon-btn)] h-[var(--icon-btn)] flex items-center justify-center rounded-sm text-text-secondary ' +
  'hover:text-text-primary hover:bg-surface-hover active:bg-surface-hover ' +
  'cursor-pointer transition-colors duration-200 flex-shrink-0'
const ICON_BTN_QUIET = ICON_BTN.replace('text-text-secondary', 'text-text-tertiary')
const ICON_SIZE = 16
const ICON_STROKE = 1.75

/** 复盘视图 → 顶栏箭头步长 */
type StatsStep = 'period' | 'year' | 'month' | 'week'
function getStatsStep(view: string): StatsStep {
  switch (view) {
    case 'trend':   return 'period'
    case 'heatmap': return 'year'
    case 'sleep':   return 'month'
    default:        return 'week'  // diet, hygiene
  }
}

function shiftStatsDate(date: Date, step: StatsStep, period: string, dir: 1 | -1): Date {
  switch (step) {
    case 'period': {
      const p = period === 'day' ? 'day' : period === 'month' ? 'month' : 'week'
      switch (p) {
        case 'day':   return addDays(date, dir)
        case 'week':  return addWeeks(date, dir)
        case 'month': return addMonths(date, dir)
      }
      break
    }
    case 'year':   return addYears(date, dir)
    case 'month':  return addMonths(date, dir)
    case 'week':   return addWeeks(date, dir)
  }
}


export function AppHeader() {
  const location = useLocation()
  const navigate = useNavigate()
  const [searchParams, setSearchParams] = useSearchParams()
  const language = useAppSettingsStore((s) => s.settings.language)
  const sidebarExpanded = useUIStore((s) => s.sidebarExpanded)
  const isWeek = location.pathname.startsWith('/week')
  const historyPercent = useEventStore((s) => {
    const progress = s.historyProgress
    if (!isWeek || s.loadError || !progress || progress.total <= 0) return null
    return Math.min(100, Math.round((progress.loaded / progress.total) * 100))
  })
  const overrides = useAppSettingsStore((s) => s.settings.enabledPlugins)

  // 域内导航语义由插件显式声明，主体只按语义分派，不认识具体是哪个插件：
  // - date-step：按域内子视图步长步进日期
  // - filter-cycle：循环切换 ?filter= 参数
  // - history（默认）：前进/后退
  // 之前这里用「非 date-step 即 action」反推语义，等于主体知道规划插件的存在。
  const pluginDomain = findDomainPlugin(location.pathname, overrides ?? {})
  const isPluginDomain = pluginDomain !== undefined
  const stepKind = pluginDomain?.domain.headerStepKind ?? 'history'
  const isStats = stepKind === 'date-step'
  const domainViews = isStats && pluginDomain ? collectDomainViews(pluginDomain.domain.id, overrides ?? {}) : []
  const currentView = domainViews.find(view => view.id === searchParams.get('view')) ?? domainViews[0]
  const showDateArrows = !currentView?.managesPeriod
  const isFilterCycle = stepKind === 'filter-cycle'
  // 箭头按钮在「不步进日期」的插件域里降为次要色：那两个箭头不是导航，而是域内筛选/历史
  // history 只对插件域成立：日历域由主体独占（不在 collectDomains 里），
  // stepKind 会回落到默认值 'history'；若不守卫，/week 的 ← → 会变成浏览器后退，
  // 翻周翻月彻底失效。
  const isHistory = isPluginDomain && stepKind === 'history'
  // 只有 filter-cycle 的箭头是域内筛选而非导航，才降为次要色。
  // 不能写成 `isPluginDomain && !isStats` 反推：那会把 history 语义也判成「不重要的箭头」，
  // 既让主体替插件决定箭头重要性，又掩盖了 history 分支没实现这件事。
  const isQuietArrows = isFilterCycle

  const t = useT()
  const [newSummaryDate, setNewSummaryDate] = useState<string | null>(null)
  const summaryLabel = language === 'zh' ? '今日整理' : 'Daily summary'
  const desktop = isTauri()
  useEffect(() => {
    if (!desktop) return
    let stopped = false
    let stop: (() => void) | undefined
    fireAndForget(import('@/services/ai/dailySummary').then(({ startDailySummaryScheduler }) => {
      if (!stopped) stop = startDailySummaryScheduler({ onDraft: draft => setNewSummaryDate(draft.date) })
    }), 'start daily summary scheduler')
    return () => { stopped = true; stop?.() }
  }, [desktop])

  const viewMode = (searchParams.get('view') as 'week' | 'month' | null) ?? 'week'

  // ── 标签文本（所有 hooks 必须在 early return 之前调用）──
  const yearMonthLabel = useMemo(() => {
    if (!isWeek) return ''
    if (viewMode === 'month') {
      const dateParam = searchParams.get('date')
      if (dateParam) {
        const parsed = parseISODate(dateParam)
        if (!isNaN(parsed.getTime())) return formatYearMonth(parsed, language)
      }
    }
    // week 模式：从 week 参数取该周周四所在月（跨月周按多数天所在月标注，而非固定周一）
    const weekParam = searchParams.get('week')
    const base = weekParam ? parseISODate(weekParam) : getWeekStart(new Date(), 1)
    return formatYearMonth(addDays(base, 3), language)
  }, [isWeek, viewMode, searchParams, language])

// ── 导航处理 ──

  const handlePrev = useCallback(() => {
    // history 语义：插件声明它只要前进/后退，主体不该在这条路径上什么都不做
    if (isHistory) {
      fireAndForget(Promise.resolve(navigate(-1)), '返回上一页')
      return
    }
    if (isWeek) {
      if (viewMode === 'month') {
        const dateParam = searchParams.get('date')
        const base = dateParam ? parseISODate(dateParam) : new Date()
        const prev = addMonths(base, -1)
        setSearchParams(
          { view: 'month', date: formatISODate(prev) },
          { replace: true },
        )
      } else {
        const weekParam = searchParams.get('week')
        const base = weekParam ? parseISODate(weekParam) : getWeekStart(new Date(), 1)
        setSearchParams(
          { week: formatISODate(addWeeks(base, -1)) },
          { replace: true },
        )
      }
    } else if (isStats) {
      const statsView = searchParams.get('view') ?? 'trend'
      const step = getStatsStep(statsView)
      const period = searchParams.get('period') ?? 'week'
      const dateParam = searchParams.get('date')
      const base = dateParam ? parseISODate(dateParam) : new Date()
      const prev = shiftStatsDate(base, step, period, -1)
      const next = new URLSearchParams(searchParams)
      next.set('date', formatISODate(prev))
      setSearchParams(next, { replace: true })
    } else if (isFilterCycle) {
      // ← 循环：archive → starred → all
      const next = new URLSearchParams(searchParams)
      const nextFilter = cycleActionFilter((searchParams.get('filter') as 'all' | 'starred' | 'archive' | null) ?? null, -1)
      if (nextFilter) next.set('filter', nextFilter)
      else next.delete('filter')
      next.delete('archiveDate')
      setSearchParams(next, { replace: true })
    }
  }, [isWeek, isStats, isFilterCycle, isHistory, viewMode, searchParams, setSearchParams, navigate])

  const handleNext = useCallback(() => {
    if (isHistory) {
      fireAndForget(Promise.resolve(navigate(1)), '前往下一页')
      return
    }
    if (isWeek) {
      if (viewMode === 'month') {
        const dateParam = searchParams.get('date')
        const base = dateParam ? parseISODate(dateParam) : new Date()
        const next = addMonths(base, 1)
        setSearchParams(
          { view: 'month', date: formatISODate(next) },
          { replace: true },
        )
      } else {
        const weekParam = searchParams.get('week')
        const base = weekParam ? parseISODate(weekParam) : getWeekStart(new Date(), 1)
        setSearchParams(
          { week: formatISODate(addWeeks(base, 1)) },
          { replace: true },
        )
      }
    } else if (isStats) {
      const statsView = searchParams.get('view') ?? 'trend'
      const step = getStatsStep(statsView)
      const period = searchParams.get('period') ?? 'week'
      const dateParam = searchParams.get('date')
      const base = dateParam ? parseISODate(dateParam) : new Date()
      const nextDate = shiftStatsDate(base, step, period, 1)
      const next = new URLSearchParams(searchParams)
      next.set('date', formatISODate(nextDate))
      setSearchParams(next, { replace: true })
    } else if (isFilterCycle) {
      // → 循环：all → starred → archive
      const next = new URLSearchParams(searchParams)
      const nextFilter = cycleActionFilter((searchParams.get('filter') as 'all' | 'starred' | 'archive' | null) ?? null, 1)
      if (nextFilter) next.set('filter', nextFilter)
      else next.delete('filter')
      next.delete('archiveDate')
      setSearchParams(next, { replace: true })
    }
  }, [isWeek, isStats, isFilterCycle, isHistory, viewMode, searchParams, setSearchParams, navigate])

  // ── W/M 切换（仅 /week） ──
  const toggleViewMode = useCallback(() => {
    if (viewMode === 'month') {
      // 月→周：清除 view 和 date 参数
      setSearchParams((prev) => {
        const next = new URLSearchParams(prev)
        next.delete('view')
        next.delete('date')
        return next
      }, { replace: true })
    } else {
      // 周→月：设置 view=month 和 date 为当月第一天
      const weekParam = searchParams.get('week')
      const base = weekParam ? parseISODate(weekParam) : new Date()
      setSearchParams(
        { view: 'month', date: formatISODate(new Date(base.getFullYear(), base.getMonth(), 1)) },
        { replace: true },
      )
    }
  }, [viewMode, searchParams, setSearchParams])

  // ── 回到今天 ──
  const handleBackToToday = useCallback(() => {
    const now = new Date()
    if (viewMode === 'month') {
      setSearchParams(
        { view: 'month', date: formatISODate(new Date(now.getFullYear(), now.getMonth(), 1)) },
        { replace: true },
      )
    } else {
      setSearchParams(
        { week: formatISODate(getWeekStart(now, 1)) },
        { replace: true },
      )
    }
  }, [viewMode, setSearchParams])


  // 只有日历域与插件认领的主域需要这个顶栏，其余页面用 TopNavBar
  if (!isWeek && !isPluginDomain) return null

  return (
    <div className="nav-bar app-header flex items-center gap-1 px-3 h-[var(--header-h)] flex-shrink-0" data-tauri-drag-region="deep">
      {/* ── Left: ☰ | 🔍 | ‹ › | label ── */}
      {sidebarExpanded ? (
        <button
          onClick={() => useUIStore.getState().toggleSidebar()}
          className={ICON_BTN}
          aria-label={t('nav.sidebar.toggle')}
        >
          <Menu size={ICON_SIZE} strokeWidth={ICON_STROKE} />
        </button>
      ) : (
        <HoverMenu content={<CompactSidebar />} delay={300}>
          <button
            onClick={() => useUIStore.getState().toggleSidebar()}
            className={ICON_BTN}
            aria-label={t('nav.sidebar.toggle')}
          >
            <Menu size={ICON_SIZE} strokeWidth={ICON_STROKE} />
          </button>
        </HoverMenu>
      )}

        <button
          onClick={() => useUIStore.getState().setCommandPaletteOpen(true)}
          className={ICON_BTN_QUIET}
          aria-label={t('nav.search')}
        >
          <Search size={ICON_SIZE} strokeWidth={ICON_STROKE} />
        </button>

      <div className="flex items-center gap-0.5 ml-1">
        {showDateArrows && <>
        <button
          onClick={handlePrev}
          className={isQuietArrows ? ICON_BTN_QUIET : ICON_BTN}
          aria-label={t('nav.prev')}
        >
          <ChevronLeft size={ICON_SIZE} strokeWidth={2} />
        </button>
        <button
          onClick={handleNext}
          className={isQuietArrows ? ICON_BTN_QUIET : ICON_BTN}
          aria-label={t('nav.next')}
        >
          <ChevronRight size={ICON_SIZE} strokeWidth={2} />
        </button>
        </>}
        {yearMonthLabel && (
          <button
            onClick={handleBackToToday}
            className="inline-flex items-center h-8 px-2.5 ml-1 rounded-sm font-sans text-sm text-text-secondary hover:text-text-primary hover:bg-surface-hover active:bg-surface-sunken cursor-pointer transition-colors duration-200 select-none"
            aria-label={t('nav.jumpToday')}
          >
            {yearMonthLabel}
          </button>
        )}
      </div>

      {isWeek && (
        <button
          className="inline-flex items-center gap-1.5 h-8 px-2 ml-1 rounded-sm text-xs text-text-secondary hover:bg-surface-hover hover:text-text-primary cursor-pointer shrink-0"
          title={language === 'zh' ? '一句话补记' : 'Recall a day'}
          aria-label={language === 'zh' ? '一句话补记' : 'Recall a day'}
          onClick={() => {
            const next = new URLSearchParams(searchParams)
            next.set('recall', '1')
            setSearchParams(next, { replace: true })
          }}
        >
          <NotebookPen size={ICON_SIZE} strokeWidth={ICON_STROKE} />
          <span className="hidden md:inline">{language === 'zh' ? '一句话补记' : 'Recall a day'}</span>
        </button>
      )}
      {isWeek && desktop && (
        <button
          className="inline-flex items-center gap-1.5 h-8 px-2 rounded-sm text-xs text-text-secondary hover:bg-surface-hover hover:text-text-primary cursor-pointer shrink-0"
          title={summaryLabel}
          aria-label={summaryLabel}
          onClick={() => {
            const next = new URLSearchParams(searchParams)
            next.delete('recall')
            next.set('summary', newSummaryDate ?? formatISODate(new Date()))
            setNewSummaryDate(null)
            setSearchParams(next, { replace: true })
          }}
        >
          <Sparkles size={ICON_SIZE} strokeWidth={ICON_STROKE} />
          <span className="hidden md:inline">{summaryLabel}</span>
          {newSummaryDate && <span className="size-1.5 rounded-full bg-text-primary" aria-label={language === 'zh' ? '有新整理' : 'New summary'} />}
        </button>
      )}
      <div className="flex-1 self-stretch" data-tauri-drag-region />

      {historyPercent !== null && (
        <div
          role="status"
          className="pointer-events-none me-3 flex shrink-0 select-none items-center gap-1.5 whitespace-nowrap font-sans text-xs text-text-tertiary tabular-nums"
        >
          <Loader2 aria-hidden="true" className="size-3.5 animate-spin motion-reduce:animate-none" />
          <span className="max-sm:sr-only">{t('week.historyLoading', historyPercent)}</span>
        </div>
      )}

      {/* ── Right（仅 /week 显示 W/M 切换）── */}
      <div className="flex items-center gap-2 flex-shrink-0">
        {isWeek && (
          <button
            onClick={toggleViewMode}
            className={ICON_BTN}
            aria-label={viewMode === 'month'
              ? t('nav.weekView')
              : t('nav.monthView')
            }
          >
            <span
              className="font-sans font-semibold text-sm select-none"
              style={{
                display: 'inline-block',
                transform: viewMode === 'month'
                  ? 'perspective(120px) rotateX(180deg)'
                  : 'perspective(120px) rotateX(0deg)',
                transition: 'transform 0.35s cubic-bezier(0.32,0.72,0,1)',
              }}
            >
              W
            </span>
          </button>
        )}

        <WindowControls />
      </div>
    </div>
  )
}
