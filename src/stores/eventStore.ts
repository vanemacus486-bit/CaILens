import { addDays } from 'date-fns'
import { create } from 'zustand'
import { EventBatchRollbackError } from '@/data/eventRepository'
import type { RecallEventInput } from '@/data/eventRepository'
import { getEventRepo } from '@/data/getRepositories'
import type { CalendarEvent, CreateEventInput, EventColor, UpdateEventInput } from '@/domain/event'
import { eventIntersectsTimeRange, isTypedEvent } from '@/domain/event'
import type { CategoryId } from '@/domain/category'
import { parseIcs, classifyEvent } from '@/domain/icsImport'
import type { ImportResult, ImportedEvent } from '@/domain/icsImport'
import { useCategoryStore } from './categoryStore'
import { getDayStart, shiftEventsByWeeks } from '@/domain/time'
import { tryLearnAndReclassify } from '@/use-cases/classifyAndLearnKeyword'
import { broadcastWrite } from '@/lib/crossWindowSync'

// ── Event cache ──────────────────────────────────────────────
//
// 避免同一周/范围被重复从 DB 加载。任何写操作（create/update/delete/import）
// 清空全部缓存以保证一致性。

const _eventCache = new Map<string, CalendarEvent[]>()
const ALL_KEY = '__all__'
const MAX_CACHE_SIZE = 17 // 16 个范围 + ALL_KEY 豁免

// 记录最近一次「可见范围」加载(周/区间),供后台事件补全完成后静默重放刷新视图
type RangeLoad = { kind: 'week'; weekStart: number } | { kind: 'range'; start: number; end: number }
let _lastRangeLoad: RangeLoad | null = null

function weekKey(start: number): string {
  return `w:${start}`
}

function rangeKey(start: number, end: number): string {
  return `r:${start}-${end}`
}

function clearEventCache(): void {
  _eventCache.clear()
}

/** 缓存大小超过上限时驱逐最旧的条目（ALL_KEY 豁免）。 */
function evictCache(): void {
  if (_eventCache.size <= MAX_CACHE_SIZE) return
  const iter = _eventCache.keys()
  let evicted = 0
  const target = _eventCache.size - MAX_CACHE_SIZE
  for (let key = iter.next(); !key.done && evicted < target; key = iter.next()) {
    if (key.value !== ALL_KEY) {
      _eventCache.delete(key.value)
      evicted++
    }
  }
}

/** 请求序号守卫：后发起的加载若先返回，自动丢弃旧结果。 */
let _weekLoadSeq = 0
let _rangeLoadSeq = 0
let _allLoadSeq = 0
let _eventWriteSeq = 0

/** 系列写入后，旧范围请求不能再把已取消的实例写回页面。 */
function invalidatePendingEventLoads(): void {
  clearEventCache()
  ++_weekLoadSeq
  ++_rangeLoadSeq
  ++_allLoadSeq
  ++_eventWriteSeq
}

// 外部使用：watchdog 在文件系统变更后强制刷新
export { clearEventCache }

// ── Store ────────────────────────────────────────────────────

interface EventState {
  events: CalendarEvent[]
  /** Identifies the week that events belongs to while a new week is loading. */
  loadedWeekStart: number | null
  rangeEvents: CalendarEvent[]
  allEvents: CalendarEvent[]
  /** 首次加载/切换周时 true（此时显示转圈）；后续缓存 miss 的重加载走 isFetching */
  isLoading: boolean
  /** 缓存 miss 时异步取数的轻量标志，已有 events 时 UI 不卸载网格 */
  isFetching: boolean
  loadError: string | null
  /** 启动后在后台分批补齐历史事件的进度；null 表示没有在补齐（或已补完） */
  historyProgress: { loaded: number; total: number } | null
  setHistoryProgress: (progress: { loaded: number; total: number } | null) => void
  loadWeek: (weekStart: Date, options?: { allowPartial?: boolean }) => Promise<void>
  loadRange: (start: number, end: number) => Promise<void>
  queryRange: (start: number, end: number) => Promise<CalendarEvent[]>
  loadAllEvents: () => Promise<void>
  reloadVisible: () => Promise<void>
  createEvent: (input: CreateEventInput) => Promise<CalendarEvent>
  updateEvent: (input: UpdateEventInput) => Promise<CalendarEvent>
  deleteEvent: (id: string) => Promise<void>
  /** 撤销软删除：清除 deletedAt，保留原 id 并同步到已加载列表 */
  restoreEvent: (id: string) => Promise<void>
  /** 从实例原计划所在自然周起，列出同系列的全部有效事件。 */
  getSeriesFromWeek: (id: string) => Promise<CalendarEvent[]>
  /** 按周取消整个系列的后续事件，返回实际取消的 ID 供整批撤销。 */
  cancelSeriesFromWeek: (id: string) => Promise<string[]>
  restoreEvents: (ids: string[]) => Promise<void>
  shiftCurrentWeek: (direction: -1 | 1) => Promise<void>
  importEvents: (icsText: string, categoryId: CategoryId) => Promise<ImportResult>
  importParsedEvents: (parsedEvents: ImportedEvent[], resolveCategory: (event: ImportedEvent, index: number) => CategoryId) => Promise<void>
  reclassifyAllEvents: () => Promise<void>
  duplicateEvent: (id: string) => Promise<CalendarEvent>
  bulkRenameEvents: (updates: { id: string; title: string }[]) => Promise<void>
}

export const useEventStore = create<EventState>()((set, get) => ({
  events: [],
  loadedWeekStart: null,
  rangeEvents: [],
  allEvents: [],
  isLoading: true,
  isFetching: false,
  loadError: null,
  historyProgress: null,
  setHistoryProgress: (progress) => set({ historyProgress: progress }),

  loadWeek: async (weekStart, options) => {
    const seq = ++_weekLoadSeq
    const writeSeq = _eventWriteSeq
    const historyPending = get().historyProgress !== null
    const allowPartial = options?.allowPartial === true || historyPending
    const readCandidates = historyPending && get().loadedWeekStart !== weekStart.getTime()
    _lastRangeLoad = { kind: 'week', weekStart: weekStart.getTime() }
    try {
      const start = getDayStart(weekStart)
      const end   = getDayStart(addDays(weekStart, 7))
      const key   = weekKey(start)

      // 缓存只保存完整结果；首屏候选不写入缓存，后台补齐后由 reloadVisible 替换。
      const cached = _eventCache.get(key)
      if (cached) {
        set({ events: cached, loadedWeekStart: weekStart.getTime(), isLoading: false, isFetching: false, loadError: null })
        return
      }

      // 缓存 miss：stale-while-revalidate，保留旧 events
      set({ isFetching: true })
      const events = await getEventRepo().getByTimeRange(start, end, readCandidates ? { readCandidates } : { allowPartial })
      if (seq !== _weekLoadSeq) return // 后发先至，丢弃
      if (writeSeq !== _eventWriteSeq) return get().loadWeek(weekStart, options)

      if (!allowPartial) {
        _eventCache.set(key, events)
        evictCache()
      }
      set({ events, loadedWeekStart: weekStart.getTime(), isLoading: false, isFetching: false, loadError: null })
    } catch (err) {
      if (seq !== _weekLoadSeq) return
      const message = err instanceof Error ? err.message : 'Failed to load events'
      set({ isLoading: false, isFetching: false, loadError: message })
    }
  },

  loadRange: async (start, end) => {
    const seq = ++_rangeLoadSeq
    const writeSeq = _eventWriteSeq
    _lastRangeLoad = { kind: 'range', start, end }
    try {
      const key = rangeKey(start, end)

      const cached = _eventCache.get(key)
      if (cached) {
        set({ rangeEvents: cached, isLoading: false, isFetching: false, loadError: null })
        return
      }

      set({ isFetching: true })
      const rangeEvents = await getEventRepo().getByTimeRange(start, end)
      if (seq !== _rangeLoadSeq) return
      if (writeSeq !== _eventWriteSeq) return get().loadRange(start, end)

      _eventCache.set(key, rangeEvents)
      evictCache()
      set({ rangeEvents, isLoading: false, isFetching: false, loadError: null })
    } catch (err) {
      if (seq !== _rangeLoadSeq) return
      const message = err instanceof Error ? err.message : 'Failed to load events'
      set({ isLoading: false, isFetching: false, loadError: message })
    }
  },

  loadAllEvents: async () => {
    const seq = ++_allLoadSeq
    const writeSeq = _eventWriteSeq
    try {
      let allEvents = _eventCache.get(ALL_KEY)
      if (!allEvents) {
        allEvents = await getEventRepo().getByTimeRange(0, Date.now() + 365 * 24 * 60 * 60 * 1000)
        // A newer request or a series cancellation supersedes this request entirely.
        // Only a recall batch needs a fresh read to complete the in-flight snapshot.
        if (seq !== _allLoadSeq) return
        if (writeSeq !== _eventWriteSeq) return get().loadAllEvents()
        _eventCache.set(ALL_KEY, allEvents)
      }
      set({ allEvents })
    } catch (err) {
      if (seq !== _allLoadSeq || writeSeq !== _eventWriteSeq) return
      // 补全失败不再静默：否则周视图/统计/自动补全全部表现为「空」
      const message = err instanceof Error ? err.message : '加载全部事件失败'
      set({ loadError: message })
    }
  },

  // 后台事件补全完成后调用:清缓存并静默重放最近一次可见加载 + 全部事件,
  // 让当前周视图/复盘范围无感刷新为完整数据(不触发 loading 态)。
  reloadVisible: async () => {
    clearEventCache()
    const writeSeq = _eventWriteSeq
    const last = _lastRangeLoad
    const weekSeq = _weekLoadSeq
    const rangeSeq = _rangeLoadSeq
    try {
      if (last?.kind === 'week') {
        const start = getDayStart(new Date(last.weekStart))
        const end = getDayStart(addDays(new Date(last.weekStart), 7))
        const events = await getEventRepo().getByTimeRange(start, end)
        if (writeSeq !== _eventWriteSeq || weekSeq !== _weekLoadSeq || last !== _lastRangeLoad) return
        _eventCache.set(weekKey(start), events)
        set({ events, loadedWeekStart: last.weekStart, isLoading: false, isFetching: false, loadError: null })
      } else if (last?.kind === 'range') {
        const rangeEvents = await getEventRepo().getByTimeRange(last.start, last.end)
        if (writeSeq !== _eventWriteSeq || rangeSeq !== _rangeLoadSeq || last !== _lastRangeLoad) return
        _eventCache.set(rangeKey(last.start, last.end), rangeEvents)
        set({ rangeEvents })
      }
      const allEvents = await getEventRepo().getByTimeRange(0, Date.now() + 365 * 24 * 60 * 60 * 1000)
      if (writeSeq !== _eventWriteSeq) return
      _eventCache.set(ALL_KEY, allEvents)
      set({ allEvents })
    } catch (err) {
      if (writeSeq !== _eventWriteSeq || last !== _lastRangeLoad) return
      const message = err instanceof Error ? err.message : '同步事件失败'
      set({ loadError: message })
    }
  },

  createEvent: async (input) => {
    let created: CalendarEvent[]
    try {
      created = input.repeat
        ? await getEventRepo().createRecurring(input, input.repeat)
        : [await getEventRepo().create(input)]
    } catch (error) {
      if (input.repeat) await syncAfterSeriesFailure()
      throw error
    }
    const event = created[0]
    if (!event) throw new Error('No events were created')
    invalidatePendingEventLoads()
    broadcastWrite('events')
    set((state) => ({ ...patchAll(state, (l) => [...l, ...created]), isLoading: false, isFetching: false }))

    // Auto-learn keyword from event title (delegated to use-case).
    // 饮食 / 卫生 / 睡眠按类型归类，标题不是分类规则 —— 学了会让
    // 「牛肉面」这类食物名混进庶务的关键词列表。
    if (event.title && event.categoryId && !hasFixedCategory(event)) {
      const catState = useCategoryStore.getState()
      await tryLearnAndReclassify(event.title, event.categoryId, {
        getCategories: () => catState.categories,
        updateCategoryFolders: async (id, folders) => {
          const cat = catState.categories.find(c => c.id === id)
          if (cat) await catState.updateCategory(id, { name: cat.name, folders, weeklyBudget: cat.weeklyBudget })
        },
        reclassifyAllEvents: () => get().reclassifyAllEvents(),
      }).catch((error: unknown) => {
        // 事件已经落盘，关键词副作用失败不能让用户重试后再次创建整个系列。
        const detail = error instanceof Error ? error.message : String(error)
        useCategoryStore.setState({ error: `事件已保存，关键词学习失败：${detail}` })
      })
    }

    return event
  },

  updateEvent: async (input) => {
    const prevEvent = get().events.find((e) => e.id === input.id)
    const event = await getEventRepo().update(input)
    invalidatePendingEventLoads()
    broadcastWrite('events')
    set((state) => ({
      ...patchAll(state, (l) => l.map((e) => (e.id === event.id ? event : e))),
      isLoading: false,
      isFetching: false,
    }))

    // Auto-learn keyword when categoryId changes (delegated to use-case)
    const targetId = input.categoryId ?? input.color
    if (targetId && event.title && prevEvent && prevEvent.categoryId !== targetId && !hasFixedCategory(event)) {
      const catState = useCategoryStore.getState()
      await tryLearnAndReclassify(event.title, targetId, {
        getCategories: () => catState.categories,
        updateCategoryFolders: async (id, folders) => {
          const cat = catState.categories.find(c => c.id === id)
          if (cat) await catState.updateCategory(id, { name: cat.name, folders, weeklyBudget: cat.weeklyBudget })
        },
        reclassifyAllEvents: () => get().reclassifyAllEvents(),
      })
    }

    return event
  },

  deleteEvent: async (id) => {
    await getEventRepo().delete(id)
    invalidatePendingEventLoads()
    broadcastWrite('events')
    set((state) => ({
      ...patchAll(state, (l) => l.filter((e) => e.id !== id)),
      isLoading: false,
      isFetching: false,
    }))
  },

  restoreEvent: async (id) => {
    const restored = await getEventRepo().restore(id)
    if (!restored) return
    invalidatePendingEventLoads()
    broadcastWrite('events')
    const insert = (l: CalendarEvent[]) =>
      l.some((e) => e.id === restored.id)
        ? l.map((e) => (e.id === restored.id ? restored : e))
        : [...l, restored].sort((a, b) => a.startTime - b.startTime)
    set((state) => ({ ...patchAll(state, insert), isLoading: false, isFetching: false }))
  },

  getSeriesFromWeek: (id) => getEventRepo().getSeriesFromWeek(id),

  cancelSeriesFromWeek: async (id) => {
    let cancelled: CalendarEvent[]
    try {
      cancelled = await getEventRepo().deleteSeriesFromWeek(id)
    } catch (error) {
      await syncAfterSeriesFailure()
      throw error
    }
    const ids = cancelled.map((event) => event.id)
    const removed = new Set(ids)
    invalidatePendingEventLoads()
    broadcastWrite('events')
    set((state) => ({
      ...patchAll(state, (list) => list.filter((event) => !removed.has(event.id))),
      isLoading: false,
      isFetching: false,
    }))
    return ids
  },

  restoreEvents: async (ids) => {
    if (ids.length === 0) return
    let restored: CalendarEvent[]
    try {
      restored = await getEventRepo().restoreMany([...new Set(ids)])
    } catch (error) {
      await syncAfterSeriesFailure()
      throw error
    }
    const restoredById = new Map(restored.map((event) => [event.id, event]))
    invalidatePendingEventLoads()
    broadcastWrite('events')
    set((state) => ({
      ...patchAll(state, (list) => {
        const merged = new Map(list.map((event) => [event.id, event]))
        for (const [id, event] of restoredById) merged.set(id, event)
        return [...merged.values()].sort((a, b) => a.startTime - b.startTime)
      }),
      isLoading: false,
      isFetching: false,
    }))
  },

  shiftCurrentWeek: async (direction) => {
    const { events } = useEventStore.getState()
    if (events.length === 0) return
    const shifted = shiftEventsByWeeks(events, direction)
    const updates = shifted.map((e) => ({ id: e.id, startTime: e.startTime, endTime: e.endTime }))
    await getEventRepo().bulkUpdateTimes(updates)
    clearEventCache()
    broadcastWrite('events')
    set((state) => patchAll(state, (l) => l.map((e) => {
      const s = shifted.find((s) => s.id === e.id)
      return s ?? e
    })))
  },

  importEvents: async (icsText, categoryId) => {
    const result = parseIcs(icsText)
    if (result.events.length === 0) return result

    const { categories } = useCategoryStore.getState()

    const inputs: CreateEventInput[] = result.events.map((e) => {
      const matched = classifyEvent(e.title, categories)
      const catId = matched ?? categoryId
      return {
        title: e.title,
        startTime: e.startTime,
        endTime: e.endTime,
        color: catId,
        categoryId: catId,
        description: e.description,
        location: e.location,
      }
    })

    const created = await getEventRepo().bulkCreate(inputs)
    clearEventCache()
    broadcastWrite('events')
    set((state) => patchAll(state, (l) => [...l, ...created]))
    return result
  },

  queryRange: async (start, end) => {
    const key = rangeKey(start, end)
    const cached = _eventCache.get(key)
    if (cached) return cached

    const writeSeq = _eventWriteSeq
    const events = await getEventRepo().getByTimeRange(start, end)
    if (writeSeq !== _eventWriteSeq) return get().queryRange(start, end)
    _eventCache.set(key, events)
    evictCache()
    return events
  },

  importParsedEvents: async (parsedEvents, resolveCategory) => {
    if (parsedEvents.length === 0) return

    const inputs: CreateEventInput[] = parsedEvents.map((e, i) => {
      const catId = resolveCategory(e, i)
      return {
        title: e.title,
        startTime: e.startTime,
        endTime: e.endTime,
        color: catId,
        categoryId: catId,
        description: e.description,
        location: e.location,
      }
    })

    const created = await getEventRepo().bulkCreate(inputs)
    clearEventCache()
    broadcastWrite('events')
    set((state) => patchAll(state, (l) => [...l, ...created]))
  },

  duplicateEvent: async (id) => {
    const original = get().events.find((e) => e.id === id) ?? await getEventRepo().getById(id)
    if (!original) throw new Error(`Event not found: ${id}`)
    const input: CreateEventInput = {
      title: original.title,
      startTime: original.startTime,
      endTime: original.endTime,
      color: original.color,
      categoryId: original.categoryId,
      projectId: original.projectId,
      description: original.description,
      location: original.location,
      typedKey: original.typedKey,
      typedData: original.typedData,
      goalId: original.goalId ?? null,
    }
    const event = await getEventRepo().create(input)
    clearEventCache()
    broadcastWrite('events')
    set((state) => patchAll(state, (l) => [...l, event]))
    return event
  },

  reclassifyAllEvents: async () => {
    // Prefer cached allEvents; fall back to DB if not loaded yet
    let allEvents = _eventCache.get(ALL_KEY)
    if (!allEvents) {
      allEvents = await getEventRepo().getAll()
      _eventCache.set(ALL_KEY, allEvents)
    }
    if (allEvents.length === 0) return

    const { categories } = useCategoryStore.getState()

    const updates: { id: string; color: EventColor; categoryId: CategoryId }[] = []
    for (const event of allEvents) {
      // 类型化事件（饮食 / 卫生 / 睡眠）按类型归类，关键词不得改写它们
      if (hasFixedCategory(event)) continue
      const matched = classifyEvent(event.title, categories)
      if (matched && matched !== event.categoryId) {
        updates.push({ id: event.id, color: matched, categoryId: matched })
      }
    }

    if (updates.length === 0) return

    await getEventRepo().bulkUpdateCategories(updates)
    clearEventCache()
    broadcastWrite('events')

    set((state) => patchAll(state, (l) => l.map((e) => {
        const update = updates.find((u) => u.id === e.id)
        return update ? { ...e, color: update.color, categoryId: update.categoryId } : e
      })))
  },

  bulkRenameEvents: async (updates) => {
    if (updates.length === 0) return
    await getEventRepo().bulkUpdateTitles(updates)
    clearEventCache()
    broadcastWrite('events')

    const updateMap = new Map(updates.map((u) => [u.id, u.title]))
    const patchEvent = (e: CalendarEvent) =>
      updateMap.has(e.id) ? { ...e, title: updateMap.get(e.id)!, updatedAt: Date.now() } : e

    set((state) => ({
      events: state.events.map(patchEvent),
      rangeEvents: state.rangeEvents.map(patchEvent),
      allEvents: state.allEvents.map(patchEvent),
    }))
  },
}))

function hasFixedCategory(event: CalendarEvent): boolean {
  return isTypedEvent(event) || event.dayRecall?.kind === 'meal' || event.dayRecall?.kind === 'wake'
}

export async function saveRecallBatch(start: number, end: number, inputs: readonly RecallEventInput[]): Promise<() => Promise<void>> {
  const repo = getEventRepo()
  let created: CalendarEvent[]
  try {
    created = await repo.createRecallBatch(start, end, inputs)
  } catch (error) {
    if (error instanceof EventBatchRollbackError) await syncAfterSeriesFailure('补记')
    throw error
  }
  applyRecallBatch(created, new Set())

  const ids = new Set(created.map((event) => event.id))
  let undo: Promise<void> | undefined
  return () => {
    undo ??= (async () => {
      if (getEventRepo() !== repo) throw new Error('事件存储已切换，无法在当前存储撤销这批补记。')
      try {
        await repo.undoRecallBatch(created)
      } catch (error) {
        if (error instanceof EventBatchRollbackError) await syncAfterSeriesFailure('补记撤销')
        throw error
      }
      applyRecallBatch([], ids)
    })().catch((error: unknown) => {
      undo = undefined
      throw error
    })
    return undo
  }
}

function applyRecallBatch(added: CalendarEvent[], removed: ReadonlySet<string>): void {
  clearEventCache()
  ++_eventWriteSeq
  broadcastWrite('events')
  const merge = (list: CalendarEvent[], additions: CalendarEvent[]) => {
    const byId = new Map(list.filter((event) => !removed.has(event.id)).map((event) => [event.id, event]))
    for (const event of additions) byId.set(event.id, event)
    return [...byId.values()].sort((a, b) => a.startTime - b.startTime)
  }
  useEventStore.setState((state) => {
    const week = state.loadedWeekStart === null ? null : new Date(state.loadedWeekStart)
    const weekAdditions = week === null ? [] : added.filter((event) => eventIntersectsTimeRange(
      event, getDayStart(week), getDayStart(addDays(week, 7)),
    ))
    return {
      events: merge(state.events, weekAdditions),
      rangeEvents: merge(state.rangeEvents, added),
      allEvents: merge(state.allEvents, added),
    }
  })
}

/** 磁盘补偿也可能失败；重新核对真实存储，不能沿用操作前的可见列表。 */
async function syncAfterSeriesFailure(operation = '重复事件'): Promise<void> {
  invalidatePendingEventLoads()
  broadcastWrite('events')
  const writeSeq = _eventWriteSeq
  const last = _lastRangeLoad
  try {
    const allEvents = await getEventRepo().getAll()
    if (writeSeq !== _eventWriteSeq) return
    const currentById = new Map(allEvents.map((event) => [event.id, event]))
    const refreshKnown = (list: CalendarEvent[]) => list.flatMap((event) => {
      const current = currentById.get(event.id)
      return current ? [current] : []
    })
    const within = (start: number, end: number) => allEvents.filter((event) => eventIntersectsTimeRange(event, start, end))
    const state = useEventStore.getState()
    const events = last === _lastRangeLoad && last?.kind === 'week'
      ? within(getDayStart(new Date(last.weekStart)), getDayStart(addDays(new Date(last.weekStart), 7)))
      : refreshKnown(state.events)
    const rangeEvents = last === _lastRangeLoad && last?.kind === 'range'
      ? within(last.start, last.end)
      : refreshKnown(state.rangeEvents)
    useEventStore.setState({ events, rangeEvents, allEvents, isLoading: false, isFetching: false })
  } catch (error) {
    if (writeSeq !== _eventWriteSeq) return
    const detail = error instanceof Error ? error.message : String(error)
    useEventStore.setState({ loadError: `无法核对${operation}的保存状态，请恢复存储后重试：${detail}`, isLoading: false, isFetching: false })
  }
}

// ── 三数组同步辅助 ─────────────────────────────────────────
//
// 让每个写操作把同一结构变换应用到三个事件数组（events / rangeEvents / allEvents）。
// 往 rangeEvents / allEvents 添加超出其加载范围的事件是无害的——所有下游聚合
// 都会按范围裁剪。

type EventPatch = (list: CalendarEvent[]) => CalendarEvent[]

function patchAll(state: EventState, patch: EventPatch): Partial<EventState> {
  return {
    events: patch(state.events),
    rangeEvents: patch(state.rangeEvents),
    allEvents: patch(state.allEvents),
  }
}
