import { lazy, Suspense, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { useSearchParams } from 'react-router-dom'
import { getISOWeek } from 'date-fns'
import { addWeeks, getWeekDays, isEventOnDay, formatISODate, parseISODate, getWeekStart, snapToHourStart } from '@/domain/time'
import type { CalendarEvent, EventColor, CreateEventInput, UpdateEventInput } from '@/domain/event'
import { fireAndForget } from '@/lib/fireAndForget'
import { translate } from '@/i18n/useT'
import { Loader2, AlertCircle } from 'lucide-react'
import { DayColumn } from '@/components/calendar/DayColumn'
import { TimeGrid } from '@/components/calendar/TimeGrid'
import { useEventStore } from '@/stores/eventStore'
import { useAppSettingsStore } from '@/stores/settingsStore'
import { useUIStore } from '@/stores/uiStore'
import { useWeekFromURL } from './hooks/useWeekFromURL'
import type { DragState } from './hooks/useEventDrag'
import { WeekDateHeader } from './WeekDateHeader'
import { WeekSlide } from './WeekSlide'
import { EventDetailCard } from './EventDetailCard'
import { EventNotePopover } from './EventNotePopover'
import { WeekEmptyState } from './WeekEmptyState'
import { MonthView } from '@/features/month-view/MonthView'
import { FloatingEventCard } from '@/features/quick-log/FloatingEventCard'
import { showUndoSnackbar } from '@/components/ui/snackbar'
import { saveSession, useScrollSave, useScrollRestore } from '@/hooks/useSessionRestore'
import type { CardState } from './types'
import { computeWeekDensity } from '@/domain/weekDensity'

const DayRecall = lazy(() => import('@/features/day-recall/DayRecall'))
const DailySummary = lazy(() => import('@/features/daily-summary/DailySummaryDialog'))
const EMPTY: CalendarEvent[] = []

export function WeekView() {
  const { weekStart, setWeekStart } = useWeekFromURL()
  const [searchParams, setSearchParams] = useSearchParams()

  const events             = useEventStore((s) => s.events)
  const loadedWeekStart    = useEventStore((s) => s.loadedWeekStart)
  const isFetching         = useEventStore((s) => s.isFetching)
  // Keep dates paired with their loaded events; the URL may already request a later week.
  const displayedWeekStart = useMemo(() => new Date(loadedWeekStart ?? weekStart.getTime()), [loadedWeekStart, weekStart])
  const allEvents          = useEventStore((s) => s.allEvents)
  const isLoading          = useEventStore((s) => s.isLoading)
  const loadError          = useEventStore((s) => s.loadError)
  const historyProgress    = useEventStore((s) => s.historyProgress)
  const loadWeek           = useEventStore((s) => s.loadWeek)
  const loadAllEvents      = useEventStore((s) => s.loadAllEvents)
  const createEvent        = useEventStore((s) => s.createEvent)
  const updateEvent        = useEventStore((s) => s.updateEvent)
  const deleteEvent        = useEventStore((s) => s.deleteEvent)
  const duplicateEvent     = useEventStore((s) => s.duplicateEvent)

  const language = useAppSettingsStore((s) => s.settings.language)

    // View mode: derived from URL (single source of truth — no useState)
  const viewMode = (searchParams.get('view') as 'week' | 'month' | null) ?? 'week'

  // ────────────────────────────────────────────────────────

  const [highlightedEventId, setHighlightedEventId] = useState<string | null>(null)

  const [selectedDay, setSelectedDay] = useState<Date>(() => {
    const dateParam = searchParams.get('date')
    const viewParam = searchParams.get('view')
    if (dateParam && viewParam === 'month') {
      const parsed = parseISODate(dateParam)
      return new Date(parsed.getFullYear(), parsed.getMonth(), 1)
    }
    return new Date()
  })

  // Sync selectedDay from URL when AppHeader changes month navigation
  useEffect(() => {
    const viewParam = searchParams.get('view')
    const dateParam = searchParams.get('date')
    if (viewParam === 'month' && dateParam) {
      const parsed = parseISODate(dateParam)
      if (!isNaN(parsed.getTime())) {
        setSelectedDay(new Date(parsed.getFullYear(), parsed.getMonth(), 1))
      }
    }
  }, [searchParams])

  const [highlightedDayMs, setHighlightedDayMs] = useState<number | null>(null)

  // Parse ?highlight=<date> from URL on mount or param change
  useEffect(() => {
    const highlightParam = searchParams.get('highlight')
    if (highlightParam) {
      const parsed = parseISODate(highlightParam)
      const ms = parsed.getTime()
      setHighlightedDayMs(ms)
      // Auto-clear after 2.5s and remove from URL
      const timer = setTimeout(() => {
        setHighlightedDayMs(null)
        setSearchParams((prev) => {
          const next = new URLSearchParams(prev)
          next.delete('highlight')
          return next
        }, { replace: true })
      }, 2500)
      return () => clearTimeout(timer)
    }
  }, [searchParams, setSearchParams])

  // Handle navigation from MonthView overflow popover: go to week view + highlight day
  const handleNavigateToWeek = useCallback((date: Date) => {
    const ws = getWeekStart(date, 1)
    setWeekStart(ws)
    setSearchParams(
      { week: formatISODate(ws), highlight: formatISODate(date) },
      { replace: true },
    )
  }, [setWeekStart, setSearchParams])

  const [cardState, setCardState] = useState<CardState>({ mode: 'none' })
  const [activeDragState, setActiveDragState] = useState<DragState>({ phase: 'idle', ghostStyle: null })

  // 事件块右键「添加注释」的轻量输入框
  const [noteEditor, setNoteEditor] = useState<{ event: CalendarEvent; anchorEl: HTMLElement } | null>(null)

  // FloatingEventCard state (unified create/edit)
  const [floatingCard, setFloatingCard] = useState<{
    open: boolean
    anchorEl: HTMLElement | null
    times: { start: number; end: number } | null
    color: EventColor
    editingEvent: CalendarEvent | undefined
  }>({
    open: false, anchorEl: null, times: null, color: 'accent', editingEvent: undefined,
  })

  useEffect(() => {
    setCardState({ mode: 'none' })
    setFloatingCard((previous) => ({ ...previous, open: false }))
    setNoteEditor(null)
    setActiveDragState({ phase: 'idle', ghostStyle: null })
  }, [weekStart])

  const cardStateRef = useRef(cardState)
  useLayoutEffect(() => {
    cardStateRef.current = cardState
  }, [cardState])

  const handledOpenEventRef = useRef<string | null>(null)
  const highlightTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null)

  const days = useMemo(() => getWeekDays(displayedWeekStart), [displayedWeekStart])

  const eventsByDay = useMemo(() => {
    const map = new Map<number, CalendarEvent[]>()
    for (const day of days) map.set(day.getTime(), [])
    for (const event of events) {
      for (const day of days) {
        if (isEventOnDay(event, day)) {
          map.get(day.getTime())!.push(event)
        }
      }
    }
    return map
  }, [events, days])

  useEffect(() => { fireAndForget(loadWeek(weekStart), 'load week') }, [weekStart, loadWeek])

  // Load all events for recent-pills & autocomplete
  useEffect(() => { fireAndForget(loadAllEvents(), 'load all events') }, [loadAllEvents])

  // Tab title
  useEffect(() => {
    const year = weekStart.getFullYear()
    const weekNum = getISOWeek(weekStart)
    document.title = translate('week.titleWithWeek', language, year, weekNum)
  }, [weekStart, language])

  // ── (standard week computation removed) ──

  // Handle ?openEvent=<id> from search navigation
  useEffect(() => {
    const openEventId = searchParams.get('openEvent')
    if (!openEventId || loadedWeekStart !== weekStart.getTime()) return
    if (handledOpenEventRef.current === openEventId) return

    // An event filed under an older date can appear when the history load finishes.
    const event = events.find((e) => e.id === openEventId)
    if (!event && historyProgress !== null) return
    handledOpenEventRef.current = openEventId

    if (!event) {
      setSearchParams((prev) => {
        const next = new URLSearchParams(prev)
        next.delete('openEvent')
        return next
      }, { replace: true })
      return
    }

    requestAnimationFrame(() => {
      const el = document.querySelector<HTMLElement>(`.week-slide-pane:not(.week-slide-outgoing) [data-event-id="${openEventId}"]`)
      if (el) {
        el.scrollIntoView({ behavior: 'smooth', block: 'center' })
        setHighlightedEventId(openEventId)
        highlightTimerRef.current = setTimeout(() => setHighlightedEventId(null), 2500)
        setCardState({ mode: 'detail', event, anchorEl: el })
      }
      setSearchParams((prev) => {
        const next = new URLSearchParams(prev)
        next.delete('openEvent')
        return next
      }, { replace: true })
    })
  }, [events, historyProgress, loadedWeekStart, weekStart, searchParams, setSearchParams])
  useEffect(() => () => { if (highlightTimerRef.current) clearTimeout(highlightTimerRef.current) }, [])

  // Auto-close cards if the active event is no longer in the store
  useEffect(() => {
    if (cardState.mode !== 'none') {
      const still = events.find((e) => e.id === cardState.event.id)
      if (!still) setCardState({ mode: 'none' })
    }
    if (floatingCard.open && floatingCard.editingEvent) {
      const still = events.find((e) => e.id === floatingCard.editingEvent!.id)
      if (!still) setFloatingCard((prev) => ({ ...prev, open: false }))
    }
    if (noteEditor && !events.some((e) => e.id === noteEditor.event.id)) {
      setNoteEditor(null)
    }
  }, [cardState, floatingCard.open, floatingCard.editingEvent, noteEditor, events])

  const selectedEventId =
    cardState.mode !== 'none' ? cardState.event.id
    : floatingCard.open && floatingCard.editingEvent ? floatingCard.editingEvent.id
    : null


  const justClosedCardRef = useRef(false)

  const closeCard = useCallback(() => {
    justClosedCardRef.current = true
    setCardState({ mode: 'none' })
  }, [])

  const handleFloatingCardClose = useCallback(() => {
    justClosedCardRef.current = true
    setFloatingCard((prev) => ({ ...prev, open: false }))
  }, [])

  const handleSlotClick = useCallback((startTime: number, slotEl: HTMLElement) => {
    if (justClosedCardRef.current) {
      justClosedCardRef.current = false
      return
    }
    if (cardState.mode !== 'none') return

    const start = snapToHourStart(startTime)
    setFloatingCard({
      open: true,
      anchorEl: slotEl,
      times: { start, end: start + 60 * 60_000 },
      color: 'accent',
      editingEvent: undefined,
    })
  }, [cardState.mode])


  const handleEventClick = useCallback((event: CalendarEvent, el: HTMLElement) => {
    useUIStore.getState().setLastFocusedEventId(event.id)

    setCardState({ mode: 'detail', event, anchorEl: el })
  }, [])

  const handleDetailDelete = useCallback(() => {
    if (cardState.mode !== 'detail') return
    const ev = cardState.event
    fireAndForget(
      deleteEvent(ev.id).then(() => showUndoSnackbar(ev.id, ev.title || '未命名记录')),
      'delete event (detail)',
    )
    closeCard()
  }, [cardState, deleteEvent, closeCard])

  const handleColorChange = useCallback((eventId: string, color: EventColor) => {
    fireAndForget(updateEvent({ id: eventId, color, categoryId: color }), 'update event color')
  }, [updateEvent])

  const handleContextEdit = useCallback((event: CalendarEvent, anchorEl: HTMLElement) => {
    setFloatingCard({
      open: true,
      anchorEl,
      times: { start: event.startTime, end: event.endTime },
      color: event.color,
      editingEvent: event,
    })
  }, [])

  const handleNoteEdit = useCallback((event: CalendarEvent, anchorEl: HTMLElement) => {
    // 注释输入框和详情卡/浮卡互斥，避免同屏叠两个浮层
    setCardState({ mode: 'none' })
    setFloatingCard((prev) => ({ ...prev, open: false }))
    setNoteEditor({ event, anchorEl })
  }, [])

  const handleNoteSave = useCallback((note: string | undefined) => {
    if (!noteEditor) return
    fireAndForget(
      updateEvent({ id: noteEditor.event.id, description: note }),
      'update event note',
    )
    setNoteEditor(null)
  }, [noteEditor, updateEvent])

  const handleNoteClose = useCallback(() => setNoteEditor(null), [])

  const handleContextDelete = useCallback((eventId: string) => {
    const ev = events.find((e) => e.id === eventId)
    fireAndForget(
      deleteEvent(eventId).then(() => {
        if (ev) showUndoSnackbar(ev.id, ev.title || '未命名记录')
      }),
      'delete event (context)',
    )
    const cs = cardStateRef.current
    if (cs.mode !== 'none' && cs.event.id === eventId) {
      setCardState({ mode: 'none' })
    }
  }, [deleteEvent, events])

  const handleResize = useCallback((eventId: string, newStartTime: number, newEndTime: number) => {
    fireAndForget(updateEvent({ id: eventId, startTime: newStartTime, endTime: newEndTime }), 'resize event')
  }, [updateEvent])

  const handleDragMove = useCallback((eventId: string, newStartTime: number, newEndTime: number) => {
    fireAndForget(updateEvent({ id: eventId, startTime: newStartTime, endTime: newEndTime }), 'drag move event')
  }, [updateEvent])

  const handleDragStart = useCallback(() => {
    if (cardStateRef.current.mode !== 'none') {
      setCardState({ mode: 'none' })
    }
    setFloatingCard((prev) => ({ ...prev, open: false }))
  }, [])

  const handleDuplicate = useCallback((eventId: string) => {
    fireAndForget(duplicateEvent(eventId), 'duplicate event')
  }, [duplicateEvent])

  const handleDragStateChange = useCallback((ds: DragState) => {
    setActiveDragState(ds)
  }, [])

  const handleDragToEdge = useCallback((
    eventId: string, newStartTime: number, newEndTime: number, direction: -1 | 1,
  ) => {
    fireAndForget(
      (async () => {
        await updateEvent({ id: eventId, startTime: newStartTime, endTime: newEndTime })
        setWeekStart(addWeeks(weekStart, direction))
      })(),
      'drag to edge',
    )
  }, [updateEvent, weekStart, setWeekStart])

  // ── FloatingEventCard handlers ──────────────────────────

  const handleFloatingCardSave = useCallback(async (input: CreateEventInput): Promise<string> => {
    const event = await createEvent(input)
    return event.id
  }, [createEvent])

  const handleFloatingCardUpdate = useCallback(async (input: UpdateEventInput) => {
    await updateEvent(input)
  }, [updateEvent])

  const handleFloatingCardDelete = useCallback(async (id: string) => {
    // 浮卡删除此前是全项目唯一没有撤销入口的删除路径
    const ev = events.find((e) => e.id === id) ?? allEvents.find((e) => e.id === id)
    await deleteEvent(id)
    if (ev) showUndoSnackbar(ev.id, ev.title || '未命名记录')
  }, [allEvents, deleteEvent, events])

  const gridRef = useRef<HTMLDivElement>(null)

  // Session state: save week + view, restore scroll
  useEffect(() => {
    saveSession({ weekStart: weekStart.getTime(), view: 'week' })
  }, [weekStart])

  const scrollContainerRef = useRef<HTMLDivElement>(null)
  useScrollSave(scrollContainerRef, 'week')
  useScrollRestore(scrollContainerRef, 'week')
  const weekDensity = useMemo(() => computeWeekDensity(events, displayedWeekStart), [events, displayedWeekStart])
  const hasWeek = loadedWeekStart !== null
  const weekPending = isFetching || (loadedWeekStart !== null && loadedWeekStart !== weekStart.getTime())

  return (
    <>

      {searchParams.has('summary') && !searchParams.has('recall') && (
        <Suspense fallback={<div role="status" className="fixed inset-0 z-50 grid place-items-center bg-black/10"><Loader2 className="animate-spin" aria-label={language === 'zh' ? '正在打开整理' : 'Loading summary'} /></div>}>
          <DailySummary
            en={language !== 'zh'}
            selectedDay={searchParams.get('summary')}
            onClose={() => setSearchParams(previous => {
              const next = new URLSearchParams(previous)
              next.delete('summary')
              return next
            }, { replace: true })}
            onRecall={(date) => setSearchParams(previous => {
              const next = new URLSearchParams(previous)
              next.delete('summary')
              next.set('highlight', date)
              next.set('recall', '1')
              return next
            }, { replace: true })}
          />
        </Suspense>
      )}
      {searchParams.has('recall') && (
        <Suspense fallback={<div role="status" className="fixed inset-0 z-50 grid place-items-center bg-black/10"><Loader2 className="animate-spin" aria-label={language === 'zh' ? '正在打开补记' : 'Loading'} /></div>}>
          <DayRecall
            en={language !== 'zh'}
            selectedDay={searchParams.get('highlight')}
            anchor={searchParams.get(viewMode === 'month' ? 'date' : 'week')}
            month={viewMode === 'month'}
            onClose={(savedDay) => {
              const next = new URLSearchParams(searchParams)
              next.delete('recall')
              if (savedDay) {
                next.delete('view')
                next.delete('date')
                next.set('week', formatISODate(getWeekStart(parseISODate(savedDay), 1)))
                next.set('highlight', savedDay)
              }
              setSearchParams(next, { replace: true })
            }}
          />
        </Suspense>
      )}
      <div className="flex-1 flex min-w-0 min-h-0">
      <div className="week-canvas week-canvas--calendar flex-1 flex flex-col min-w-0 overflow-hidden bg-surface-raised border border-border-subtle rounded-2xl m-3" data-density={weekDensity.mode}>
        {viewMode === 'month' ? (
          <MonthView onNavigateToWeek={handleNavigateToWeek} monthDate={selectedDay} />
        ) : (
          <div ref={scrollContainerRef} className="relative flex-1 flex flex-col min-h-0 overflow-hidden" aria-busy={weekPending}>
            <WeekSlide week={displayedWeekStart.getTime()} ready={hasWeek} pending={weekPending}>
              {(active) => (
                <>
                  <WeekDateHeader days={days} highlightedDayMs={highlightedDayMs} />
                  <div className="relative flex-1 min-h-0" data-density={weekDensity.mode}>
                    <div ref={active ? gridRef : undefined} className="week-grid h-full grid" data-density={weekDensity.mode} style={{ gridTemplateColumns: 'var(--time-column-width) repeat(7, 1fr)', touchAction: 'manipulation' }}>
                      <TimeGrid />
                      {days.map((day) => (
                        <DayColumn
                          key={day.getTime()}
                          date={day}
                          events={eventsByDay.get(day.getTime()) ?? EMPTY}
                          selectedEventId={selectedEventId}
                          highlightedEventId={highlightedEventId}
                          highlightedDayMs={highlightedDayMs}
                          densityMode={weekDensity.mode}
                          weekDays={days}
                          gridRef={gridRef}
                          onSlotClick={handleSlotClick}
                          onEventClick={handleEventClick}
                          onColorChange={handleColorChange}
                          onEdit={handleContextEdit}
                          onDuplicate={handleDuplicate}
                          onDelete={handleContextDelete}
                          onDragMove={handleDragMove}
                          onDragToEdge={handleDragToEdge}
                          onDragStart={handleDragStart}
                          onDragStateChange={handleDragStateChange}
                          onResize={handleResize}
                          onNoteEdit={handleNoteEdit}
                        />
                      ))}
                      {activeDragState.ghostStyle && (
                        <div
                          className="absolute pointer-events-none z-40 rounded-md opacity-80"
                          style={{
                            left: activeDragState.ghostStyle.left,
                            top: activeDragState.ghostStyle.top,
                            width: activeDragState.ghostStyle.width,
                            height: activeDragState.ghostStyle.height,
                            backgroundColor: 'var(--accent)',
                          }}
                        />
                      )}
                    </div>
                    {hasWeek && events.length === 0 && (
                      <div className="week-empty-invitation absolute left-[calc(var(--time-column-width)+2rem)] top-[38%] pointer-events-none">
                        <WeekEmptyState />
                      </div>
                    )}
                  </div>
                </>
              )}
            </WeekSlide>
            {(isLoading || weekPending) && !loadError && (
              <div className="absolute right-3 top-2 pointer-events-none" role="status" aria-label="加载周日历">
                <Loader2 className="h-4 w-4 animate-spin text-text-tertiary motion-reduce:animate-none" />
              </div>
            )}
            {loadError && (
              <div role="alert" className="absolute inset-x-0 bottom-0 flex items-center justify-center gap-4 bg-surface-raised p-4">
                <AlertCircle className="h-5 w-5 text-color-text-danger" />
                <p className="font-sans text-sm text-text-secondary">{loadError}</p>
                <button
                  onClick={() => fireAndForget(loadWeek(weekStart), 'retry load week')}
                  className="rounded-lg bg-accent-solid text-accent-contrast px-4 py-2 text-sm font-medium cursor-pointer"
                >
                  Retry
                </button>
              </div>
            )}
          </div>
        )}
    </div>
      </div>

      {cardState.mode === 'detail' && (
        <EventDetailCard
          event={cardState.event}
          anchorEl={cardState.anchorEl}
          onEdit={() => {
            const ev = cardState.event
            const anchor = cardState.anchorEl
            closeCard()
            setFloatingCard({
              open: true,
              anchorEl: anchor,
              times: { start: ev.startTime, end: ev.endTime },
              color: ev.color,
              editingEvent: ev,
            })
          }}
          onDelete={handleDetailDelete}
          onClose={closeCard}
        />
      )}

      {noteEditor && (
        <EventNotePopover
          key={noteEditor.event.id}
          event={noteEditor.event}
          anchorEl={noteEditor.anchorEl}
          onSave={handleNoteSave}
          onClose={handleNoteClose}
        />
      )}

      {floatingCard.open && floatingCard.times && floatingCard.anchorEl && (
        <FloatingEventCard
          key={`${floatingCard.times.start}-${floatingCard.editingEvent?.id ?? 'new'}`}
          open={floatingCard.open}
          anchorEl={floatingCard.anchorEl}
          defaultTimes={floatingCard.times}
          defaultColor={floatingCard.color}
          editingEvent={floatingCard.editingEvent}
          /* 点哪天，就从当天最早的空白时间开始睡。 */
          existingEvents={events}
          sleepAnchorRole="start"
          onClose={handleFloatingCardClose}
          onSave={handleFloatingCardSave}
          onUpdate={handleFloatingCardUpdate}
          onDelete={handleFloatingCardDelete}
        />
      )}
    </>
  )
}
