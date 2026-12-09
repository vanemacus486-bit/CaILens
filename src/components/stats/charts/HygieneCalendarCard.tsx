import './weekTimeline.css'
import './HygieneCalendarCard.css'
/**
 * # HygieneCalendarCard — 卫生时刻图
 *
 * 与饮食时刻图共用同一套骨架（7 列日历 + 自适应小时轴），
 * 不是另一套列表式呈现：复盘五个视角看起来必须是同一种图表。
 */

import { useEffect, useMemo, useRef, useState, type CSSProperties } from 'react'
import { format, isSameDay, startOfWeek } from 'date-fns'
import type { CalendarEvent } from '@/domain/event'
import type { HygieneActivityDef } from '@/domain/hygieneActivity'
import { hygieneColorVar } from '@/domain/hygieneActivity'
import type { AppLanguage } from '@/i18n/types'
import { groupHygieneByDay } from '@/domain/hygieneStats'
import { dateRange } from '@/domain/dateRange'

interface Props {
  rangeEvents: CalendarEvent[]
  activities: readonly HygieneActivityDef[]
  language: AppLanguage
  /** 外部控制的锚点日期 */
  anchorDate?: Date
}

const HOUR_MS = 3_600_000
const DAY_MS = 24 * HOUR_MS

function hourOfDay(ts: number): number {
  const d = new Date(ts)
  return d.getHours() + d.getMinutes() / 60
}

export function HygieneCalendarCard({ rangeEvents, activities, anchorDate: anchorDateProp }: Props) {
  const viewRange = useMemo(() => {
    const d = anchorDateProp ?? new Date()
    const start = startOfWeek(d, { weekStartsOn: 1 })
    return { start: start.getTime(), end: start.getTime() + 7 * DAY_MS }
  }, [anchorDateProp])

  const dailyActivities = useMemo(() => {
    const range = dateRange(viewRange.start, viewRange.end)
    return groupHygieneByDay(rangeEvents, range, activities, true)
  }, [rangeEvents, activities, viewRange])

  const today = useMemo(() => new Date(), [])

  const columns = useMemo(() => dailyActivities.map((day) => {
    const date = new Date(day.date + 'T00:00:00')
    return {
      key: day.date,
      date,
      isToday: isSameDay(date, today),
      items: day.items.map((it) => ({ ...it, hour: hourOfDay(it.startTime) })),
    }
  }), [dailyActivities, today])

  const startHour = useMemo(
    () => (columns.some((day) => day.items.some((it) => it.hour < 6)) ? 0 : 6),
    [columns],
  )

  const calendarRef = useRef<HTMLDivElement>(null)
  const [available, setAvailable] = useState(0)

  useEffect(() => {
    const element = calendarRef.current
    if (!element) return
    const fit = () => {
      const header = element.querySelector<HTMLElement>('.diet-week-header')?.offsetHeight ?? 64
      setAvailable(Math.max(0, element.clientHeight - header - 12))
    }
    fit()
    if (typeof ResizeObserver === 'undefined') return
    const observer = new ResizeObserver(fit)
    observer.observe(element)
    return () => observer.disconnect()
  }, [startHour])

  // 与饮食同一套反算：先按每小时 30px 起算，放不下就按比例回退。
  const timeline = useMemo(() => {
    const build = (pixelsPerHour: number) => {
      const cardHeight = Math.max(40, Math.min(64, Math.round(pixelsPerHour * 1.9)))
      let height = (24 - startHour) * pixelsPerHour + 8
      const cells = columns.map((day) => {
        let lastBottom = -8
        return day.items.map((it) => {
          const actualTop = (it.hour - startHour) * pixelsPerHour + 8
          const top = Math.max(actualTop, lastBottom + 8)
          lastBottom = top + cardHeight
          height = Math.max(height, lastBottom + 12)
          return { item: it, top }
        })
      })
      return { pixelsPerHour, cardHeight, height, cells }
    }
    if (available <= 0) return build(30)
    let pixelsPerHour = Math.min(30, available / (24 - startHour))
    for (let attempt = 0; attempt < 5; attempt++) {
      const layout = build(pixelsPerHour)
      if (layout.height <= available || pixelsPerHour <= 11) return layout
      pixelsPerHour *= Math.max(0.6, (available / layout.height) * 0.97)
    }
    return build(pixelsPerHour)
  }, [columns, available, startHour])

  const tickStep = timeline.pixelsPerHour >= 21 ? 2 : timeline.pixelsPerHour >= 15 ? 3 : 4
  const axisHours = useMemo(() => {
    const hours: number[] = []
    for (let hour = startHour; hour < 24; hour += tickStep) hours.push(hour)
    hours.push(24)
    return hours
  }, [startHour, tickStep])

  const legend = useMemo(() => {
    const seen = new Map<string, HygieneActivityDef>()
    for (const day of columns) {
      for (const it of day.items) {
        if (!seen.has(it.activityId)) {
          const def = activities.find((a) => a.id === it.activityId)
          if (def) seen.set(it.activityId, def)
        }
      }
    }
    return [...seen.values()]
  }, [columns, activities])

  const hasAny = columns.some((day) => day.items.length > 0)

  return (
    <div className="hcc-root">
      {legend.length > 0 && (
        <div className="diet-legend hcc-legend">
          {legend.map((activity) => (
            <span key={activity.id} style={{ '--diet-meal-color': hygieneColorVar(activity.color) } as CSSProperties}>
              <i className="diet-dot" />{activity.name}
            </span>
          ))}
        </div>
      )}

      <div className="diet-calendar" ref={calendarRef}>
        <div className="diet-week-header">
          <span className="diet-axis-heading">时刻</span>
          {columns.map((day) => (
            <div
              key={day.key}
              className={`diet-day-head${day.isToday ? ' is-selected' : ''}`}
            >
              <span>周{'日一二三四五六'[day.date.getDay()]}</span>
              <b>{day.date.getDate()}</b>
              <small>{day.items.length ? `${day.items.length} 次` : '未记录'}</small>
            </div>
          ))}
        </div>

        <div className="diet-plot" style={{ height: timeline.height }}>
          <div className="diet-time-axis">
            {axisHours.map((hour) => (
              <span key={hour} style={{ top: (hour - startHour) * timeline.pixelsPerHour + 8 }}>
                {String(hour).padStart(2, '0')}:00
              </span>
            ))}
          </div>
          <div className="diet-day-columns">
            {columns.map((day, index) => (
              <div key={day.key} className={`diet-day-column${day.isToday ? ' is-selected' : ''}`}>
                {timeline.cells[index].map(({ item, top }) => (
                  <div
                    key={item.eventId}
                    className="diet-meal-position"
                    style={{ '--diet-meal-color': hygieneColorVar(item.colorKey) } as CSSProperties}
                  >
                    <button
                      type="button"
                      className="diet-meal"
                      style={{ top, height: timeline.cardHeight }}
                      title={`${format(item.startTime, 'HH:mm')} ${item.name}${item.title && item.title !== item.name ? ' · ' + item.title : ''}`}
                      aria-label={`${format(day.date, 'M月d日')} ${format(item.startTime, 'HH:mm')} ${item.name}`}
                    >
                      <span className="diet-meal-time">
                        <time>{format(item.startTime, 'HH:mm')}</time>
                        <span>{item.name}</span>
                      </span>
                      {item.title && item.title !== item.name && (
                        <span className="diet-meal-name">{item.title}</span>
                      )}
                    </button>
                  </div>
                ))}
              </div>
            ))}
          </div>
        </div>
      </div>

      {!hasAny && <p className="hcc-empty">这一周还没有卫生记录</p>}
    </div>
  )
}
