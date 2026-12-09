import { useEffect, useMemo, useRef, useState } from 'react'
import { Link, useSearchParams } from 'react-router-dom'
import { addDays } from 'date-fns'
import type { CalendarEvent } from '@/domain/event'
import { formatISODate, formatTime, getWeekDays, getWeekStart, isEventOnDay } from '@/domain/time'
import { useEventStore } from '@/stores/eventStore'
import { statsDateTarget, statsEventTarget, statsLogDate } from '@/features/action/statsNavigation'

/** Date-driven log, separate from the planning board and its retired log tab. */
export function StatsDateLog() {
  const [params, setParams] = useSearchParams()
  const dateParam = params.get('date')
  const date = useMemo(() => statsLogDate(dateParam), [dateParam])
  const dateKey = formatISODate(date)
  const weekKey = formatISODate(getWeekStart(date, 1))
  const weekStart = useMemo(() => statsLogDate(weekKey), [weekKey])
  const days = useMemo(() => getWeekDays(weekStart), [weekStart])
  const queryRange = useEventStore((s) => s.queryRange)
  const [result, setResult] = useState<{ week: string; events: CalendarEvent[]; error?: string } | null>(null)
  const [retry, setRetry] = useState(0)
  const targetRef = useRef<HTMLElement>(null)

  useEffect(() => {
    let cancelled = false
    queryRange(weekStart.getTime(), addDays(weekStart, 7).getTime()).then(
      (events) => { if (!cancelled) setResult({ week: weekKey, events }) },
      (error: unknown) => {
        if (!cancelled) setResult({ week: weekKey, events: [], error: error instanceof Error ? error.message : '日志加载失败' })
      },
    )
    return () => { cancelled = true }
  }, [queryRange, weekStart, weekKey, retry])

  const ready = result?.week === weekKey && !result.error
  useEffect(() => {
    if (!ready) return
    const target = targetRef.current
    target?.scrollIntoView?.({ block: 'center', behavior: 'auto' })
    target?.focus({ preventScroll: true })
  }, [dateKey, ready])

  function moveDay(offset: number) {
    setParams({ date: formatISODate(addDays(date, offset)) })
  }

  return (
    <main className="flex-1 min-h-0 overflow-y-auto p-6 text-text-primary" aria-label="统计日期日志">
      <style>{`
        .stats-log-day { margin: 16px auto; max-width: 760px; padding: 16px; border: 1px solid var(--border-subtle); border-radius: 10px; }
        .stats-log-day[data-highlighted="true"] { background: var(--surface-sunken); outline: 2px solid var(--accent); outline-offset: 2px; }
        .stats-log-day a { display: block; margin-top: 8px; }
      `}</style>
      <header className="flex flex-wrap items-center justify-center gap-4">
        <h1>日期日志</h1>
        <button type="button" onClick={() => moveDay(-1)} aria-label="前一天">←</button>
        <label>日期 <input type="date" value={dateKey} onChange={(e) => {
          if (e.target.value) setParams({ date: e.target.value })
        }} /></label>
        <button type="button" onClick={() => moveDay(1)} aria-label="后一天">→</button>
        <Link to={statsDateTarget(date, false)}>在日历中查看</Link>
      </header>
      {result?.week !== weekKey && <p role="status">正在加载日志…</p>}
      {result?.week === weekKey && result.error && (
        <div role="alert">{result.error} <button type="button" onClick={() => setRetry((n) => n + 1)}>重试</button></div>
      )}
      {ready && days.map((day) => {
        const key = formatISODate(day)
        const targeted = key === dateKey
        const events = result.events.filter((event) => event.deletedAt == null && isEventOnDay(event, day))
          .sort((a, b) => a.startTime - b.startTime || a.id.localeCompare(b.id))
        return (
          <section key={key} ref={targeted ? targetRef : undefined} tabIndex={-1}
            aria-label={`${key} 日志`} data-highlighted={targeted} className="stats-log-day">
            <h2>{key}</h2>
            {events.length === 0 ? <p>无记录</p> : events.map((event) => (
              <Link key={event.id} to={statsEventTarget(event)}>
                {formatTime(event.startTime, '24h')}–{formatTime(event.endTime, '24h')} {event.title}
              </Link>
            ))}
          </section>
        )
      })}
    </main>
  )
}
