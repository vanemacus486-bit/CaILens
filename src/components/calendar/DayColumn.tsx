import React, { useMemo } from 'react'
import { layoutDayEvents } from '@/domain/layout'
import type { CalendarEvent, EventColor } from '@/domain/event'
import { getDayStart, isToday } from '@/domain/time'
import { EventBlock } from './EventBlock'
import { CurrentTimeLine } from './CurrentTimeLine'
import { MAX_OVERLAP_COLUMNS, TOTAL_SLOTS } from '@/features/week-view/constants'
import type { WeekDensityMode } from '@/domain/weekDensity'

const SLOT_STYLE_HOUR = 'cursor-pointer hover:bg-surface-hover/20'
const SLOT_STYLE_HALF = 'cursor-pointer hover:bg-surface-hover/20'

const SLOT_INDICES = Array.from({ length: TOTAL_SLOTS }, (_, i) => i)

const GRID_STYLE = {
  gridTemplateRows:    `repeat(${TOTAL_SLOTS}, 1fr)`,
  gridTemplateColumns: `repeat(${MAX_OVERLAP_COLUMNS}, 1fr)`,
} as const


interface DayColumnProps {
  date:              Date
  events:            CalendarEvent[]
  selectedEventId:   string | null
  highlightedEventId: string | null
  highlightedDayMs?: number | null
  densityMode:       WeekDensityMode
  weekDays:        Date[]
  gridRef:         React.RefObject<HTMLElement | null>
  onSlotClick:     (startTime: number, slotEl: HTMLElement) => void
  onEventClick:    (event: CalendarEvent, el: HTMLElement) => void
  onColorChange:   (eventId: string, color: EventColor) => void
  onEdit:          (event: CalendarEvent, anchorEl: HTMLElement) => void
  onDuplicate:     (eventId: string) => void
  onDelete:        (eventId: string) => void
  onDragMove:      (eventId: string, newStartTime: number, newEndTime: number) => void
  onDragToEdge:    (eventId: string, newStartTime: number, newEndTime: number, direction: -1 | 1) => void
  onDragStart:     () => void
  onDragStateChange?: (dragState: import('@/features/week-view/hooks/useEventDrag').DragState) => void
  onResize:        (eventId: string, newStartTime: number, newEndTime: number) => void
  onTypedEdit?:    (event: CalendarEvent, el: HTMLElement) => void
  onNoteEdit?:     (event: CalendarEvent, el: HTMLElement) => void
}

function slotToTimestamp(slotIndex: number, dayStart: number): number {
  return dayStart + slotIndex * 15 * 60_000
}

function DayColumnInner({
  date, events, selectedEventId, highlightedEventId, highlightedDayMs, densityMode, weekDays, gridRef,
  onSlotClick, onEventClick, onColorChange, onEdit, onDuplicate, onDelete,
  onDragMove, onDragToEdge, onDragStart, onDragStateChange, onResize,
  onTypedEdit, onNoteEdit,
}: DayColumnProps) {
  const today    = isToday(date.getTime())
  const dayStart = getDayStart(date)
  const positioned = useMemo(
    () => layoutDayEvents(events, date),
    [events, date],
  )
  const isHighlighted = highlightedDayMs != null && date.getTime() === highlightedDayMs
  const isFuture = dayStart > new Date().setHours(23, 59, 59, 999)

  return (
    <div
      className={`week-day-column h-full border-r relative transition-shadow duration-200 ${isFuture ? 'week-day-future' : ''} ${isHighlighted ? 'ring-1 ring-accent ring-inset' : ''}`}
      data-density={densityMode}
      style={{
        borderRightColor: 'var(--line)',
        borderRightStyle: 'solid',
        borderRightWidth: 1,
        backgroundColor: today ? 'var(--surface-raised)' : undefined,
      }}
    >
      {today && <CurrentTimeLine />}

      <div className="absolute inset-0 grid" style={GRID_STYLE}>
        {SLOT_INDICES.map((i) => {
          const ts = slotToTimestamp(i, dayStart)
          const nextTs = ts + 15 * 60_000
          const label = `${String(new Date(ts).getHours()).padStart(2, '0')}:${String(new Date(ts).getMinutes()).padStart(2, '0')} – ${String(new Date(nextTs).getHours()).padStart(2, '0')}:${String(new Date(nextTs).getMinutes()).padStart(2, '0')}`
          return (
            <div
              key={i}
              role="button"
              tabIndex={0}
              aria-label={label}
              className={
                i % 4 === 0 ? SLOT_STYLE_HOUR
                : i % 4 === 2 ? SLOT_STYLE_HALF
                : SLOT_STYLE_HALF
              }
              style={{
                gridColumn: `1 / ${MAX_OVERLAP_COLUMNS + 1}`,
                gridRow: i + 1,
                ...(i % 4 === 0
                  ? { borderTop: '1px solid var(--line)' }
                  : i % 4 === 2
                    ? { borderTop: '1px solid color-mix(in srgb, var(--line) 50%, transparent)' }
                    : undefined),
              }}
              onClick={(e) => onSlotClick(ts, e.currentTarget as HTMLElement)}
              onKeyDown={(e) => {
                if (e.key === 'Enter' || e.key === ' ') {
                  e.preventDefault()
                  onSlotClick(ts, e.currentTarget as HTMLElement)
                }
              }}
            />
          )
        })}

        {positioned.map((pe) => (
          <EventBlock
            key={pe.event.id}
            positioned={pe}
            columnDate={date}
            onClick={onEventClick}
            onColorChange={onColorChange}
            onEdit={onEdit}
            onDuplicate={onDuplicate}
            onDelete={onDelete}
            onDragMove={onDragMove}
            onDragToEdge={onDragToEdge}
            onDragStart={onDragStart}
            onDragStateChange={onDragStateChange}
            onResize={onResize}
            onTypedEdit={onTypedEdit}
            onNoteEdit={onNoteEdit}
            weekDays={weekDays}
            gridRef={gridRef}
            isCardOpen={pe.event.id === selectedEventId}
            highlightedEventId={highlightedEventId}
            densityMode={densityMode}
          />
        ))}
      </div>
    </div>
  )
}

export const DayColumn = React.memo(DayColumnInner, (prev, next) =>
  prev.date.getTime()      === next.date.getTime()      &&
  prev.events              === next.events               &&
  prev.selectedEventId     === next.selectedEventId      &&
  prev.highlightedEventId  === next.highlightedEventId   &&
  prev.highlightedDayMs   === next.highlightedDayMs    &&
  prev.densityMode        === next.densityMode         &&
  prev.weekDays            === next.weekDays              &&
  prev.gridRef             === next.gridRef               &&
  prev.onSlotClick       === next.onSlotClick        &&
  prev.onEventClick      === next.onEventClick       &&
  prev.onColorChange     === next.onColorChange      &&
  prev.onEdit            === next.onEdit             &&
  prev.onDuplicate       === next.onDuplicate        &&
  prev.onDelete          === next.onDelete           &&
  prev.onDragMove        === next.onDragMove         &&
  prev.onDragToEdge      === next.onDragToEdge       &&
  prev.onDragStart       === next.onDragStart        &&
  prev.onDragStateChange === next.onDragStateChange   &&
  prev.onResize          === next.onResize            &&
  prev.onTypedEdit       === next.onTypedEdit        &&
  prev.onNoteEdit        === next.onNoteEdit,
)
