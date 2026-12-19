import './DurationView.css'
import { Fragment, useEffect, useMemo, useState, type CSSProperties, type FormEvent } from 'react'
import { Dialog, DialogClose, DialogContent, DialogTitle, DialogTrigger } from '@/components/ui/dialog'
import { customDurationRange, durationAxis, durationValue, seasonAt, seasonRange, summarizeEventDuration, type DurationMode, type DurationRange, type DurationRow, type Season } from '@/domain/eventDuration'
import type { CalendarEvent } from '@/domain/event'
import { formatISODate } from '@/domain/time'
import { eventColorTokens } from '@/lib/eventColors'
import { useCategoryStore } from '@/stores/categoryStore'
import { useEventStore } from '@/stores/eventStore'
import { useAppSettingsStore } from '@/stores/settingsStore'

const copy = {
  zh: {
    title: '事件用时', year: '年份', periods: ['春', '夏', '秋', '冬', '自选'], from: '起始日期', to: '结束日期', apply: '应用', invalid: '结束日期需晚于或等于起始日期',
    time: '累计用时', span: '首末跨度', filter: '分类筛选', search: '搜索事件', select: '选择事件', event: '事件', timeColumn: '用时', spanColumn: '跨度',
    hour: '时', minute: '分', day: '天', axisHours: '小时', restore: '恢复全部', clear: '清空选择', done: '完成', unknownCategory: '未分类', noMatch: '没有匹配的事件', noRows: '这段时间没有记录', noCategory: '请选择分类', noneSelected: '没有选中的事件',
    loading: '正在读取记录…', error: '未能读取这段时期的记录', retry: '重试', days: '实际记录',
    noteTime: '横条表示所选时期内累计投入的时间。点行查看每次用时。', noteSpan: '跨度从区间内首次记录算到末次，含首尾和中间空档。点行查看实际记录日。',
  },
  en: {
    title: 'Event time', year: 'Year', periods: ['Spring', 'Summer', 'Autumn', 'Winter', 'Custom'], from: 'Start date', to: 'End date', apply: 'Apply', invalid: 'The end date must be on or after the start date',
    time: 'Total time', span: 'First to last', filter: 'Categories', search: 'Search events', select: 'Choose events', event: 'Event', timeColumn: 'Time', spanColumn: 'Span',
    hour: 'h', minute: 'm', day: 'd', axisHours: 'h', restore: 'Show all', clear: 'Clear selection', done: 'Done', unknownCategory: 'Uncategorized', noMatch: 'No matching events', noRows: 'No records in this period', noCategory: 'Choose a category', noneSelected: 'No selected events in this period',
    loading: 'Loading records…', error: 'Could not load records for this period', retry: 'Retry', days: 'Recorded on',
    noteTime: 'Bars show total time spent in the selected period. Open an event to view its records.', noteSpan: 'Span counts the calendar days from first to last, including gaps. Open an event to view its records.',
  },
}

type Labels = typeof copy.zh
type Selection = Set<string> | null
const iso = (time: number) => formatISODate(new Date(time))
const matches = (value: string, query: string) => value.toLocaleLowerCase().includes(query.trim().toLocaleLowerCase())

function TimeText({ ms, labels }: { ms: number; labels: Labels }) {
  const minutes = Math.floor(ms / 60_000)
  if (!minutes) return <>＜1<small>{labels.minute}</small></>
  const hours = Math.floor(minutes / 60)
  return <>{hours > 0 && <>{hours}<small>{labels.hour}</small></>}{minutes % 60 > 0 && <>{minutes % 60}<small>{labels.minute}</small></>}</>
}

interface EventPickerProps {
  rows: DurationRow[]
  selected: Selection
  setSelected: (value: Selection) => void
  categoryInfo: (row: DurationRow) => { name: string; fill: string }
  labels: Labels
}

function EventPicker({ rows, selected, setSelected, categoryInfo, labels }: EventPickerProps) {
  const [search, setSearch] = useState('')
  const [draft, setDraft] = useState<Selection>(null)
  const sorted = useMemo(() => [...rows].sort((a, b) => a.title.localeCompare(b.title)), [rows])
  function toggle(id: string, checked: boolean) {
    const next = new Set(draft ?? rows.map(row => row.id))
    if (checked) next.add(id)
    else next.delete(id)
    setDraft(next)
  }
  return (
    <Dialog onOpenChange={open => { if (open) { setSearch(''); setDraft(selected) } }}>
      <DialogTrigger asChild><button type="button" className="duration-picker-trigger">{labels.select}{selected && ` · ${selected.size}`}</button></DialogTrigger>
      <DialogContent className="duration-picker" aria-describedby={undefined}>
        <DialogTitle>{labels.select}</DialogTitle>
        <input type="search" aria-label={labels.search} placeholder={labels.search} value={search} onChange={event => setSearch(event.target.value)} />
        <div className="duration-picker-list">
          {sorted.filter(row => matches(row.title, search) || matches(categoryInfo(row).name, search)).map(row => {
            const { name, fill } = categoryInfo(row)
            return <label key={row.id}><input type="checkbox" checked={draft === null || draft.has(row.id)} onChange={event => toggle(row.id, event.target.checked)} /><i style={{ background: fill }} /><span>{row.title}</span><small>{name}</small></label>
          })}
        </div>
        <div className="duration-picker-actions">
          <button type="button" onClick={() => setDraft(null)}>{labels.restore}</button>
          <button type="button" onClick={() => setDraft(new Set())}>{labels.clear}</button>
          <DialogClose asChild><button className="duration-primary" type="button" onClick={() => setSelected(draft)}>{labels.done}</button></DialogClose>
        </div>
      </DialogContent>
    </Dialog>
  )
}

export function DurationView() {
  const language = useAppSettingsStore(s => s.settings.language)
  const labels = language === 'zh' ? copy.zh : copy.en
  const categories = useCategoryStore(s => s.categories)
  const queryRange = useEventStore(s => s.queryRange)
  const currentEvents = useEventStore(s => s.events)
  const refreshedRange = useEventStore(s => s.rangeEvents)
  const [initial] = useState(() => seasonAt(new Date()))
  const [year, setYear] = useState(initial.year)
  const [period, setPeriod] = useState<Season | 'custom'>(initial.season)
  const [custom, setCustom] = useState(() => seasonRange(initial.year, initial.season))
  const [first, setFirst] = useState(() => iso(custom.start))
  const [last, setLast] = useState(() => iso(custom.end - 1))
  const [invalid, setInvalid] = useState(false)
  const [search, setSearch] = useState('')
  const [mode, setMode] = useState<DurationMode>('time')
  const [hiddenCategories, setHiddenCategories] = useState(new Set<string>())
  const [selected, setSelected] = useState<Selection>(null)
  const [opened, setOpened] = useState<string | null>(null)
  const [retry, setRetry] = useState(0)
  const { start, end } = period === 'custom' ? custom : seasonRange(year, period)
  const [result, setResult] = useState<{ start: number; end: number; retry: number; rows: DurationRow[] | null }>()

  useEffect(() => {
    let alive = true
    const range: DurationRange = { start, end: Math.min(end, Date.now()) }
    const loaded = range.end > range.start ? queryRange(range.start, range.end) : Promise.resolve<CalendarEvent[]>([])
    void loaded.then(events => {
      if (alive) setResult({ start, end, retry, rows: summarizeEventDuration(events, range) })
    }).catch(() => {
      if (alive) setResult({ start, end, retry, rows: null })
    })
    return () => { alive = false }
  }, [start, end, retry, queryRange, currentEvents, refreshedRange])

  const settled = result?.start === start && result.end === end && result.retry === retry ? result : undefined
  const all = useMemo(() => [...(settled?.rows ?? [])].sort((a, b) => durationValue(b, mode) - durationValue(a, mode) || b.milliseconds - a.milliseconds), [settled, mode])
  const axis = durationAxis(all.length ? durationValue(all[0], mode) : 0, mode)
  const unit = mode === 'span' ? labels.day : axis.hours ? labels.axisHours : labels.minute
  const categoryMap = useMemo(() => new Map(categories.map(category => [category.id, category])), [categories])
  const availableCategories = new Set(categories.filter(category => !category.deletedAt).map(category => category.id))
  all.forEach(row => availableCategories.add(row.categoryId))
  const allowed = all.filter(row => !hiddenCategories.has(row.categoryId))
  const visible = allowed.filter(row => selected === null || selected.has(row.id))
  const rows = visible.filter(row => matches(row.title, search))
  const years = Array.from({ length: initial.year - 1899 }, (_, index) => initial.year - index)

  function categoryInfo(row: DurationRow) {
    return { name: categoryMap.get(row.categoryId)?.name ?? labels.unknownCategory, fill: eventColorTokens(row.color, categoryMap.get(row.color)).fill }
  }
  function selectPeriod(next: Season | 'custom') {
    if (next === 'custom' && period !== 'custom') {
      setCustom({ start, end })
      setFirst(iso(start))
      setLast(iso(end - 1))
    }
    setPeriod(next)
    setInvalid(false)
    setOpened(null)
  }
  function apply(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    const range = customDurationRange(first, last)
    setInvalid(!range)
    if (range) { setCustom(range); setOpened(null) }
  }
  const empty = !all.length ? labels.noRows : !allowed.length ? labels.noCategory : !visible.length ? labels.noneSelected : labels.noMatch
  return (
    <section className="duration-view" aria-labelledby="duration-title">
      <div className="duration-line">
        <div><h1 id="duration-title">{labels.title}</h1><div className="duration-dates">{iso(start).replaceAll('-', '.')} — {iso(end - 1).replaceAll('-', '.')}</div></div>
        <div className="duration-group">
          {period !== 'custom' && <select aria-label={labels.year} value={year} onChange={event => { setYear(Number(event.target.value)); setOpened(null) }}>{years.map(value => <option key={value}>{value}</option>)}</select>}
          <div className="duration-choice">{labels.periods.map((label, index) => {
            const value = index === 4 ? 'custom' : index as Season
            return <button type="button" key={label} aria-pressed={period === value} onClick={() => selectPeriod(value)}>{label}</button>
          })}</div>
        </div>
      </div>
      {period === 'custom' && <form className="duration-range" onSubmit={apply}>
        <input type="date" aria-label={labels.from} required value={first} onChange={event => setFirst(event.target.value)} /> —
        <input type="date" aria-label={labels.to} required value={last} onChange={event => setLast(event.target.value)} />
        <button type="submit" className="duration-primary">{labels.apply}</button>{invalid && <small role="alert">{labels.invalid}</small>}
      </form>}
      <div className="duration-tools">
        <div className="duration-choice"><button type="button" aria-pressed={mode === 'time'} onClick={() => setMode('time')}>{labels.time}</button><button type="button" aria-pressed={mode === 'span'} onClick={() => setMode('span')}>{labels.span}</button></div>
        <div className="duration-group">
          <EventPicker rows={all} selected={selected} setSelected={value => { setSelected(value); setOpened(null) }} categoryInfo={categoryInfo} labels={labels} />
          <input type="search" aria-label={labels.search} placeholder={labels.search} value={search} onChange={event => { setSearch(event.target.value); setOpened(null) }} />
        </div>
      </div>
      <div className="duration-categories" role="group" aria-label={labels.filter}>{[...availableCategories].map(id => {
        const category = categoryMap.get(id)
        const selected = !hiddenCategories.has(id)
        return <button key={id} type="button" className="duration-category" style={{ '--event-tone': eventColorTokens(id, category).fill } as CSSProperties} aria-pressed={selected} onClick={() => {
          const next = new Set(hiddenCategories)
          if (selected) next.add(id)
          else next.delete(id)
          setHiddenCategories(next)
          setOpened(null)
        }}>{category?.name ?? id}</button>
      })}</div>
      <div className="duration-grid duration-head"><span>{labels.event}</span><div className="duration-axis">{axis.ticks.map((tick, index) => <span key={index} style={{ left: `${index * 25}%` }}>{tick}{index === 4 && unit}</span>)}</div>
        <button type="button" aria-pressed={mode === 'time'} onClick={() => setMode('time')}>{labels.timeColumn}{mode === 'time' && ' ↓'}</button>
        <button type="button" aria-pressed={mode === 'span'} onClick={() => setMode('span')}>{labels.spanColumn}{mode === 'span' && ' ↓'}</button>
      </div>
      {!settled && <div className="duration-empty" role="status">{labels.loading}</div>}
      {settled && !settled.rows && <div className="duration-empty" role="alert">{labels.error} <button type="button" onClick={() => setRetry(value => value + 1)}>{labels.retry}</button></div>}
      {settled?.rows && !rows.length && <div className="duration-empty" role="status">{empty}</div>}
      {rows.map(row => {
        const info = categoryInfo(row)
        return <Fragment key={row.id}>
          <button type="button" className="duration-grid duration-row" aria-expanded={opened === row.id} data-category={row.categoryId} data-color={row.color} aria-label={`${row.title} · ${info.name}`} onClick={() => setOpened(opened === row.id ? null : row.id)}>
            <span className="duration-name"><i /><span title={`${row.title} · ${info.name}`}>{row.title}</span></span>
            <span className="duration-plot"><span key={`${start}-${end}-${mode}`} className="duration-bar" style={{ width: `${100 * durationValue(row, mode) / axis.max}%`, backgroundColor: info.fill }} /></span>
            <span className={`duration-num${mode === 'time' ? ' active' : ''}`}><TimeText ms={row.milliseconds} labels={labels} /></span>
            <span className={`duration-num${mode === 'span' ? ' active' : ''}`}>{row.span}<small>{labels.day}</small></span>
          </button>
          {opened === row.id && <div className="duration-detail">
            {iso(row.first)} — {iso(row.last - 1)}{' · '}{labels.days} {row.days} {labels.day}{' · '}
            <TimeText ms={row.milliseconds} labels={labels} />
            <div className="duration-records">{row.entries.map(entry => (
              <span key={entry.id}>
                {iso(entry.start)}{iso(entry.start) !== iso(entry.end - 1) && ` — ${iso(entry.end - 1)}`}{' '}
                <TimeText ms={entry.end - entry.start} labels={labels} />
              </span>
            ))}</div>
          </div>}
        </Fragment>
      })}
      <footer>{mode === 'time' ? labels.noteTime : labels.noteSpan}</footer>
    </section>
  )
}
