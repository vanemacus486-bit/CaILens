import { useId, useMemo, useRef, useState } from 'react'
import { MapPin, Pencil, Trash2 } from 'lucide-react'
import { JournalScene } from '@/components/ui/JournalScene'
import { Popover, PopoverAnchor, PopoverContent } from '@/components/ui/popover'
import {
  AlertDialog, AlertDialogAction, AlertDialogCancel,
  AlertDialogContent, AlertDialogDescription,
  AlertDialogFooter, AlertDialogHeader, AlertDialogTitle,
} from '@/components/ui/alert-dialog'
import {
  MEAL_ORDER_LABELS, MEAL_ORDER_LABELS_EN, MEAL_SOURCE_LABELS, MEAL_SOURCE_LABELS_EN,
  MEAL_TAG_LABELS, MEAL_TAG_LABELS_EN, type CalendarEvent,
} from '@/domain/event'
import { useMediaQuery } from '@/hooks/useMediaQuery'
import { useAppSettingsStore } from '@/stores/settingsStore'
import { CancelRecurringEventsDialog } from './CancelRecurringEventsDialog'
import './EventDetailCard.css'

interface EventDetailCardProps {
  event: CalendarEvent
  anchorEl: HTMLElement
  onEdit: () => void
  onDelete: () => void
  onClose: () => void
}

const SLEEP_QUALITY_LABELS = ['', '较差', '不好', '一般', '良好', '很好']
const SLEEP_QUALITY_LABELS_EN = ['', 'Very poor', 'Poor', 'Fair', 'Good', 'Very good']

function formatClock(date: Date): string {
  return `${String(date.getHours()).padStart(2, '0')}:${String(date.getMinutes()).padStart(2, '0')}`
}

function formatDate(date: Date, en: boolean, includeYear: boolean): string {
  if (!en) {
    const year = includeYear ? `${date.getFullYear()}年` : ''
    const weekday = date.toLocaleDateString('zh-CN', { weekday: 'long' })
    return `${year}${date.getMonth() + 1}月${date.getDate()}日 ${weekday}`
  }
  return date.toLocaleDateString('en-US', {
    weekday: 'short', month: 'short', day: 'numeric', year: includeYear ? 'numeric' : undefined,
  })
}

function formatDuration(ms: number, en: boolean): string {
  if (ms > 0 && ms < 60_000) return en ? '<1 min' : '不足 1 分钟'
  const minutes = Math.max(0, Math.round(ms / 60_000))
  const hours = Math.floor(minutes / 60)
  const remainder = minutes % 60
  const mins = en ? `${remainder} min` : `${remainder} 分钟`
  if (!hours) return mins
  const hrs = en ? `${hours} h` : `${hours} 小时`
  return remainder ? `${hrs} ${mins}` : hrs
}

function MoonPip({ filled }: { filled: boolean }) {
  return (
    <svg width="13" height="13" viewBox="0 0 16 16" aria-hidden="true">
      <path
        d="M10.6 2 a6 6 0 1 0 4 10.6 A7.2 7.2 0 0 1 10.6 2 Z"
        fill={filled ? 'currentColor' : 'none'}
        stroke={filled ? 'none' : 'currentColor'}
        strokeWidth={1.3}
      />
    </svg>
  )
}

export function EventDetailCard({ event, anchorEl, onEdit, onDelete, onClose }: EventDetailCardProps) {
  const [showConfirm, setShowConfirm] = useState(false)
  const [showCancelSeries, setShowCancelSeries] = useState(false)
  const en = useAppSettingsStore(s => s.settings.language) === 'en'
  const narrow = useMediaQuery('(max-width: 720px)')
  const titleId = useId()
  const cardRef = useRef<HTMLDivElement>(null)
  const deleteRef = useRef<HTMLButtonElement>(null)
  const repeatRef = useRef<HTMLButtonElement>(null)
  const virtualRef = useMemo(() => ({ current: anchorEl }), [anchorEl])

  const title = event.title.trim()
  const description = event.description?.trim()
  const location = event.location?.trim()
  const start = new Date(event.startTime)
  const end = new Date(event.endTime)
  const sameDay = start.toDateString() === end.toDateString()
  const includeYear = start.getFullYear() !== end.getFullYear()
  const startDate = formatDate(start, en, includeYear)
  const duration = formatDuration(event.endTime - event.startTime, en)
  const td = event.typedData
  const sleep = td?.type === 'sleep' ? td : null
  const quality = sleep ? (sleep.quality ?? 3) : null
  const tags: string[] = []

  if (sleep?.sleepType === 'nap') tags.push(en ? 'Nap' : '小睡')
  if (sleep?.sleepType === 'insomnia') tags.push(en ? 'Insomnia' : '失眠')
  if (sleep?.hasNightmare) tags.push(en ? 'Nightmare' : '噩梦')
  if (sleep?.hasAwakening) tags.push(en ? 'Awakening' : '夜醒')
  if (td?.type === 'meal') {
    const order = (en ? MEAL_ORDER_LABELS_EN : MEAL_ORDER_LABELS)[td.mealOrder]
    const source = (en ? MEAL_SOURCE_LABELS_EN : MEAL_SOURCE_LABELS)[td.source]
    if (order) tags.push(order)
    if (source) tags.push(source)
    const foodLabels = en ? MEAL_TAG_LABELS_EN : MEAL_TAG_LABELS
    for (const tag of td.foodTags ?? []) {
      if (foodLabels[tag]) tags.push(foodLabels[tag])
    }
  }
  const normalizedTitle = title.toLocaleLowerCase()
  const detailTags = [...new Set(tags)].filter(tag => tag.toLocaleLowerCase() !== normalizedTitle)
  const editLabel = en ? 'Edit' : '编辑'
  const deleteLabel = en ? 'Delete' : '删除'

  return (
    <>
      <Popover open>
        <PopoverAnchor virtualRef={virtualRef} />
        <PopoverContent
          ref={cardRef}
          side={narrow ? 'bottom' : 'right'}
          className="event-detail-card focus-ring-custom"
          aria-labelledby={titleId}
          tabIndex={0}
          onOpenAutoFocus={e => {
            e.preventDefault()
            cardRef.current?.focus({ preventScroll: true })
          }}
          onPointerDownOutside={e => {
            if (showConfirm || showCancelSeries) e.preventDefault()
            else onClose()
          }}
          onEscapeKeyDown={e => {
            e.preventDefault()
            if (showConfirm || showCancelSeries) return
            anchorEl.focus({ preventScroll: true })
            onClose()
          }}
        >
          <div className="event-detail-scene" aria-hidden="true" inert>
            <JournalScene scene={event.typedData?.type ?? 'note'} />
          </div>

          <div className="event-detail-body">
            <div className="event-detail-heading">
              <span className="event-detail-category" aria-hidden="true" style={{ backgroundColor: `var(--event-${event.color}-fill, var(--paper-card-accent))` }} />
              <h2 id={titleId} className="event-detail-title" data-untitled={!title || undefined}>
                {title || (en ? 'Untitled' : '无标题')}
              </h2>
              <div className="event-detail-actions">
                <button type="button" className="event-detail-action focus-ring-custom" onClick={onEdit} aria-label={editLabel} title={editLabel}>
                  <Pencil size={16} aria-hidden="true" />
                </button>
                <button ref={deleteRef} type="button" className="event-detail-action event-detail-danger focus-ring-custom" onClick={() => setShowConfirm(true)} aria-label={deleteLabel} title={deleteLabel}>
                  <Trash2 size={16} aria-hidden="true" />
                </button>
              </div>
            </div>

            <div className="event-detail-schedule">
              {sameDay ? (
                <div>
                  <div>{startDate}</div>
                  <div className="event-detail-clock">
                    <time dateTime={start.toISOString()}>{formatClock(start)}</time>
                    {' – '}
                    <time dateTime={end.toISOString()}>{formatClock(end)}</time>
                  </div>
                </div>
              ) : (
                <div className="event-detail-spanning">
                  <time dateTime={start.toISOString()}>{startDate} <span className="event-detail-clock">{formatClock(start)}</span></time>
                  <div>
                    {en ? 'to ' : '至 '}
                    <time dateTime={end.toISOString()}>{formatDate(end, en, includeYear)} <span className="event-detail-clock">{formatClock(end)}</span></time>
                  </div>
                </div>
              )}
              <span className="event-detail-duration">{duration}</span>
            </div>

            {quality != null && (
              <div className="event-detail-quality">
                <span>{en ? 'Sleep quality' : '睡眠质量'}</span>
                <span className="event-detail-moons" aria-hidden="true">
                  {[1, 2, 3, 4, 5].map(i => <MoonPip key={i} filled={quality >= i} />)}
                </span>
                <span>{(en ? SLEEP_QUALITY_LABELS_EN : SLEEP_QUALITY_LABELS)[quality]}</span>
              </div>
            )}

            {detailTags.length > 0 && (
              <ul className="event-detail-tags" role="list">
                {detailTags.map(tag => <li key={tag}>{tag}</li>)}
              </ul>
            )}

            {description && description !== title && <p className="event-detail-note">{description}</p>}
            {location && (
              <div className="event-detail-location">
                <MapPin size={15} aria-hidden="true" />
                <span><span className="sr-only">{en ? 'Location ' : '地点 '}</span>{location}</span>
              </div>
            )}

            {event.recurrence && (
              <div className="event-detail-repeat">
                <p>{en ? 'Weekly repeat · Edit applies only to this event' : '每周重复 · 编辑仅修改当前事件'}</p>
                <button ref={repeatRef} type="button" className="event-detail-repeat-action focus-ring-custom" onClick={() => setShowCancelSeries(true)}>
                  {en ? 'Cancel repeats from this week' : '从本周起取消重复'}
                </button>
              </div>
            )}
          </div>
        </PopoverContent>
      </Popover>

      <AlertDialog open={showConfirm} onOpenChange={setShowConfirm}>
        <AlertDialogContent
          className="event-detail-confirm"
          onCloseAutoFocus={e => {
            e.preventDefault()
            deleteRef.current?.focus({ preventScroll: true })
          }}
        >
          <AlertDialogHeader>
            <AlertDialogTitle>{en ? 'Delete event?' : '删除事件？'}</AlertDialogTitle>
            <AlertDialogDescription>
              {en
                ? (title ? `“${title}” will be deleted. You can undo this.` : 'Only this event will be deleted. You can undo this.')
                : (title ? `仅删除本次“${title}”，可撤销。` : '仅删除本次事件，可撤销。')}
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>{en ? 'Cancel' : '取消'}</AlertDialogCancel>
            <AlertDialogAction onClick={onDelete} className="bg-color-text-danger text-white">
              {deleteLabel}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
      {event.recurrence && (
        <CancelRecurringEventsDialog
          event={event}
          open={showCancelSeries}
          onOpenChange={open => {
            setShowCancelSeries(open)
            if (!open) requestAnimationFrame(() => repeatRef.current?.focus({ preventScroll: true }))
          }}
          onCancelled={onClose}
        />
      )}
    </>
  )
}
