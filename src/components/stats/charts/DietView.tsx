import { useEffect, useId, useMemo, useRef, useState, type CSSProperties, type KeyboardEvent } from 'react'
import { addDays, addMonths, format } from 'date-fns'
import { PanelRight, Utensils, X } from 'lucide-react'
import type { CalendarEvent, MealOrder, MealSource } from '@/domain/event'
import { MEAL_ORDER_LABELS, MEAL_SOURCE_LABELS, MEAL_TAG_LABELS } from '@/domain/event'
import { formatISODate } from '@/domain/time'
import { DIET_COLORS, DIET_ORDERS, dietFrequencyRows, dietReviewDays, dietReviewRange, dietTimelineLayout, dietTimelineStartHour, type DietScope } from './dietReviewModel'
import { StatsHeader } from './StatsHeader'
import './weekTimeline.css'
import './diet-review.css'

interface Props {
  rangeEvents: CalendarEvent[]
  anchorDate?: Date
  mode: 'timeline' | 'frequency'
  onModeChange: (mode: 'timeline' | 'frequency') => void
  onAnchorChange?: (date: Date) => void
}

function mealStyle(order: MealOrder): CSSProperties {
  const color = DIET_COLORS[order]
  return { '--diet-meal-color': `var(--event-${color}-fill)` } as CSSProperties
}

function keyboardTabs(event: KeyboardEvent<HTMLDivElement>) {
  if (!['ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(event.key)) return
  const tabs = Array.from(event.currentTarget.querySelectorAll<HTMLButtonElement>('[role="tab"]'))
  const index = tabs.findIndex((tab) => tab === document.activeElement)
  const next = event.key === 'Home' ? 0 : event.key === 'End' ? tabs.length - 1 : (index + (event.key === 'ArrowRight' ? 1 : -1) + tabs.length) % tabs.length
  event.preventDefault()
  tabs[next]?.click()
  tabs[next]?.focus()
}

export function DietView({ rangeEvents, anchorDate, mode, onModeChange, onAnchorChange }: Props) {
  const [localAnchor, setLocalAnchor] = useState(() => new Date())
  const anchor = anchorDate ?? localAnchor
  const [frequencyScope, setFrequencyScope] = useState<DietScope>('week')
  const scope = mode === 'timeline' ? 'week' : frequencyScope
  const [selected, setSelected] = useState<{ date: string; eventId?: string } | null>(null)
  const [detailOpen, setDetailOpen] = useState(false)
  const [sort, setSort] = useState<'count' | 'name'>('count')
  const id = useId()
  const detailButton = useRef<HTMLButtonElement>(null)
  const days = useMemo(() => dietReviewDays(rangeEvents, anchor, scope), [rangeEvents, anchor, scope])
  const { start, end } = dietReviewRange(anchor, scope)
  const calendarRef = useRef<HTMLDivElement>(null)
  const [available, setAvailable] = useState(0)
  const startHour = useMemo(() => dietTimelineStartHour(days), [days])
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
  }, [startHour, mode])
  const timeline = useMemo(() => {
    if (available <= 0) return dietTimelineLayout(days)
    let pixelsPerHour = Math.min(30, available / (24 - startHour))
    for (let attempt = 0; attempt < 5; attempt++) {
      const layout = dietTimelineLayout(days, pixelsPerHour)
      if (layout.height <= available || pixelsPerHour <= 11) return layout
      pixelsPerHour *= Math.max(0.6, (available / layout.height) * 0.97)
    }
    return dietTimelineLayout(days, pixelsPerHour)
  }, [days, available, startHour])
  // 卡片变矮时压缩到 2 小时一刻度会挤成一团，按实际像素间距换 3/4 小时刻度。
  const tickStep = timeline.pixelsPerHour >= 21 ? 2 : timeline.pixelsPerHour >= 15 ? 3 : 4
  const axisHours = useMemo(() => {
    const hours: number[] = []
    for (let hour = timeline.startHour; hour < 24; hour += tickStep) hours.push(hour)
    hours.push(24)
    return hours
  }, [timeline.startHour, tickStep])
  const frequency = useMemo(() => dietFrequencyRows(days, scope), [days, scope])
  const rows = sort === 'name' ? [...frequency.rows].sort((a, b) => a.title.localeCompare(b.title, 'zh-CN')) : frequency.rows
  const maxCount = Math.max(1, ...rows.map((row) => row.total))
  const today = formatISODate(new Date())
  const selectedDay = days.find((day) => day.key === selected?.date)
    ?? days.find((day) => day.key === today)
    ?? days.find((day) => day.meals.length > 0)
    ?? days[0]

  function changeAnchor(date: Date) {
    if (onAnchorChange) onAnchorChange(date)
    else setLocalAnchor(date)
    setSelected(null)
  }

  function step(direction: number) {
    changeAnchor(scope === 'month' ? addMonths(start, direction) : addDays(start, direction * 7))
  }

  const rangeLabel = scope === 'month'
    ? format(start, 'yyyy 年 M 月')
    : `${format(start, 'MM.dd')} – ${format(addDays(end, -1), 'MM.dd')}`
  const legend = <div className="diet-legend">{DIET_ORDERS.map((order) => (
    <span key={order} style={mealStyle(order)}><i className="diet-dot" />{MEAL_ORDER_LABELS[order]}</span>
  ))}</div>

  return (
    <div className="dv-root diet-review">
      <StatsHeader
        title="饮食"
        subtitle={rangeLabel}
        segments={[
          { id: 'timeline', label: '时间线' },
          { id: 'frequency', label: '食物次数' },
        ]}
        value={mode}
        onChange={(next) => onModeChange(next as 'timeline' | 'frequency')}
        onStep={step}
        stepLabel={scope === 'month'
          ? { prev: '上一月', next: '下一月' }
          : { prev: '上一周', next: '下一周' }}
      />

      <section className="diet-panel" aria-label="饮食复盘">
        <div className="diet-toolbar">
          {legend}
          <div className="diet-toolbar-end">
            {mode === 'timeline'
              ? <button type="button" ref={detailButton} className="diet-icon" aria-label={detailOpen ? '收起当天详情' : '展开当天详情'} aria-expanded={detailOpen} onClick={() => setDetailOpen(!detailOpen)}><PanelRight size={17} /></button>
              : <div className="stats-lens-tabs diet-scope-tabs" role="tablist" aria-label="统计范围" onKeyDown={keyboardTabs}>{(['week', 'month'] as const).map((value) => <button type="button" key={value} role="tab" aria-selected={frequencyScope === value} tabIndex={frequencyScope === value ? 0 : -1} onClick={() => setFrequencyScope(value)}>{value === 'week' ? '周' : '月'}</button>)}</div>}
          </div>
        </div>

        <div id={`${id}-panel-timeline`} role="tabpanel" aria-label="时间线" hidden={mode !== 'timeline'}>
          <div className={`diet-calendar-layout${detailOpen ? '' : ' is-closed'}`}>
            <div className="diet-calendar-scroll" ref={calendarRef}>
              <div className="diet-calendar">
                <div className="diet-week-header"><span className="diet-axis-heading">时刻</span>{days.map((day) => <button type="button" key={day.key} className={`diet-day-head${day.key === selectedDay.key ? ' is-selected' : ''}`} aria-pressed={day.key === selectedDay.key} aria-label={`${format(day.date, 'M月d日')}，${day.meals.length}餐`} onClick={() => { setSelected({ date: day.key }); setDetailOpen(true) }}><span>周{'日一二三四五六'[day.date.getDay()]}</span><b>{day.date.getDate()}</b><small>{day.meals.length ? `${day.meals.length} 餐` : '未记录'}</small></button>)}</div>
                <div className="diet-plot" style={{ height: timeline.height }}>
                  <div className="diet-time-axis">{axisHours.map((hour) => <span key={hour} style={{ top: (hour - timeline.startHour) * timeline.pixelsPerHour + 8 }}>{String(hour).padStart(2, '0')}:00</span>)}</div>
                  <div className="diet-day-columns">{days.map((day, index) => <div key={day.key} className={`diet-day-column${day.key === selectedDay.key ? ' is-selected' : ''}`}>
                    {timeline.columns[index].map(({ meal, top, actualTop }) => <div key={meal.eventId} className="diet-meal-position" style={mealStyle(meal.mealOrder)}>
                      {top > actualTop && <span className="diet-meal-connector" aria-hidden="true" style={{ top: actualTop, height: top - actualTop }} />}
                      <span className="diet-actual-time" aria-hidden="true" style={{ top: actualTop }} />
                      <button type="button" className={`diet-meal${selected?.eventId === meal.eventId ? ' is-focused' : ''}`} style={{ top, height: timeline.cardHeight }} aria-label={`${format(day.date, 'M月d日')} ${format(meal.startTime, 'HH:mm')} ${MEAL_ORDER_LABELS[meal.mealOrder]}：${meal.title}`} title={`${format(meal.startTime, 'HH:mm')} ${MEAL_ORDER_LABELS[meal.mealOrder]} · ${meal.title}`} onClick={() => { setSelected({ date: day.key, eventId: meal.eventId }); setDetailOpen(true) }}><span className="diet-meal-time"><time>{format(meal.startTime, 'HH:mm')}</time><span>{MEAL_ORDER_LABELS[meal.mealOrder]}</span></span><span className="diet-meal-name">{meal.title}</span></button>
                    </div>)}
                  </div>)}</div>
                </div>
              </div>
            </div>
            {detailOpen && <aside className="diet-detail" aria-label="当天饮食详情" aria-live="polite"><div className="diet-detail-header"><span>当天饮食</span><button type="button" className="diet-icon" aria-label="关闭当天详情" onClick={() => { setDetailOpen(false); detailButton.current?.focus() }}><X size={16} /></button></div><h2>{format(selectedDay.date, 'M月d日')} <small>周{'日一二三四五六'[selectedDay.date.getDay()]}</small></h2><p className="diet-detail-sub">{selectedDay.meals.length ? `记录了 ${selectedDay.meals.length} 餐` : '暂无饮食记录'}</p><div className="diet-detail-list">{selectedDay.meals.map((meal) => <article key={meal.eventId} className={`diet-detail-item${selected?.eventId === meal.eventId ? ' is-focused' : ''}`} style={mealStyle(meal.mealOrder)}><header><span>{MEAL_ORDER_LABELS[meal.mealOrder]}</span><time>{format(meal.startTime, 'HH:mm')}</time></header><p>{meal.title}</p><div className="diet-tags"><span>{MEAL_SOURCE_LABELS[meal.source as MealSource] ?? meal.source}</span>{meal.foodTags.map((tag) => <span key={tag}>{MEAL_TAG_LABELS[tag]}</span>)}</div></article>)}</div><p className="diet-detail-note">{selectedDay.meals.length ? '点选其他日期，回看那一天的三餐。' : '未记录不等于没有吃饭。记录饮食后，可在这里回看。'}</p></aside>}
          </div>
        </div>

        <div id={`${id}-panel-frequency`} role="tabpanel" aria-label="食物次数" hidden={mode !== 'frequency'}>
          <div className="diet-frequency"><div className="diet-frequency-top"><select aria-label="食物排序" value={sort} onChange={(event) => setSort(event.target.value === 'name' ? 'name' : 'count')}><option value="count">按次数从多到少</option><option value="name">按食物名称</option></select></div>
            {rows.length === 0 ? <div className="diet-empty"><Utensils size={28} /><h2>这段时间，还没有饮食记录</h2><p>记录饮食后，可在这里回看食物与出现次数。</p><button type="button" className="diet-button" onClick={() => changeAnchor(new Date())}>回到{scope === 'month' ? '本月' : '本周'}</button></div> : <div className="diet-table-scroll"><table className="diet-frequency-table"><caption className="sr-only">{scope === 'month' ? '本月' : '本周'}食物出现次数</caption><thead><tr><th scope="col">食物 · {rows.length} 种</th>{frequency.columns.map((column, index) => <th scope="col" key={column.key}>{scope === 'week' ? `周${'日一二三四五六'[column.start.getDay()]}` : `第${index + 1}周`}<small>{scope === 'week' ? format(column.start, 'MM.dd') : `${format(column.start, 'M.d')}–${format(column.end, 'M.d')}`}</small></th>)}<th scope="col">总次数</th></tr></thead><tbody>{rows.map((row, index) => <tr key={row.title}><th scope="row"><span className="diet-food-index">{String(index + 1).padStart(2, '0')}</span>{row.title}</th>{row.cells.map((cell, columnIndex) => <td key={columnIndex}>{cell.length === 0 ? <span className="diet-dash">—</span> : scope === 'month' ? <span>{cell.length}</span> : <div className="diet-frequency-dots">{cell.map((meal) => <span key={meal.eventId} role="img" aria-label={`${format(meal.startTime, 'HH:mm')} ${MEAL_ORDER_LABELS[meal.mealOrder]}`} title={`${format(meal.startTime, 'HH:mm')} ${MEAL_ORDER_LABELS[meal.mealOrder]}`} style={mealStyle(meal.mealOrder)} className="diet-dot" />)}</div>}</td>)}<td><div className="diet-frequency-total"><span aria-hidden="true"><i style={{ width: `${row.total / maxCount * 100}%` }} /></span><b>{row.total}</b></div></td></tr>)}</tbody></table></div>}
          </div>
        </div>
      </section>
    </div>
  )
}
