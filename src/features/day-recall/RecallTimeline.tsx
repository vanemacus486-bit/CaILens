import { useEffect, useRef, useState } from 'react'
import type { CSSProperties, KeyboardEvent, MouseEvent, PointerEvent } from 'react'
import type { RecallItem } from '@/domain/dayRecall'
import type { CalendarEvent } from '@/domain/event'
import { MINUTES_PER_DAY } from '@/domain/minuteAxis'
import { getDayEnd, getMinutesFromDayStart, parseISODate } from '@/domain/time'
import './RecallTimeline.css'

type Span = Pick<RecallItem, 'start' | 'end'>
type Block = Span & { key: string; title: string; color: string } & (
  | { draft: false }
  | { draft: true; index: number; estimated: boolean }
)
type Edit = 'move' | 'start' | 'end'
type Gesture = {
  pointerId: number
  target: HTMLElement
  index: number
  item: RecallItem
  day: string
  edit: Edit
  startX: number
  startY: number
  lastY: number
  axisTop: number
  scale: number
  moved: boolean
}

type Preview = Pick<Gesture, 'index' | 'item' | 'day' | 'scale'> & { span: Span }

const STEP = 5
const MIN_BLOCK_HEIGHT = 36
const DRAG_THRESHOLD = 4

function clamp(value: number, min: number, max: number) {
  return Math.max(min, Math.min(max, value))
}

function clock(minute: number) {
  return `${String(Math.floor(minute / 60)).padStart(2, '0')}:${String(minute % 60).padStart(2, '0')}`
}

function savedBlocks(events: readonly CalendarEvent[], day: string): Block[] {
  const date = parseISODate(day)
  const dayStart = date.getTime()
  const dayEnd = getDayEnd(date)
  const minute = (time: number) => time <= dayStart ? 0 : time >= dayEnd ? MINUTES_PER_DAY : getMinutesFromDayStart(time)
  return events.flatMap((event) => {
    const { startTime, endTime } = event
    const point = startTime === endTime
    if (event.deletedAt != null || endTime < startTime || startTime >= dayEnd
      || (point ? startTime < dayStart : endTime <= dayStart)) return []
    return [{
      draft: false,
      key: `saved-${event.id}`,
      title: event.title,
      color: event.categoryId || event.color,
      start: minute(startTime),
      end: minute(endTime),
    }]
  })
}

function placeBlocks(blocks: Block[], first: number, scale: number) {
  const positions = blocks.map((block) => ({
    block,
    top: (block.start - first) * scale,
    height: Math.max(MIN_BLOCK_HEIGHT, (block.end - block.start) * scale),
    column: 0,
    columns: 1,
  }))
  // Sort only for layout. Moving a captured element in the DOM can release its capture.
  const ordered = [...positions].sort((a, b) => a.top - b.top || b.height - a.height)
  let columnEnds: number[] = []
  let groupStart = 0
  let groupEnd = 0

  // Use rendered heights so even adjacent short cards remain individually reachable.
  function finishGroup(endIndex: number) {
    for (let i = groupStart; i < endIndex; i++) ordered[i].columns = columnEnds.length
  }

  for (const [index, entry] of ordered.entries()) {
    if (entry.top >= groupEnd) {
      finishGroup(index)
      groupStart = index
      columnEnds = []
    }
    const free = columnEnds.findIndex((end) => end <= entry.top)
    entry.column = free < 0 ? columnEnds.length : free
    columnEnds[entry.column] = entry.top + entry.height
    groupEnd = Math.max(groupEnd, entry.top + entry.height)
  }
  finishGroup(ordered.length)
  return positions
}

function editSpan(item: RecallItem, edit: Edit, delta: number, limit: number, snap: boolean): Span {
  const duration = item.end - item.start
  const minDuration = clamp(duration, 1, STEP)
  const target = (minute: number) => snap ? Math.round((minute + delta) / STEP) * STEP : minute + delta
  if (edit === 'start' && item.end <= limit && item.end >= minDuration) {
    return { start: clamp(target(item.start), 0, item.end - minDuration), end: item.end }
  }
  if (edit === 'end' && item.start + minDuration <= limit) {
    return { start: item.start, end: clamp(target(item.end), item.start + minDuration, limit) }
  }
  if (edit === 'move' && duration > 0 && duration <= limit) {
    const start = clamp(target(item.start), 0, limit - duration)
    return { start, end: start + duration }
  }
  return item
}

function pointerSpan(current: Gesture, axis: HTMLDivElement | null, limit: number) {
  const scrollDelta = current.axisTop - (axis?.getBoundingClientRect().top ?? current.axisTop)
  const offset = current.lastY - current.startY + scrollDelta
  return offset === 0 ? current.item : editSpan(current.item, current.edit, offset / current.scale, limit, true)
}

function releaseCapture(current: Gesture) {
  if (current.target.hasPointerCapture?.(current.pointerId)) current.target.releasePointerCapture(current.pointerId)
}

function blockColors(color: string) {
  if (/^#[\da-f]{6}$/i.test(color)) {
    return { '--recall-timeline-fill': color, '--recall-timeline-bg': `color-mix(in srgb, ${color} 16%, var(--surface-raised))` }
  }
  const id = /^[\w-]+$/.test(color) ? color : 'accent'
  return {
    '--recall-timeline-fill': `var(--event-${id}-fill, var(--accent))`,
    '--recall-timeline-bg': `var(--event-${id}-bg, var(--surface-raised))`,
  }
}

export function RecallTimeline(props: {
  items: readonly RecallItem[]
  existing: readonly CalendarEvent[]
  day: string
  maxMinute: number
  onChange: (items: RecallItem[]) => void
  onSelect: (index: number) => void
  en: boolean
  disabled: boolean
}) {
  const { items, existing, day, maxMinute, onChange, onSelect, en, disabled } = props
  const axis = useRef<HTMLDivElement>(null)
  const gesture = useRef<Gesture | null>(null)
  const suppressClick = useRef(false)
  const [preview, setPreview] = useState<Preview | null>(null)
  const limit = clamp(Math.floor(maxMinute), 0, MINUTES_PER_DAY)
  const blocks = savedBlocks(existing, day)
  for (const [index, item] of items.entries()) {
    if (item.kind !== 'wake') blocks.push({ ...item, draft: true, index, key: `draft-${index}` })
  }
  const activePreview = preview && isCurrent(preview) ? preview : null
  if (preview && !activePreview) setPreview(null)
  const dragging = activePreview !== null
  const firstMinute = blocks.length ? Math.min(...blocks.map(({ start }) => start)) : 0
  const lastMinute = blocks.length ? Math.max(...blocks.map(({ start, end }) => Math.max(start, end))) : 0
  const scale = activePreview?.scale ?? clamp(420 / Math.max(1, lastMinute - firstMinute), 0.32, 1.4)
  const first = 30 * Math.floor(Math.min(firstMinute, activePreview?.span.start ?? firstMinute) / 30)
  const last = 30 * Math.ceil(Math.max(lastMinute, activePreview?.span.end ?? lastMinute) / 30)
  const positions = placeBlocks(blocks.map((block) => block.draft && block.index === activePreview?.index
    ? { ...block, ...activePreview.span } : block), first, scale)
  const height = Math.max((last - first) * scale, ...positions.map(({ top, height }) => top + height))
  const tickStep = 30 * Math.ceil(40 / (30 * scale))
  const ticks = Array.from({ length: blocks.length ? Math.floor((last - first) / tickStep) + 1 : 0 },
    (_, index) => first + index * tickStep)

  function isCurrent(current: Pick<Gesture, 'day' | 'index' | 'item'>) {
    return !disabled && current.day === day && items[current.index] === current.item
  }

  useEffect(() => {
    const current = gesture.current
    if (!current || (!disabled && current.day === day && items[current.index] === current.item)) return
    gesture.current = null
    suppressClick.current = true
    releaseCapture(current)
  }, [day, disabled, items])

  useEffect(() => {
    if (!dragging) return
    const current = gesture.current
    // Measure against the axis so scrolling any ancestor contributes to the delta.
    function onScroll() {
      if (!current || gesture.current !== current) return
      const { index, item, day, scale } = current
      setPreview({ index, item, day, scale, span: pointerSpan(current, axis.current, limit) })
    }
    window.addEventListener('scroll', onScroll, true)
    return () => window.removeEventListener('scroll', onScroll, true)
  }, [dragging, limit])

  function commit(index: number, span: Span) {
    const item = items[index]
    if (item.start === span.start && item.end === span.end) return
    onChange(items.map((entry, i) => i === index ? { ...entry, start: span.start, end: span.end, estimated: false } : entry))
  }

  function startPointer(event: PointerEvent<HTMLElement>, index: number, edit: Edit) {
    if (disabled || gesture.current || event.button !== 0 || event.isPrimary === false || !axis.current) return
    const target = event.currentTarget
    suppressClick.current = false
    gesture.current = {
      pointerId: event.pointerId, target, index, item: items[index], day, edit, scale,
      startX: event.clientX, startY: event.clientY, lastY: event.clientY,
      axisTop: axis.current.getBoundingClientRect().top, moved: false,
    }
    target.setPointerCapture?.(event.pointerId)
  }

  function finishPointer(current: Gesture, save: boolean) {
    gesture.current = null
    suppressClick.current = current.moved || !save || current.edit !== 'move'
    setPreview(null)
    releaseCapture(current)
    if (save && current.moved && isCurrent(current)) commit(current.index, pointerSpan(current, axis.current, limit))
  }

  function updatePointer(event: PointerEvent<HTMLDivElement>, finish: boolean) {
    const current = gesture.current
    if (!current || current.pointerId !== event.pointerId) return
    if (!isCurrent(current)) {
      finishPointer(current, false)
      return
    }
    current.lastY = event.clientY
    current.moved ||= Math.hypot(event.clientX - current.startX, event.clientY - current.startY) >= DRAG_THRESHOLD
    if (finish) finishPointer(current, true)
    else if (current.moved) {
      const { index, item, day, scale } = current
      setPreview({ index, item, day, scale, span: pointerSpan(current, axis.current, limit) })
    }
  }

  function cancelPointer(event: PointerEvent<HTMLDivElement>) {
    const current = gesture.current
    if (current && current.pointerId === event.pointerId) finishPointer(current, false)
  }

  function selectDraft(event: MouseEvent<HTMLButtonElement>, index: number) {
    if (event.detail !== 0 && suppressClick.current) return
    onSelect(index)
  }

  function handleKey(event: KeyboardEvent<HTMLButtonElement>, index: number) {
    if (disabled || gesture.current || event.ctrlKey || event.metaKey || event.altKey || event.nativeEvent.isComposing) return
    if (event.key === 'Enter') {
      event.preventDefault()
      event.stopPropagation()
      onSelect(index)
    } else if (event.key === 'ArrowUp' || event.key === 'ArrowDown') {
      event.preventDefault()
      event.stopPropagation()
      commit(index, editSpan(items[index], 'move', event.key === 'ArrowUp' ? -STEP : STEP, limit, false))
    }
  }

  if (!blocks.length) return null

  const cards = []
  for (const { block, top, height, column, columns } of positions) {
    const time = block.start === block.end ? clock(block.start) : `${clock(block.start)}–${clock(block.end)}`
    const title = block.draft && block.estimated ? `≈ ${block.title}` : block.title
    const label = `${title} ${time}${block.draft ? '' : en ? ' (saved)' : '（已记录）'}`
    const content = <><span className="recall-timeline-title">{title}</span><span className="recall-timeline-time">{time}</span></>
    const isDragging = block.draft && block.index === activePreview?.index
    cards.push(
      <div
        key={block.key}
        className="recall-timeline-slot"
        data-dragging={isDragging || undefined}
        style={{ ...blockColors(block.color), top, height, left: `${column / columns * 100}%`, width: `${100 / columns}%` } as CSSProperties}
      >
        {block.draft ? (
          <div className="recall-timeline-card recall-timeline-draft">
            <button
              type="button" disabled={disabled} title={label} aria-label={label}
              className="recall-timeline-button"
              onClick={(event) => selectDraft(event, block.index)}
              onPointerDown={(event) => startPointer(event, block.index, 'move')}
              onKeyDown={(event) => handleKey(event, block.index)}
            >{content}</button>
            {!disabled && <>
              <span aria-hidden="true" className="recall-timeline-handle recall-timeline-handle-start"
                onPointerDown={(event) => startPointer(event, block.index, 'start')} />
              <span aria-hidden="true" className="recall-timeline-handle recall-timeline-handle-end"
                onPointerDown={(event) => startPointer(event, block.index, 'end')} />
            </>}
          </div>
        ) : (
          <div className="recall-timeline-card recall-timeline-saved" title={label}>{content}</div>
        )}
      </div>,
    )
  }

  return (
    <div className="recall-timeline" role="group" aria-label={en ? 'Draft timeline' : '草稿时间轴'}>
      <div
        ref={axis}
        className="recall-timeline-axis"
        style={{ height }}
        onPointerMove={(event) => updatePointer(event, false)}
        onPointerUp={(event) => updatePointer(event, true)}
        onPointerCancel={cancelPointer}
        onLostPointerCapture={cancelPointer}
      >
        {ticks.map((minute) => (
          <div aria-hidden="true" key={minute} className="recall-timeline-tick" style={{ top: (minute - first) * scale }}>
            <span>{clock(minute)}</span>
          </div>
        ))}
        <div className="recall-timeline-tracks">{cards}</div>
      </div>
    </div>
  )
}
