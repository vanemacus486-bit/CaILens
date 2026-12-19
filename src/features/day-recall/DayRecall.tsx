import { useRef, useState } from 'react'
import { addDays, isSameMonth } from 'date-fns'
import { ArrowLeft, Check, Mic, NotebookPen, Trash2, Undo2 } from 'lucide-react'
import { Dialog, DialogContent, DialogDescription, DialogTitle } from '@/components/ui/dialog'
import { showBatchUndo } from '@/components/ui/snackbar'
import { parseDayRecall, recallDate, type RecallItem } from '@/domain/dayRecall'
import type { CalendarEvent } from '@/domain/event'
import { formatISODate, getMinutesFromDayStart, getWeekStart, isEventOnDay, parseISODate } from '@/domain/time'
import { useEventStore } from '@/stores/eventStore'
import { useCategoryStore } from '@/stores/categoryStore'
import { loadRecallEvents, saveDayRecall } from '@/stores/dayRecallStore'
import { RecallTimeline } from './RecallTimeline'
import './DayRecall.css'

type Props = { selectedDay?: string | null; anchor: string | null; month: boolean; en: boolean; onClose: (savedDay?: string) => void }
type Draft = { day: string; text: string; items: RecallItem[]; existing: CalendarEvent[]; warnings: string[]; checking?: Promise<CalendarEvent[]>; refreshable?: boolean }
const clock = (minute: number) => `${String(Math.floor(minute / 60)).padStart(2, '0')}:${String(minute % 60).padStart(2, '0')}`
function minutes(time: string) {
  if (!time) return NaN
  const [hours, mins] = time.split(':').map(Number)
  return hours * 60 + mins
}
function defaultDate(anchor: string | null, month: boolean) {
  const now = new Date()
  const date = anchor && parseISODate(anchor)
  if (!date || !Number.isFinite(date.getTime()) || date > now) return formatISODate(now)
  const current = month ? isSameMonth(date, now) : getWeekStart(date, 1).getTime() === getWeekStart(now, 1).getTime()
  return formatISODate(current ? now : date)
}

export default function DayRecall({ selectedDay, anchor, month, en, onClose }: Props) {
  const tr = (zh: string, english: string) => en ? english : zh
  const [day, setDay] = useState(() => selectedDay && selectedDay <= formatISODate(new Date()) && Number.isFinite(parseISODate(selectedDay).getTime())
    ? selectedDay : defaultDate(anchor, month))
  const [text, setText] = useState('')
  const [draft, setDraft] = useState<Draft | null>(null)
  const [writing, setWriting] = useState(true)
  const [past, setPast] = useState<RecallItem[][]>([])
  const [selected, setSelected] = useState<number | null>(null)
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const [discard, setDiscard] = useState(false)
  const [voiceHint, setVoiceHint] = useState(false)
  const input = useRef<HTMLTextAreaElement>(null)
  const composing = useRef(false)
  const pending = useRef(false)
  const categories = useCategoryStore(s => s.categories).filter(c => !c.deletedAt)
  const today = formatISODate(new Date())
  const yesterday = formatISODate(addDays(new Date(), -1))
  const maxMinute = day === today ? getMinutesFromDayStart(Date.now()) : 1440
  const items = draft?.items ?? []
  const chosen = selected === null ? null : items[selected]
  const preview = !writing && draft !== null
  const close = () => {
    if (pending.current) return
    if (selected !== null) { setSelected(null); setError(''); return }
    if (text.trim() || draft) setDiscard(true)
    else onClose()
  }
  function revise(next: RecallItem[]) {
    if (!draft || pending.current) return
    setPast(p => [...p.slice(-49), draft.items])
    setDraft({ ...draft, items: next })
    setSelected(null)
    setError('')
  }
  function undo() {
    const last = past.at(-1)
    if (!draft || !last || pending.current) return
    setDraft({ ...draft, items: last })
    setPast(p => p.slice(0, -1))
    setSelected(null)
    setError('')
  }
  async function perform(work: () => Promise<void>) {
    if (pending.current) return
    pending.current = true
    setBusy(true)
    setError('')
    try { await work() }
    catch (cause) { setError(cause instanceof Error ? cause.message : tr('操作失败，请重试', 'Unable to complete. Try again.')) }
    finally { pending.current = false; setBusy(false) }
  }
  function generate(refresh = false) {
    if (!text.trim() || !day || day > today || composing.current) return
    if (!refresh && draft && draft.day === day && draft.text === text) { setWriting(false); setError(''); return }
    void perform(async () => {
      const date = parseISODate(day)
      const sameDay = (event: CalendarEvent) => isEventOnDay(event, date)
      const complete = loadRecallEvents(day)
      // Native startup populates the recent index first. Don't block editing on a full scan.
      let timer: ReturnType<typeof setTimeout> | undefined
      const delay = new Promise<null>(resolve => { timer = setTimeout(() => resolve(null), 200) })
      const loaded = await Promise.race([complete, delay]).finally(() => clearTimeout(timer))
      const now = new Date()
      const recent = () => {
        const state = useEventStore.getState()
        const start = addDays(date, -30).getTime()
        const end = addDays(date, 1).getTime()
        const byId = new Map<string, CalendarEvent>()
        for (const ev of [...state.allEvents, ...state.rangeEvents, ...state.events]) {
          if (ev.endTime >= start && ev.startTime < end && !ev.deletedAt) byId.set(ev.id, ev)
        }
        return [...byId.values()]
      }
      const events = loaded ?? recent()
      const parsed = parseDayRecall(text, day, now, events)
      if (!parsed.items.length) { setError(parsed.warnings.join(' ') || tr('请描述一件做过的事', 'Describe an activity first')); return }
      const fallback = categories.find(c => c.id === 'sand')?.id ?? categories[0]?.id ?? 'sand'
      const normalized = parsed.items.map(item => item.kind === 'activity' && !categories.some(c => c.id === item.color)
        ? { ...item, color: fallback } : item)
      setDraft({ ...parsed, items: normalized, day, text, existing: events.filter(sameDay), checking: loaded ? undefined : complete })
      setWriting(false)
      setPast([])
      setSelected(null)
      if (loaded) return
      // Only update the read-only layer. A late result must never move the user's blocks.
      void complete.then(full => {
        const revised = parseDayRecall(text, day, now, full)
        const refreshable = JSON.stringify(revised) !== JSON.stringify(parsed)
        setDraft(current => current?.checking === complete
          ? { ...current, checking: undefined, refreshable, existing: full.filter(sameDay) } : current)
      }).catch((cause: unknown) => {
        const message = cause instanceof Error ? cause.message : tr('历史读取失败，请重试', 'History unavailable. Retry.')
        setDraft(current => current?.checking === complete
          ? { ...current, checking: undefined, refreshable: true, warnings: [...current.warnings, message] } : current)
      })
    })
  }
  function save() {
    if (!draft || !preview || !items.length || selected !== null || discard) return
    void perform(async () => {
      const reverse = await saveDayRecall(draft.day, items)
      showBatchUndo(tr(`${draft.day} 已补记 ${items.length} 条`, `${items.length} saved for ${draft.day}`), tr('整批撤销', 'Undo batch'), reverse)
      onClose(draft.day)
    })
  }
  const updateText = (value: string) => {
    const explicit = recallDate(value, new Date())
    if (explicit && explicit !== recallDate(text, new Date())) setDay(explicit)
    setText(value)
    setError('')
  }
  const back = () => {
    if (!draft) return
    setDay(draft.day); setText(draft.text); setWriting(false); setError('')
  }
  const valid = day && day <= today && Number.isFinite(parseISODate(day).getTime())
  return <Dialog open onOpenChange={open => { if (!open) close() }}>
    <DialogContent className={`day-recall ${preview ? 'max-w-2xl' : 'max-w-lg'}`}
      onOpenAutoFocus={e => { e.preventDefault(); input.current?.focus() }}
      onEscapeKeyDown={e => {
        e.preventDefault()
        if (composing.current || e.isComposing || e.keyCode === 229) return
        if (discard) setDiscard(false)
        else close()
      }}
      onKeyDown={e => {
        e.stopPropagation()
        if (discard || composing.current || e.nativeEvent.isComposing || e.keyCode === 229) return
        if (preview && (e.ctrlKey || e.metaKey) && e.key === 'Enter') { e.preventDefault(); save() }
        if (preview && selected === null && (e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'z') { e.preventDefault(); undo() }
      }}>
      <DialogTitle className="dr-row pr-6"><NotebookPen size={18} />{tr('一句话补记', 'Recall a day')}</DialogTitle>
      <DialogDescription className="sr-only">{tr('描述一天，调整时间块，确认后写入日历。', 'Describe a day and adjust times before saving.')}</DialogDescription>
      <fieldset disabled={busy || discard} className="dr-panel">
        {writing && <>
          <div className="dr-row">
            <input aria-label={tr('补记日期', 'Date')} type="date" value={day} max={today} onChange={e => { setDay(e.target.value); setError('') }} />
            <button aria-pressed={day === yesterday} onClick={() => setDay(yesterday)}>{tr('昨天','Yesterday')}</button>
            <button aria-pressed={day === today} onClick={() => setDay(today)}>{tr('今天','Today')}</button>
          </div>
          <textarea ref={input} rows={4} value={text} maxLength={4000} aria-label={tr('当天经历','Describe your day')}
            placeholder="早上七点起床，跑了半小时步，上午写代码，中午吃了碗面，下午两点开会……"
            onCompositionStart={() => { composing.current = true }}
            onCompositionEnd={e => { composing.current = false; updateText(e.currentTarget.value) }}
            onChange={e => updateText(e.target.value)}
            onKeyDown={e => {
              if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing && e.keyCode !== 229 && !composing.current) {
                e.preventDefault(); generate()
              }
            }} />
          <div className="dr-row dr-sub">
            <button onClick={() => { input.current?.focus(); setVoiceHint(true) }}><Mic size={14}/>{tr('听写 · Win + H','Dictation · Win + H')}</button>
            <span>{voiceHint ? tr('Windows 按 Win + H，手机点键盘麦克风。', 'Use Win + H or your keyboard mic.') : tr('Enter 生成 · Shift + Enter 换行', 'Chinese input · Enter to preview')}</span>
          </div>
          {!valid && <span role="alert">{tr('请选择今天或历史日期。','Choose today or an earlier day.')}</span>}
          {draft && (draft.text !== text || draft.day !== day) && <span className="dr-sub">{tr('重新生成会替换原草稿，返回可保留调整。','Regenerating replaces edits. Go back to keep them.')}</span>}
        </>}
        {preview && <>
          <div className="dr-row dr-sub">
            <button disabled={selected !== null} onClick={() => { setWriting(true); setError('') }}><ArrowLeft size={14}/>{tr('改描述或日期','Edit input')}</button>
            <strong>{day} · {parseISODate(day).toLocaleDateString(en ? 'en' : 'zh-CN', { weekday:'short' })}</strong>
            <span className="dr-push">{tr('≈ 估算时间','≈ Estimated')}</span>
          </div>
          <div className="dr-scroll">
            {draft.checking && <div className="dr-sub" role="status">{tr('正在核对历史记录，可先调整时间。','Checking history. You can already edit.')}</div>}
            {draft.refreshable && <div className="dr-row dr-note">
              {tr('当前调整已保留。重排会替换草稿。','Edits kept. Rebuilding replaces the draft.')}
              <button disabled={selected !== null} onClick={() => generate(true)}>{tr('重新核对并生成','Recheck and rebuild')}</button>
            </div>}
            {draft.warnings.length > 0 && <div className="dr-note" role="status">{draft.warnings.join(' ')}</div>}
            {items.map((item, index) => item.kind === 'wake' && <div key={index} className="dr-row dr-wake">
              <button onClick={() => setSelected(index)}>{item.estimated ? '≈ ' : ''}{clock(item.start)} · {item.title}</button>
              <span className="dr-sub">{tr('只记时间点','Point in time')}</span>
              <button className="dr-push" aria-label={tr('移除起床','Remove wake time')} onClick={() => revise(items.filter((_,i) => i !== index))}><Trash2 size={14}/></button>
            </div>)}
            {items.some(i => i.kind !== 'wake') && <RecallTimeline day={draft.day} items={items} existing={draft.existing} en={en}
              maxMinute={maxMinute} onChange={revise} disabled={busy || discard || selected !== null} onSelect={i => { setSelected(i); setError('') }} />}
          </div>
          {chosen && selected !== null ? <form className="dr-row dr-edit" key={selected} onSubmit={e => {
            e.preventDefault()
            const data = new FormData(e.currentTarget)
            const title = String(data.get('title') ?? chosen.title).trim()
            const start = minutes(String(data.get('start') ?? ''))
            const rawEnd = minutes(String(data.get('end') ?? ''))
            const end = chosen.kind === 'wake' ? start : rawEnd === 0 && start > 0 ? 1440 : rawEnd
            if (!title || !Number.isFinite(start + end) || end > maxMinute || (chosen.kind !== 'wake' && start >= end)) {
              setError(tr('检查标题和时间，结束不能晚于当前时刻。','Check title and time range.')); return
            }
            const color = String(data.get('color') ?? chosen.color)
            revise(items.map((item,i) => i === selected ? { ...chosen, title, start, end, color, estimated: false } : item))
          }}>
            {chosen.kind !== 'wake' && <input name="title" aria-label={tr('名称','Name')} defaultValue={chosen.title} required />}
            {chosen.kind === 'activity' && <select name="color" aria-label={tr('分类','Category')} defaultValue={chosen.color}>
              {categories.map(c => <option key={c.id} value={c.id}>{c.name}</option>)}
            </select>}
            <input type="time" name="start" aria-label={tr('开始时间','Start')} required defaultValue={clock(chosen.start)} />
            {chosen.kind !== 'wake' && <input type="time" name="end" aria-label={tr('结束时间','End')} required defaultValue={clock(chosen.end % 1440)} />}
            <button type="button" onClick={() => revise(items.filter((_,i) => i !== selected))}>{tr('删除','Delete')}</button>
            <button type="button" className="dr-push" onClick={() => { setSelected(null); setError('') }}>{tr('取消','Cancel')}</button>
            <button type="submit" className="dr-primary">{tr('应用','Apply')}</button>
          </form> : <span className="dr-sub">{tr('拖动移位，拉上下边缘改时长，点击精调。','Drag to move or resize. Click for details.')}</span>}
        </>}
      </fieldset>
      {error && <div role="alert" className="dr-note">{error}</div>}
      {discard ? <div className="dr-row dr-footer"><span>{tr('放弃这次补记？','Discard this draft?')}</span>
        <button className="dr-push" onClick={() => setDiscard(false)}>{tr('继续编辑','Keep editing')}</button>
        <button onClick={() => onClose()}>{tr('放弃','Discard')}</button></div> : selected === null && <div className="dr-row dr-footer">
        {preview ? <><span className="dr-sub">{tr(`${items.length} 条草稿`,`${items.length} drafts`)}</span>
          <button disabled={!past.length || busy} onClick={undo}><Undo2 size={14}/>{tr('撤回调整','Undo')}</button></>
          : draft && <button disabled={busy} onClick={back}>{tr('返回草稿','Back')}</button>}
        <button className="dr-push" disabled={busy} onClick={close}>{tr('取消','Cancel')}</button>
        <button className="dr-primary" disabled={busy || (writing ? !text.trim() || !valid : !items.length)} onClick={writing ? () => generate() : save}>
          {preview && <Check size={15}/>}{busy ? tr('处理中…','Working…') : writing ? tr('生成草稿','Preview') : tr('确认补记','Save all')}
        </button>
      </div>}
    </DialogContent>
  </Dialog>
}
