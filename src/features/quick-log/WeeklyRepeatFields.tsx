import type { WeeklyRepeatRule } from '@/domain/event'
import { getWeeklyRepeatPreview } from './weeklyRepeatPreview'
import { useAppSettingsStore } from '@/stores/settingsStore'

interface WeeklyRepeatFieldsProps {
  value: WeeklyRepeatRule | undefined
  onChange: (value: WeeklyRepeatRule | undefined) => void
  startTime: number
  disabled?: boolean
}

const WEEKDAYS = [1, 2, 3, 4, 5, 6, 0]
const ZH_DAYS = ['日', '一', '二', '三', '四', '五', '六']
const EN_DAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat']

export function WeeklyRepeatFields({ value, onChange, startTime, disabled }: WeeklyRepeatFieldsProps) {
  const en = useAppSettingsStore(s => s.settings.language) === 'en'
  const preview = value ? getWeeklyRepeatPreview(value, startTime, en) : null
  const date = (ts: number) => new Date(ts).toLocaleDateString(en ? 'en-US' : 'zh-CN')
  const inputClass = 'w-14 rounded-sm border border-border-subtle bg-transparent px-1 py-0.5 font-mono text-xs'
  return (
    <fieldset disabled={disabled} className="mx-[15px] mt-2 space-y-2 border-t border-border-subtle pt-2 text-xs text-text-secondary">
      <label className="flex items-center justify-between gap-2">
        {en ? 'Repeat' : '重复'}
        <select aria-label={en ? 'Repeat' : '重复'} value={value ? 'weekly' : 'none'} className="bg-surface-raised text-text-primary" onChange={e => onChange(e.target.value === 'weekly' ? { frequency: 'weekly', intervalWeeks: 1, weekdays: [new Date(startTime).getDay()], weekCount: 16 } : undefined)}>
          <option value="none">{en ? 'Does not repeat' : '不重复'}</option>
          <option value="weekly">{en ? 'Weekly' : '每周'}</option>
        </select>
      </label>
      {value && <>
        <label className="flex items-center justify-between gap-2">{en ? 'Every (weeks)' : '每隔几周'}
          <input aria-label={en ? 'Every (weeks)' : '每隔几周'} type="number" min={1} max={12} step={1} value={Number.isNaN(value.intervalWeeks) ? '' : value.intervalWeeks} className={inputClass} onChange={e => onChange({ ...value, intervalWeeks: e.target.valueAsNumber })} />
        </label>
        <div role="group" aria-label={en ? 'Weekdays' : '星期几'} className="flex justify-between gap-1">
          {WEEKDAYS.map(day => <button key={day} type="button" aria-label={en ? EN_DAYS[day] : `星期${ZH_DAYS[day]}`} aria-pressed={value.weekdays.includes(day)} className="h-7 flex-1 rounded-sm border border-border-subtle aria-pressed:bg-accent-solid aria-pressed:text-accent-contrast" onClick={() => onChange({ ...value, weekdays: value.weekdays.includes(day) ? value.weekdays.filter(d => d !== day) : [...value.weekdays, day] })}>{en ? EN_DAYS[day] : ZH_DAYS[day]}</button>)}
        </div>
        <label className="flex items-center justify-between gap-2">{en ? 'Total calendar weeks' : '重复范围（自然周）'}
          <input aria-label={en ? 'Total calendar weeks' : '重复范围（自然周）'} type="number" min={1} max={52} step={1} value={Number.isNaN(value.weekCount) ? '' : value.weekCount} className={inputClass} onChange={e => onChange({ ...value, weekCount: e.target.valueAsNumber })} />
        </label>
        {preview?.error ? <p role="alert" className="text-text-danger">{preview.error}</p> : preview?.first !== undefined && <p className="leading-relaxed">{en ? `Range: ${date(preview.weekStart!)} – ${date(preview.end!)} (${value.weekCount} calendar weeks); ${preview.count} events. First: ${date(preview.first)}.` : `总期范围：${date(preview.weekStart!)}—${date(preview.end!)}（${value.weekCount} 个自然周），预计 ${preview.count} 次；首次 ${date(preview.first)}。`}</p>}
        <p className="text-text-tertiary">{en ? 'Starts on the first selected day on or after the start date; earlier days are skipped.' : '从起始日期当日或之后首个匹配日开始，不补建之前的日期。'}</p>
      </>}
    </fieldset>
  )
}
