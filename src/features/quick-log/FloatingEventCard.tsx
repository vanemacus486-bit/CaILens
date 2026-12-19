import { useState, useRef, useEffect, useLayoutEffect, useCallback, useMemo } from 'react'
import { ChevronDown, Utensils, X } from 'lucide-react'
import { Popover, PopoverAnchor, PopoverContent } from '@/components/ui/popover'
import { JournalScene } from '@/components/ui/JournalScene'
import './FloatingEventCard.css'
import { useCategoryStore } from '@/stores/categoryStore'
import { getEventRepo } from '@/data/getRepositories'
import { classifyEvent } from '@/domain/icsImport'
import type { CalendarEvent, CreateEventInput, EventColor, UpdateEventInput, TypedEventData, SleepSubType, MealOrder } from '@/domain/event'
import { MEAL_ORDER_LABELS } from '@/domain/event'
import type { CategoryId } from '@/domain/category'
import { inferHygieneActivity, findHygieneActivity, DEFAULT_HYGIENE_ACTIVITIES } from '@/domain/hygieneActivity'
import { parseEventDraft } from '@/domain/eventDraft'
import { getDayStart } from '@/domain/time'
import { computeSleepDefaultSpan } from '@/domain/sleepSpan'
import type { SleepAnchorRole } from '@/domain/sleepSpan'
import { useAppSettingsStore } from '@/stores/settingsStore'
import { useMediaQuery } from '@/hooks/useMediaQuery'
import type { AutocompleteSuggestion } from './AutocompleteDropdown'
import { CardInput } from './CardInput'
import type { WeeklyRepeatRule } from '@/domain/event'
import { WeeklyRepeatFields } from './WeeklyRepeatFields'
import { getWeeklyRepeatPreview } from './weeklyRepeatPreview'
import { CancelRecurringEventsDialog } from '@/features/week-view/CancelRecurringEventsDialog'

// ── Types ───────────────────────────────────────────────

export type CardMode =
  | 'input'         // 默认打字模式
  | 'chores'        // 庶务
  | 'meal-food'     // 吃饭 → 输入食物
  | 'growth'        // 个人提升 → 未指定
  | 'leisure'       // 娱乐放松
  | 'sleep'         // 睡眠

interface FloatingEventCardProps {
  open: boolean
  anchorEl: HTMLElement
  defaultTimes: { start: number; end: number }
  defaultColor?: EventColor
  editingEvent?: CalendarEvent
  /** 日历当前范围的事件，用于查找点击日期最早的空白时间（含跨日事件）。 */
  existingEvents?: readonly CalendarEvent[]
  /**
   * 新建睡眠时，`defaultTimes` 的角色：
   * - `start`（默认）：从 start 所在日期最早的空白时间起，往后排 8 小时。
   * - `end`：以 end 为醒来时刻，往前补记 8 小时（全局快速记录）。
   */
  sleepAnchorRole?: SleepAnchorRole
  onClose: () => void
  onSave: (input: CreateEventInput) => Promise<string>
  onUpdate: (input: UpdateEventInput) => Promise<void>
  onDelete: (id: string) => Promise<void>
}

// ── Helpers ─────────────────────────────────────────────

const CATEGORY_BY_ALT_KEY: Record<string, CategoryId> = {
  '1': 'accent',
  '2': 'sage',
  '3': 'sand',
  '4': 'sky',
  '5': 'rose',
  '6': 'stone',
}

// 底部分类条的顺序与 Alt 数字键一一对应


function modeFromCategory(catId: CategoryId): CardMode {
  switch (catId) {
    case 'accent': case 'sage': return 'input'
    case 'sand':  return 'chores'
    case 'sky':   return 'growth'
    case 'rose':  return 'leisure'
    case 'stone': return 'sleep'
    default:      return 'input'
  }
}

function tsToStr(ts: number): string {
  const d = new Date(ts)
  return `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`
}

function formatDuration(min: number): string {
  if (min <= 0) return ''
  const h = Math.floor(min / 60)
  const m = min % 60
  if (h === 0) return `${m}分`
  if (m === 0) return `${h}时`
  return `${h}时${m}分`
}

function dateLabel(ts: number): string {
  const d = new Date(ts)
  return `${d.getMonth() + 1}月${d.getDate()}日`
}

interface ParsedMealEntry {
  isMeal: boolean
  foodTitle: string
}

function parseMealEntry(text: string): ParsedMealEntry {
  const trimmed = text.trim()
  const mealLabelMatch = trimmed.match(/^(早餐|早饭|午餐|午饭|晚餐|晚饭|宵夜|夜宵|吃饭)(?:[\s:：·,，、-]+|$)(.*)$/)
  if (mealLabelMatch) return { isMeal: true, foodTitle: mealLabelMatch[2].trim() }

  const eatingMatch = trimmed.match(/^(吃了|吃)(.*)$/)
  if (eatingMatch) {
    return {
      isMeal: true,
      foodTitle: eatingMatch[2].replace(/^[\s:：·,，、-]+/, '').trim(),
    }
  }

  return { isMeal: false, foodTitle: trimmed }
}

/** D 版一行速记：把「牛肉面 鸡蛋」拆成一个个食物 */
const MEAL_ORDER_SEQUENCE: MealOrder[] = ['breakfast', 'lunch', 'dinner', 'night_snack']

function parseFoodParts(foodTitle: string): string[] {
  return foodTitle.split(/[\s,，、·+]+/).filter(Boolean)
}

function inferMealOrder(timeMs: number): 'breakfast' | 'lunch' | 'dinner' | 'night_snack' {
  const h = new Date(timeMs).getHours()
  if (h < 10) return 'breakfast'
  if (h < 16) return 'lunch'
  if (h < 21) return 'dinner'
  return 'night_snack'
}

// ── 睡眠时间横轴 ────────────────────────────────────────
// 轴的零点 = 这一觉的入睡时刻往前 2 小时，轴长 16 小时。
// 零点跟着「入睡时刻」走（不是写死的 20:00），所以白天的小睡、
// 跨夜的主觉在轴上都是「先入睡、后醒来」的顺序。
// 轴本身不携带日期；跨天由 crossDay 表达。
const BAND_LEAD_MIN = 2 * 60
const BAND_SPAN_MIN = 16 * 60
const NO_EVENTS: readonly CalendarEvent[] = []
const NO_SLEEP_GAP_MESSAGE = '当天没有空白时间，请手动设置睡眠时间'

/** 12.5 → "12:30" 这种钟面标签（小时不补零，跟旧版横轴一致）。 */
function hourLabel(ts: number): string {
  const d = new Date(ts)
  return `${d.getHours()}:${String(d.getMinutes()).padStart(2, '0')}`
}

/** 把百分比夹在 0…100。 */
function clampPct(pct: number): number {
  return Math.max(0, Math.min(100, pct))
}

// ── Component ───────────────────────────────────────────

export function FloatingEventCard({
  open, anchorEl, defaultTimes, defaultColor,
  editingEvent, existingEvents = NO_EVENTS, sleepAnchorRole = 'start', onClose, onSave, onUpdate, onDelete,
}: FloatingEventCardProps) {
  const categories = useCategoryStore((s) => s.categories)
  const hygieneActivities = useAppSettingsStore((s) => s.settings.hygieneActivities) ?? DEFAULT_HYGIENE_ACTIVITIES
  const isEditing = !!editingEvent
  const narrow = useMediaQuery('(max-width: 720px)')
  const en = useAppSettingsStore(s => s.settings.language) === 'en'
  const [draftNow] = useState(() => Date.now())
  const [repeat, setRepeat] = useState<WeeklyRepeatRule | undefined>()
  const [saving, setSaving] = useState(false)
  const savingRef = useRef(false)
  const [showCancelSeries, setShowCancelSeries] = useState(false)

  // ── Core state ──────────────────────────────────────

  const [mode, setMode] = useState<CardMode>(() => {
    if (editingEvent?.typedData?.type === 'sleep') return 'sleep'
    if (editingEvent?.typedData?.type === 'meal') return 'meal-food'
    return modeFromCategory(editingEvent?.categoryId ?? defaultColor ?? categories.find((c) => !c.deletedAt)?.id ?? 'sand')
  })

  const [categoryId, setCategoryId] = useState<CategoryId>(
    editingEvent?.categoryId ?? defaultColor ?? categories.find((c) => !c.deletedAt)?.id ?? 'sand',
  )
  const [title, setTitle] = useState(editingEvent?.title ?? '')
  /** D 版：用户点餐次词手动指定的餐次；null 表示按开始时间推断 */
  const [mealOrderOverride, setMealOrderOverride] = useState<MealOrder | null>(
    editingEvent?.typedData?.type === 'meal' ? editingEvent.typedData.mealOrder : null,
  )
  const [userChangedCategory, setUserChangedCategory] = useState(false)
  const [manualCategory, setManualCategory] = useState(false)

  // Sub-mode states
  const [sleepType, setSleepType] = useState<SleepSubType>(
    editingEvent?.typedData?.type === 'sleep' ? editingEvent.typedData.sleepType : 'main',
  )
  const [quality, setQuality] = useState<1 | 2 | 3 | 4 | 5 | null>(
    editingEvent?.typedData?.type === 'sleep' ? (editingEvent.typedData.quality ?? null) : null,
  )

  // Time editing
  const [startStr, setStartStr] = useState(tsToStr(defaultTimes.start))
  const [endStr, setEndStr] = useState(tsToStr(defaultTimes.end))
  const [showTimeEdit, setShowTimeEdit] = useState(false)
  const [error, setError] = useState<string | null>(null)
  /** 用户手动改过时间后，输入框里的时间不再覆盖它 */
  const [timeTouched, setTimeTouched] = useState(false)
  /**
   * 入睡时刻落在哪一自然日（本地零点）。`startStr` / `endStr` 是钟面字符串，
   * 必须有个日期基准才能变成时间戳。
   *
   * 它不等于 `defaultTimes.start` 的日期：快速记录补记「昨晚」时，入睡在昨天，
   * 醒来在今天。拖动横轴把入睡推过零点时也要跟着换日。
   */
  const [baseDayTs, setBaseDayTs] = useState(() => getDayStart(new Date(defaultTimes.start)))

  // Cross-day flag
  const [crossDay, setCrossDay] = useState(() => {
    const endD = new Date(defaultTimes.end)
    const startD = new Date(defaultTimes.start)
    return endD.toDateString() !== startD.toDateString()
  })

  /** 钟面字符串 + 日期基准 → 时间戳 */
  function clockToTs(clock: string, dayTs: number): number {
    const [h, m] = clock.split(':').map(Number)
    const d = new Date(dayTs)
    return new Date(d.getFullYear(), d.getMonth(), d.getDate(), h, m).getTime()
  }

  // Display end timestamp
  const effectiveEndTs = (() => {
    const endDay = new Date(baseDayTs)
    if (crossDay) endDay.setDate(endDay.getDate() + 1)
    return clockToTs(endStr, endDay.getTime())
  })()

  // Effective start timestamp + live duration (minutes)
  const effectiveStartTs = clockToTs(startStr, baseDayTs)
  const durationMin = Math.max(0, Math.round((effectiveEndTs - effectiveStartTs) / 60_000))

  // ── 输入即事件块：整句话解析成标题 + 起止 ──────────────
  // 用户没动过时间控件时，输入里的「9:00-10:30」或「45分钟」直接决定块的区间。
  const draft = useMemo(
    () => parseEventDraft(title, {
      baseDate: baseDayTs,
      now: draftNow,
      defaultCategoryId: categoryId,
      categories,
      defaultSpan: { start: effectiveStartTs, end: effectiveEndTs },
    }),
    [title, baseDayTs, draftNow, categoryId, categories, effectiveStartTs, effectiveEndTs],
  )

  // 解析出显式/时长时间时，把时间控件同步过去（输入框与头部时间条保持一致）
  useEffect(() => {
    if (timeTouched) return
    if (draft.timeSource === 'default') return
    const nextStart = tsToStr(draft.startTime)
    const nextEnd = tsToStr(draft.endTime)
    setBaseDayTs(getDayStart(new Date(draft.startTime)))
    setStartStr((prev) => (prev === nextStart ? prev : nextStart))
    setEndStr((prev) => (prev === nextEnd ? prev : nextEnd))
    setCrossDay(new Date(draft.endTime).toDateString() !== new Date(draft.startTime).toDateString())
  }, [draft, timeTouched])

  // 跨天自动判定：醒来时刻早于入睡即视为次日，不再要用户点「次日」开关
  useEffect(() => {
    if (!timeTouched) return
    const [sh, sm] = startStr.split(':').map(Number)
    const [eh, em] = endStr.split(':').map(Number)
    if (![sh, sm, eh, em].every(Number.isFinite)) return
    setCrossDay(eh * 60 + em < sh * 60 + sm)
  }, [startStr, endStr, timeTouched])

  // 日历从点击日期最早的空白时间开始；快速记录以醒来时刻往前补记。
  // 横轴与默认时间共用同一个区间，手动调整后不再覆盖用户的时间。
  const defaultSleepSpan = useMemo(() => isEditing ? null : computeSleepDefaultSpan({
    anchor: sleepAnchorRole === 'end' ? defaultTimes.end : defaultTimes.start,
    anchorRole: sleepAnchorRole,
    durationMinutes: sleepType === 'main' ? 8 * 60 : 60,
    events: existingEvents,
  }), [isEditing, defaultTimes.start, defaultTimes.end, sleepAnchorRole, sleepType, existingEvents])
  const noSleepGap = !isEditing && mode === 'sleep' && !timeTouched && !defaultSleepSpan
  useEffect(() => {
    if (isEditing || mode !== 'sleep' || timeTouched || !defaultSleepSpan) return
    setBaseDayTs(getDayStart(new Date(defaultSleepSpan.startTime)))
    setStartStr(tsToStr(defaultSleepSpan.startTime))
    setEndStr(tsToStr(defaultSleepSpan.endTime))
    setCrossDay(defaultSleepSpan.crossDay)
  }, [isEditing, mode, timeTouched, defaultSleepSpan])

  // Autocomplete suggestions + inline completion
  const [suggestions, setSuggestions] = useState<AutocompleteSuggestion[]>([])
  const topSuggestion = suggestions.length > 0 ? suggestions[0] : null
  const completionSuffix = useMemo(() => {
    if (!topSuggestion || !title.trim()) return ''
    const typed = title.trim().toLowerCase()
    const full = topSuggestion.title.toLowerCase()
    if (full === typed || !full.startsWith(typed)) return ''
    return topSuggestion.title.slice(typed.length)
  }, [topSuggestion, title])
  const showInlineCompletion = completionSuffix.length > 0

  // 键位提示行：只在前几次使用时出现，老用户自动消失
  const [showHint] = useState(() => {
    try { return Number(localStorage.getItem('cailens.cardHintSeen') ?? '0') < 6 }
    catch { return false }
  })

  // Refs
  const inputRef = useRef<HTMLInputElement>(null)
  const contentRef = useRef<HTMLDivElement>(null)
  const composingRef = useRef(false)
  /** 睡眠时间横轴的轨道元素，拖拽时按它的宽度换算时间 */
  const sleepBandRef = useRef<HTMLDivElement>(null)
  /**
   * 拖拽期间要读「当下」的起止，不能读本次 pointerdown 那一帧的闭包值：
   * 改入睡时刻会连带改日期基准，醒来时刻的绝对时间也随之变。
   */
  const sleepLiveRef = useRef({ startTs: 0, endTs: 0, baseDayTs: 0 })
  useLayoutEffect(() => {
    sleepLiveRef.current = { startTs: effectiveStartTs, endTs: effectiveEndTs, baseDayTs }
  }, [effectiveStartTs, effectiveEndTs, baseDayTs])
  const debounceRef = useRef<ReturnType<typeof setTimeout> | null>(null)

  // Popover 锚点：包成 virtualRef 以匹配 Radix Measurable 接口
  const virtualRef = useMemo(() => ({ current: anchorEl }), [anchorEl])

  // ── Derived ─────────────────────────────────────────

  /**
   * 睡眠横轴的零点：**这一觉最初开始的地方**往前 2 小时。
   *
   * 必须跟「创建那一刻」绑定，不能跟着 startStr 走 —— 否则拖入睡圆点时零点
   * 一起平移，圆点在屏幕上纹丝不动，看着像拖不动。
   */
  const sleepBandBaseTs = (defaultSleepSpan?.startTime ?? defaultTimes.start) - BAND_LEAD_MIN * 60_000

  const mealIntent = mode === 'meal-food' || parseMealEntry(title).isMeal
  const visualCategoryId: CategoryId = mealIntent ? 'sand' : categoryId
  const catColor = `var(--event-${visualCategoryId}-fill)`

  // 卫生提示：新建且非睡眠/吃饭模式时，标题命中卫生关键词则提示将记为"卫生"事件
  const hygieneHintId = !isEditing && mode !== 'sleep' && mode !== 'meal-food'
    ? inferHygieneActivity(title, hygieneActivities)
    : null
  const hygieneHint = hygieneHintId ? findHygieneActivity(hygieneActivities, hygieneHintId) : null

  // ── Auto-classify when title changes ────────────────

  useEffect(() => {
    if (mode === 'meal-food') return
    if (userChangedCategory) return
    if (!title.trim()) return
    const matched = classifyEvent(title, categories)
    if (matched && matched !== categoryId) {
      setCategoryId(matched)
      setUserChangedCategory(true)
      setMode(modeFromCategory(matched))
    }
  }, [title, categories, userChangedCategory, categoryId, mode])

  // ── Focus input on mount ────────────────────────────

  useEffect(() => {
    if (!open) return
    if (mode === 'sleep') {
      contentRef.current?.focus()
      return
    }
    const timer = setTimeout(() => inputRef.current?.focus(), 50)
    return () => clearTimeout(timer)
  }, [open, mode])

  // ── Autocomplete suggestions (debounced) ────────────

  useEffect(() => {
    const q = title.trim().toLowerCase()
    if (q.length < 2) {
      setSuggestions([])
      return
    }

    let cancelled = false
    if (debounceRef.current) clearTimeout(debounceRef.current)
    debounceRef.current = setTimeout(async () => {
      try {
        const repo = getEventRepo()
        const results = await repo.search(q, 40)
        if (cancelled) return
        const freq = new Map<string, number>()
        for (const e of results) {
          if (mode === 'meal-food') {
            if (e.typedData?.type !== 'meal') continue
          } else if (e.categoryId !== categoryId) {
            continue
          }
          if (!e.title.trim()) continue
          freq.set(e.title, (freq.get(e.title) ?? 0) + 1)
        }
        const matches = Array.from(freq.entries())
          .filter(([t]) => t.toLowerCase().includes(q) && t.toLowerCase() !== q)
          .sort((a, b) => b[1] - a[1])
          .slice(0, 6)
          .map(([t, count]) => ({ title: t, count }))
        setSuggestions(matches)
      } catch {
        if (!cancelled) setSuggestions([])
      }
    }, 150)

    return () => {
      cancelled = true
      if (debounceRef.current) clearTimeout(debounceRef.current)
    }
  }, [title, categoryId, mode])

  // ── Category selection (shared by Alt+1~6 and dots) ──

  const selectCategory = useCallback((newCatId: CategoryId) => {
    setCategoryId(newCatId)
    setUserChangedCategory(true)
    setManualCategory(true)
    setMode(modeFromCategory(newCatId))
    setError(null)
    setSuggestions([])
  }, [])

  const handleTitleChange = useCallback((value: string) => {
    setTitle(value)
    if (mode === 'meal-food') return
    let nextSleepType: SleepSubType
    switch (value.trim()) {
      case '睡眠': case '睡觉': nextSleepType = 'main'; break
      case '小睡': nextSleepType = 'nap'; break
      case '失眠': nextSleepType = 'insomnia'; break
      default: return
    }
    setSleepType(nextSleepType)
    selectCategory('stone')
  }, [mode, selectCategory])

  function cycleMealOrder() {
    setMealOrderOverride((prev) => {
      const current = prev ?? inferMealOrder(effectiveStartTs)
      const idx = MEAL_ORDER_SEQUENCE.indexOf(current)
      return MEAL_ORDER_SEQUENCE[(idx + 1) % MEAL_ORDER_SEQUENCE.length]
    })
    setError(null)
  }

  const acceptSuggestion = useCallback((s: AutocompleteSuggestion) => {
    handleTitleChange(s.title)
    setSuggestions([])
  }, [handleTitleChange])

  // ── Keyboard handler ────────────────────────────────

  function handleKeyDown(e: React.KeyboardEvent) {
    if (composingRef.current || e.nativeEvent.isComposing || e.nativeEvent.keyCode === 229) return

    // Tab → accept inline completion
    if (e.key === 'Tab' && !e.shiftKey) {
      if (topSuggestion) {
        e.preventDefault()
        acceptSuggestion(topSuggestion)
      }
      return
    }

    // Alt+1~6 → category switching
    if (e.altKey && CATEGORY_BY_ALT_KEY[e.key]) {
      e.preventDefault()
      selectCategory(categories.filter((c) => !c.deletedAt)[Number(e.key) - 1]?.id ?? categoryId)
      return
    }

    // Enter → 保存并关闭（一次输入一次结束）；Esc 才退出
    if (e.key === 'Enter') {
      e.preventDefault()
      void handleSave()
      return
    }

    // Escape 统一交给 Radix onEscapeKeyDown，避免关闭处理执行两次。
  }

  // ── Save logic ──────────────────────────────────────

  function getTimeError(): string | null {
    if (noSleepGap) return NO_SLEEP_GAP_MESSAGE
    if (!startStr) return '请设置开始时间'
    if (!endStr) return '请设置结束时间'
    const startTs = effectiveStartTs
    const endTs = effectiveEndTs
    if (isNaN(startTs) || isNaN(endTs)) return '无效时间'
    if (endTs <= startTs) return '结束时间必须在开始时间之后'
    return null
  }

  async function handleSave() {
    if (savingRef.current) return
    // 标题里被解析掉的时间/时长片段不再进标题
    const effectiveTitle = draft.title
    const parsedMeal = parseMealEntry(effectiveTitle)
    const shouldSaveAsMeal = mode === 'meal-food' || editingEvent?.typedData?.type === 'meal' || parsedMeal.isMeal

    if (parsedMeal.isMeal && !parsedMeal.foodTitle && mode !== 'meal-food' && editingEvent?.typedData?.type !== 'meal') {
      setMode('meal-food')
      setTitle('')
      setSuggestions([])
      return
    }

    const timeErr = getTimeError()
    if (timeErr) { setError(timeErr); return }

    const startTime = effectiveStartTs
    const endTime = effectiveEndTs

    let typedData: TypedEventData | undefined
    let eventTitle = effectiveTitle
    let saveCategory: CategoryId = categoryId

    if (mode === 'sleep' || editingEvent?.typedData?.type === 'sleep') {
      typedData = {
        type: 'sleep',
        sleepType,
        quality: quality ?? 3, // 未选时默认"一般"（3 档）
        bedtime: startTime,
        wakeTime: endTime,
      } as TypedEventData
      eventTitle = sleepType === 'main' ? '睡觉' : sleepType === 'nap' ? '小睡' : '失眠'
    } else if (shouldSaveAsMeal) {
      const existingMeal = editingEvent?.typedData?.type === 'meal' ? editingEvent.typedData : null
      saveCategory = 'sand'
      typedData = {
        type: 'meal',
        mealOrder: mealOrderOverride ?? existingMeal?.mealOrder ?? inferMealOrder(startTime),
        foodTags: existingMeal?.foodTags ?? [],
        source: existingMeal?.source ?? 'home',
      } as TypedEventData
      eventTitle = parsedMeal.isMeal ? parsedMeal.foodTitle || '吃饭' : title.trim() || '吃饭'
    } else if (
      editingEvent?.typedData?.type === 'hygiene' ||
      inferHygieneActivity(effectiveTitle, hygieneActivities)
    ) {
      const existing = editingEvent?.typedData
      const activityId =
        existing && existing.type === 'hygiene'
          ? existing.activity
          : inferHygieneActivity(effectiveTitle, hygieneActivities)
      if (activityId) {
        const def = findHygieneActivity(hygieneActivities, activityId)
        typedData = { type: 'hygiene', activity: activityId } as TypedEventData
        eventTitle = effectiveTitle.trim() || def?.name || '卫生'
        // 卫生默认归"庶务"，除非用户用 Alt+数字手动选了分类
        if (!manualCategory && !isEditing) saveCategory = 'sand'
      }
    }

    if (!eventTitle.trim()) {
      setError(en ? 'Please enter a title.' : '请输入标题')
      inputRef.current?.focus()
      return
    }
    const activeRepeat = !isEditing && !typedData ? repeat : undefined
    if (activeRepeat) {
      const preview = getWeeklyRepeatPreview(activeRepeat, startTime, en)
      if (preview.error) { setError(preview.error); return }
    }

    const input: CreateEventInput = {
      title: eventTitle,
      startTime,
      endTime,
      color: saveCategory as EventColor,
      categoryId: saveCategory,
      typedKey: typedData?.type ?? null,
      typedData,
      ...(activeRepeat ? { repeat: activeRepeat } : {}),
    }

    savingRef.current = true
    setSaving(true)
    setError(null)
    try {
      if (isEditing && editingEvent) {
        await onUpdate({ id: editingEvent.id, ...input })
        onClose()
      } else {
        await onSave(input)
        try {
          const n = Number(localStorage.getItem('cailens.cardHintSeen') ?? '0')
          localStorage.setItem('cailens.cardHintSeen', String(n + 1))
        } catch { /* ignore */ }
        onClose()
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err))
    } finally {
      savingRef.current = false
      setSaving(false)
    }
  }

  // ── Duration quick chips ─────────────────────────────

  function applyDuration(min: number) {
    const end = effectiveStartTs + min * 60_000
    const endD = new Date(end)
    const startD = new Date(effectiveStartTs)
    setEndStr(`${String(endD.getHours()).padStart(2, '0')}:${String(endD.getMinutes()).padStart(2, '0')}`)
    setCrossDay(endD.toDateString() !== startD.toDateString())
    setTimeTouched(true)
    setError(null)
  }

  // ── Delete ───────────────────────────────────────────

  async function handleDelete() {
    if (!editingEvent) return
    try { await onDelete(editingEvent.id); onClose() }
    catch { setError('删除失败') }
  }

  // ── Render helpers ──────────────────────────────────

  const headerTime = crossDay
    ? `${dateLabel(baseDayTs)} ${startStr} – ${dateLabel(effectiveEndTs)} ${endStr}`
    : `${dateLabel(baseDayTs)} ${startStr} – ${endStr}`

  const placeholderText = (() => {
    switch (mode) {
      case 'chores': return '做了哪些杂务？'
      case 'meal-food': return '牛肉面 鸡蛋…'
      case 'growth': return '学了/练了什么？'
      case 'leisure': return '怎么放松的？'
      default: return '这段时间在做什么？'
    }
  })()

  function renderHeader(categoryName: string) {
    return (
      <div data-card-head="paper" className="quick-log-head">
        <button type="button" onClick={() => setShowTimeEdit((expanded) => !expanded)} aria-expanded={showTimeEdit} className="quick-log-time-toggle">
          <span className="quick-log-category-dot" aria-hidden="true" />
          <span>{headerTime}</span>
          {mode !== 'sleep' && durationMin > 0 && <small>{formatDuration(durationMin)}</small>}
          <ChevronDown size={12} aria-hidden="true" />
        </button>
        <span data-card-cat="paper" className="quick-log-category" title={categoryName}>{categoryName}</span>
        <button type="button" onClick={onClose} className="quick-log-close" aria-label="关闭">
          <X size={15} aria-hidden="true" />
        </button>
      </div>
    )
  }

  function renderTimeEditor() {
    if (!showTimeEdit) return null
    const isSleep = mode === 'sleep'
    return (
      <div data-card-time="paper" className="quick-log-time-editor">
        <div className="quick-log-clock-fields">
          <label>
            {isSleep ? '入睡' : '开始'}
            <input
              type="time"
              value={startStr}
              onChange={(event) => { setStartStr(event.target.value); setTimeTouched(true); setError(null) }}
            />
          </label>
          {isSleep ? <span>{crossDay ? '次日' : '当天'}</span> : (
            <button
              type="button"
              aria-pressed={crossDay}
              onClick={() => { setCrossDay(!crossDay); setTimeTouched(true); setError(null) }}
              title="次日"
            >
              次日
            </button>
          )}
          <label>
            {isSleep ? '醒来' : '结束'}
            <input
              type="time"
              value={endStr}
              onChange={(event) => { setEndStr(event.target.value); setTimeTouched(true); setError(null) }}
            />
          </label>
        </div>
        {mode !== 'meal-food' && (
          <div className="quick-log-options">
            {[15, 30, 60, 120].map((minutes) => (
              <button key={minutes} type="button" onClick={() => applyDuration(minutes)} aria-pressed={durationMin === minutes}>
                {formatDuration(minutes)}
              </button>
            ))}
          </div>
        )}
      </div>
    )
  }

  function renderActions() {
    return (
      <div className="quick-log-actions">
        {isEditing && (
          <button type="button" disabled={saving} onClick={handleDelete} className="quick-log-delete">删除</button>
        )}
        <button type="button" disabled={saving} onClick={() => { void handleSave() }} className="quick-log-submit font-serif">
          {isEditing ? '保存' : mode === 'meal-food' ? '记下' : '记录'}
        </button>
      </div>
    )
  }

  // ── Sleep mode ───────────────────────────────────────

  function renderSleepMode() {
    const SLEEP_TYPES = [
      { key: 'main' as const, label: '睡觉' },
      { key: 'nap' as const, label: '小睡' },
      { key: 'insomnia' as const, label: '失眠' },
    ]
    const QUALITY_LABELS = ['', '很差', '差', '一般', '好', '很好']
    // 五档从左到右：很好 → 很差（好端在左），quality 5 在最左
    const QUALITY_ORDER: Array<1 | 2 | 3 | 4 | 5> = [5, 4, 3, 2, 1]

    // 主数字：时长按 8h00m 排版，不足 1 小时只留分钟
    const heroDuration =
      durationMin <= 0
        ? '—'
        : durationMin < 60
          ? `${durationMin}m`
          : `${Math.floor(durationMin / 60)}h${String(durationMin % 60).padStart(2, '0')}m`

    // 微调：只动醒来时刻，跨天由「入睡 > 醒来」自动判定
    function nudgeSleep(deltaMin: number) {
      const startTs = effectiveStartTs
      const endTs = Math.max(startTs + 10 * 60_000, effectiveEndTs + deltaMin * 60_000)
      const next = new Date(endTs)
      setEndStr(`${String(next.getHours()).padStart(2, '0')}:${String(next.getMinutes()).padStart(2, '0')}`)
      setCrossDay(next.toDateString() !== new Date(startTs).toDateString())
      setTimeTouched(true)
      setError(null)
    }

    // 横轴零点 = 这一觉最初开始前 BAND_LEAD_MIN 分钟，铺 BAND_SPAN_MIN 分钟。
    // 用时间戳算位置（而不是钟面偏移），跨零点的区间才不会被绕回去。
    const bandBaseTs = sleepBandBaseTs
    const bandSpanMs = BAND_SPAN_MIN * 60_000
    const startPct = clampPct(((effectiveStartTs - bandBaseTs) / bandSpanMs) * 100)
    const endPct = clampPct(((effectiveEndTs - bandBaseTs) / bandSpanMs) * 100)

    // 拖动横轴上的圆点：5 分钟粒度，入睡与醒来至少隔 30 分钟。
    // 抓下来的时间戳再折回「钟面 + 日期基准」，入睡被推过零点时日期基准跟着走。
    function beginSleepDrag(which: 'start' | 'end') {
      return (ev: React.PointerEvent<HTMLButtonElement>) => {
        ev.preventDefault()
        const el = sleepBandRef.current
        if (!el) return

        const apply = (clientX: number) => {
          const rect = el.getBoundingClientRect()
          if (rect.width <= 0) return
          const live = sleepLiveRef.current
          const ratio = Math.max(0, Math.min(1, (clientX - rect.left) / rect.width))
          const offsetMs = Math.round((ratio * BAND_SPAN_MIN) / 5) * 5 * 60_000
          const target = bandBaseTs + offsetMs
          if (which === 'start') {
            const next = Math.min(target, live.endTs - 30 * 60_000)
            const day = getDayStart(new Date(next))
            setBaseDayTs(day)
            setStartStr(tsToStr(next))
            // 醒来时刻保持不动：换日基准后要重算它跟新的入睡日差几天
            setCrossDay(getDayStart(new Date(live.endTs)) !== day)
          } else {
            const next = Math.max(target, live.startTs + 30 * 60_000)
            setEndStr(tsToStr(next))
            setCrossDay(getDayStart(new Date(next)) !== live.baseDayTs)
          }
          setTimeTouched(true)
          setError(null)
        }

        apply(ev.clientX)

        const onMove = (e: PointerEvent) => apply(e.clientX)
        const onUp = () => {
          window.removeEventListener('pointermove', onMove)
          window.removeEventListener('pointerup', onUp)
          window.removeEventListener('pointercancel', onUp)
        }
        window.addEventListener('pointermove', onMove)
        window.addEventListener('pointerup', onUp)
        window.addEventListener('pointercancel', onUp)
      }
    }

    return (
      <>
        {renderHeader('睡眠')}
        <div className="quick-log-body">
          <div className="quick-log-sleep-hero">
            <div>
              <div className="quick-log-meta">睡眠时长</div>
              <div className="quick-log-duration">{heroDuration}</div>
            </div>
            <div className="quick-log-sleep-scene"><JournalScene scene="sleep" compact /></div>
          </div>

          <div className="quick-log-sleep-time">
            <button
              type="button"
              className="quick-log-sleep-readout"
              onClick={() => setShowTimeEdit((expanded) => !expanded)}
              aria-expanded={showTimeEdit}
            >
              <span>入睡 {startStr}</span>
              <ChevronDown size={12} aria-hidden="true" />
              <span>醒来 {endStr}{crossDay ? ' · 次日' : ''}</span>
            </button>

            {renderTimeEditor()}
            <div ref={sleepBandRef} data-sleep-band="" className="relative mx-2 h-7 touch-none select-none">
              <div
                className="absolute left-0 right-0 top-1/2 h-[2px] -translate-y-1/2 rounded-full"
                style={{ backgroundColor: 'var(--paper-card-rule)' }}
              />
              <div
                className="absolute top-1/2 h-[2px] -translate-y-1/2 rounded-full"
                style={{
                  left: `${startPct}%`,
                  width: `${Math.max(0, endPct - startPct)}%`,
                  backgroundColor: 'color-mix(in srgb, var(--paper-card-accent) 50%, transparent)',
                }}
              />
              {([
                ['start', startPct, startStr],
                ['end', endPct, endStr],
              ] as const).map(([which, pct, clock]) => (
                <button
                  key={which}
                  type="button"
                  onPointerDown={beginSleepDrag(which)}
                  onClick={(event) => { if (event.detail === 0) setShowTimeEdit(true) }}
                  aria-label={`调整${which === 'start' ? '入睡' : '醒来'}时间，当前 ${clock}`}
                  className="absolute top-1/2 flex h-6 w-6 -translate-x-1/2 -translate-y-1/2 cursor-grab items-center justify-center active:cursor-grabbing"
                  style={{ left: `${pct}%` }}
                >
                  <span
                    className="block h-[11px] w-[11px] rounded-full"
                    style={{
                      backgroundColor: 'var(--paper-card-bg)',
                      border: '1.5px solid var(--paper-card-accent)',
                      boxShadow: '0 0 0 3px var(--paper-card-bg)',
                    }}
                  />
                </button>
              ))}
            </div>

            <div className="quick-log-ticks" aria-hidden="true">
              {[0, 1, 2, 3, 4].map((i) => (
                <span key={i}>{hourLabel(bandBaseTs + i * (bandSpanMs / 4))}</span>
              ))}
            </div>
          </div>

          {/* 微调：±15 / ±30 分钟 */}
          <div className="quick-log-options quick-log-nudges">
            {([-30, -15, 15, 30] as const).map((min) => (
              <button
                key={min}
                type="button"
                onClick={() => nudgeSleep(min)}
                title={`醒来时间 ${min > 0 ? '+' : ''}${min} 分钟`}
              >
                {min > 0 ? `+${min}m` : `${min}m`}
              </button>
            ))}
          </div>

          <div className="quick-log-quality" role="group" aria-label="睡眠质量">
            {QUALITY_ORDER.map((q) => (
              <button key={q} type="button" onClick={() => setQuality(quality === q ? null : q)} aria-pressed={quality === q}>
                <span aria-hidden="true" />
                {QUALITY_LABELS[q]}
              </button>
            ))}
          </div>

          <div className="quick-log-options quick-log-sleep-types" role="group" aria-label="睡眠类型">
            {SLEEP_TYPES.map((t) => (
              <button key={t.key} type="button" onClick={() => setSleepType(t.key)} aria-pressed={sleepType === t.key}>
                {t.label}
              </button>
            ))}
          </div>
        </div>

        {(noSleepGap || error) && (
          <p className="quick-log-error" role="alert">
            {noSleepGap ? NO_SLEEP_GAP_MESSAGE : error}
          </p>
        )}

        <div className="quick-log-footer">{renderActions()}</div>
      </>
    )
  }

  // ── Meal mode（D 版：一行速记）─────────────────────

  function renderMealMode() {
    const mealOrder = mealOrderOverride ?? inferMealOrder(effectiveStartTs)
    const foodParts = parseFoodParts(parseMealEntry(title).foodTitle)
    return (
      <>
        {renderHeader('饮食')}

        {renderTimeEditor()}
        <div className="quick-log-scene"><JournalScene scene="meal" /></div>
        <div className="quick-log-body">
          <div className="quick-log-meal-line" data-meal-line="">
            <button
              type="button"
              onClick={cycleMealOrder}
              className="h-11 flex-shrink-0 pr-1 font-serif text-[15px] font-[450] text-text-secondary tracking-[-0.008em] transition-opacity duration-150 hover:opacity-60"
              aria-label="切换餐次"
              title="点击切换餐次"
            >
              {MEAL_ORDER_LABELS[mealOrder]}
            </button>
            <input
              id="meal-food-input"
              ref={inputRef}
              type="text"
              value={title}
              onChange={(event) => { setTitle(event.target.value); setError(null) }}
              onKeyDown={handleKeyDown}
              placeholder="牛肉面 鸡蛋…"
              aria-label="吃了什么"
              autoComplete="off"
              spellCheck={false}
              className="h-11 min-w-0 flex-1 bg-transparent pl-1 font-serif text-lg font-[450] text-text-primary tracking-[-0.008em] outline-none placeholder:italic placeholder:text-text-tertiary/60"
              style={{ caretColor: 'var(--event-sand-fill)' }}
            />
          </div>

          {/* 实时回读：把「会记成什么」当场说清楚 */}
          <p className="quick-log-meta quick-log-meal-preview">
            记作 <span className="text-text-secondary">{MEAL_ORDER_LABELS[mealOrder]}</span>
            {foodParts.length > 0 ? (
              <>
                {' · '}
                {foodParts.map((part, i) => (
                  <span key={`${part}-${i}`}>
                    <span className="font-mono text-[10px] text-text-secondary">{part}</span>
                    {i < foodParts.length - 1 ? ' ' : ''}
                  </span>
                ))}
                <span>（{foodParts.length} 样）</span>
              </>
            ) : (
              <span> · 空格分隔多样食物</span>
            )}
          </p>
          {error && (
            <p className="quick-log-error" role="alert">{error}</p>
          )}
        </div>

        <div className="quick-log-footer">{renderActions()}</div>
      </>
    )
  }

  // ── Default mode ─────────────────────────────────────

  function renderDefaultMode() {
    const showRecent = !isEditing && title.trim().length === 0
    const showMealShortcut = showRecent
    const hygieneScene = hygieneHint || editingEvent?.typedData?.type === 'hygiene'
    const journalScene = mealIntent ? 'meal' : hygieneScene ? 'hygiene' : 'note'
    const activeCategoryName = mealIntent
      ? '饮食'
      : categories.find((category) => category.id === categoryId)?.name ?? categoryId

    return (
      <>
        {renderHeader(activeCategoryName)}

        {renderTimeEditor()}
        <div className="quick-log-scene"><JournalScene scene={journalScene} /></div>
        <div className="quick-log-body">
          <CardInput
            inputRef={inputRef}
            value={title}
            onChange={handleTitleChange}
            onKeyDown={handleKeyDown}
            placeholder={placeholderText}
            ariaLabel={placeholderText}
            accent={catColor}
            ghostSuffix={showInlineCompletion ? completionSuffix : ''}
            ghostCount={showInlineCompletion ? topSuggestion!.count : undefined}
            rightSlot={showMealShortcut ? (
              <button
                type="button"
                onPointerDown={(event) => event.preventDefault()}
                onClick={() => { setMode('meal-food'); setTitle(''); setSuggestions([]); inputRef.current?.focus() }}
                className="inline-flex flex-shrink-0 items-center gap-1 min-h-7 rounded-md px-1.5 font-serif text-[11px]"
                style={{ color: 'var(--paper-card-ink-2)' }}
                aria-label="记录吃了什么"
              >
                <Utensils size={11} aria-hidden="true" />饮食
              </button>
            ) : undefined}
          />
        </div>

        {(hygieneHint || (showHint && showRecent) || error) && (
          <div className="px-[15px]">
            {hygieneHint && (
              <div className="quick-log-meta">
                将记录为卫生 · {hygieneHint.name}
              </div>
            )}

            {showHint && showRecent && (
              <div className="quick-log-meta quick-log-keys">
                <span>Enter 记录</span><span>Tab 补全</span><span>Esc 关闭</span>
              </div>
            )}

            {error && <p className="quick-log-error" role="alert">{error}</p>}
          </div>
        )}

        {!isEditing && !mealIntent && !hygieneHint && (
          <WeeklyRepeatFields value={repeat} onChange={setRepeat} startTime={effectiveStartTs} disabled={saving} />
        )}

        <div className="quick-log-footer">
          <div data-card-dots="paper" className="quick-log-dots">
            {categories.filter((c) => !c.deletedAt).map(({ id }, index) => {
              const name = categories.find((category) => category.id === id)?.name ?? id
              const active = id === categoryId
              return (
                <button
                  key={id}
                  type="button"
                  onClick={() => selectCategory(id)}
                  title={`${name}${index < 6 ? ` · Alt+${index + 1}` : ''}`}
                  aria-label={name}
                  aria-pressed={active}
                  className="quick-log-dot-button"
                >
                  <span
                    className="block rounded-full transition-all duration-150"
                    style={{
                      width: active ? 8 : 6,
                      height: active ? 8 : 6,
                      opacity: active ? 1 : 0.82,
                      backgroundColor: `var(--event-${id}-fill)`,
                    }}
                  />
                </button>
              )
            })}
          </div>
          {renderActions()}
        </div>
      </>
    )
  }

  // ── Main render ──────────────────────────────────────

  if (!open) return null

  const content = mode === 'sleep'
    ? renderSleepMode()
    : mode === 'meal-food'
      ? renderMealMode()
      : renderDefaultMode()

  return (
    <>
      <Popover open>
        <PopoverAnchor virtualRef={virtualRef} />
        <PopoverContent
          ref={contentRef}
          tabIndex={-1}
          onCompositionStartCapture={() => { composingRef.current = true }}
          onCompositionEndCapture={() => { composingRef.current = false }}
          onKeyDown={(e) => {
            // 睡眠模式不再有标题输入框；仅在容器聚焦时承接下一次 Enter。
            if (mode === 'sleep' && e.target === e.currentTarget) handleKeyDown(e)
          }}
          side={narrow ? 'bottom' : 'right'}
          align="start"
          sideOffset={8}
          collisionPadding={8}
          data-skin="paper"
          className="quick-log-card"
          style={{
            '--paper-card-accent': catColor,
            '--quick-log-category-text': `var(--event-${visualCategoryId}-text, var(--paper-card-ink-2))`,
            maxHeight: 'var(--radix-popover-content-available-height, calc(100dvh - 32px))',
            overflowY: 'auto',
          } as React.CSSProperties}
          onPointerDownOutside={e => { if (showCancelSeries || savingRef.current) e.preventDefault(); else onClose() }}
          onEscapeKeyDown={e => {
            e.preventDefault()
            if (composingRef.current || e.isComposing || e.keyCode === 229 || showCancelSeries || savingRef.current) return
            if (mode === 'meal-food') {
              setMode('chores')
              setTitle('')
            } else {
              onClose()
            }
          }}
          onOpenAutoFocus={(e) => e.preventDefault()}
        >
          {editingEvent?.recurrence && <div className="px-[15px] pt-2 text-xs text-text-secondary">
            <p>{en ? 'Weekly repeat · Changes apply only to this event.' : '每周重复 · 编辑仅修改当前事件'}</p>
            <button type="button" disabled={saving} className="mt-1 text-text-danger" onClick={() => setShowCancelSeries(true)}>{en ? 'Cancel repeats from this week' : '从本周起取消重复'}</button>
          </div>}
          {content}
        </PopoverContent>
      </Popover>
    {editingEvent?.recurrence && <CancelRecurringEventsDialog event={editingEvent} open={showCancelSeries} onOpenChange={setShowCancelSeries} onCancelled={onClose} />}
    </>
  )
}
