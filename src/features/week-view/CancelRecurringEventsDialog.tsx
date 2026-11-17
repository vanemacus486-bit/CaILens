import { useEffect, useRef, useState } from 'react'
import { createRoot } from 'react-dom/client'
import {
  AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent,
  AlertDialogDescription, AlertDialogFooter, AlertDialogHeader, AlertDialogTitle,
} from '@/components/ui/alert-dialog'
import type { CalendarEvent } from '@/domain/event'
import { getRecurrenceWeekStart } from '@/domain/eventRecurrence'
import { useEventStore } from '@/stores/eventStore'
import { useAppSettingsStore } from '@/stores/settingsStore'

interface CancelRecurringEventsDialogProps {
  event: CalendarEvent
  open: boolean
  onOpenChange: (open: boolean) => void
  onCancelled?: () => void
}

// The shared snackbar only restores one ID. Keep this batch callback alive
// independently of the detail card, which closes after cancellation.
function showSeriesUndo(ids: string[], en: boolean) {
  const container = document.createElement('div')
  document.body.appendChild(container)
  const root = createRoot(container)
  const dismiss = () => { root.unmount(); container.remove() }
  root.render(<SeriesUndoSnackbar ids={ids} en={en} onDismiss={dismiss} />)
}

function SeriesUndoSnackbar({ ids, en, onDismiss }: { ids: string[]; en: boolean; onDismiss: () => void }) {
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const busy = useRef(false)
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null)
  useEffect(() => {
    timer.current = setTimeout(onDismiss, 8000)
    return () => { if (timer.current) clearTimeout(timer.current) }
  }, [onDismiss])
  async function restore() {
    if (busy.current) return
    busy.current = true
    if (timer.current) clearTimeout(timer.current)
    setSaving(true)
    setError(null)
    try {
      await useEventStore.getState().restoreEvents(ids)
      onDismiss()
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err))
      busy.current = false
      setSaving(false)
    }
  }
  return <div role="status" className="fixed bottom-4 right-4 z-[200] max-w-sm rounded-sm border border-border-subtle bg-surface-raised px-4 py-2.5 text-sm text-text-primary shadow-lg">
    <div className="flex items-center gap-3">
      <span>{en ? `Cancelled ${ids.length} events` : `已取消 ${ids.length} 次重复事件`}</span>
      <button type="button" disabled={saving} onClick={() => { void restore() }} className="text-accent disabled:opacity-50">{en ? 'Restore all' : '恢复全部'}</button>
      <button type="button" disabled={saving} aria-label={en ? 'Dismiss' : '关闭提示'} onClick={onDismiss}>×</button>
    </div>
    {error && <p role="alert" className="mt-1 text-text-danger">{error}</p>}
  </div>
}

export function CancelRecurringEventsDialog(props: CancelRecurringEventsDialogProps) {
  if (!props.open) return null
  return <CancelRecurringEventsDialogBody key={props.event.id} {...props} />
}

function CancelRecurringEventsDialogBody({ event, open, onOpenChange, onCancelled }: CancelRecurringEventsDialogProps) {
  const en = useAppSettingsStore(s => s.settings.language) === 'en'
  const [count, setCount] = useState<number | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [saving, setSaving] = useState(false)
  const busy = useRef(false)
  const [attempt, setAttempt] = useState(0)
  const getSeriesFromWeek = useEventStore(s => s.getSeriesFromWeek)
  const cancelSeriesFromWeek = useEventStore(s => s.cancelSeriesFromWeek)
  useEffect(() => {
    if (!open) return
    let active = true
    setCount(null)
    setError(null)
    Promise.resolve().then(() => getSeriesFromWeek(event.id)).then(events => {
      if (active) setCount(events.length)
    }).catch((err: unknown) => {
      if (active) setError(err instanceof Error ? err.message : String(err))
    })
    return () => { active = false }
  }, [open, event.id, getSeriesFromWeek, attempt])

  const weekStart = getRecurrenceWeekStart(event.recurrence?.occurrenceStartTime ?? event.startTime)
  const weekDate = new Date(weekStart).toLocaleDateString(en ? 'en-US' : 'zh-CN')
  async function cancel() {
    if (busy.current || count === null || count === 0) return
    busy.current = true
    setSaving(true)
    setError(null)
    try {
      const ids = await cancelSeriesFromWeek(event.id)
      if (ids.length) showSeriesUndo(ids, en)
      onOpenChange(false)
      onCancelled?.()
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err))
    } finally {
      busy.current = false
      setSaving(false)
    }
  }
  return <AlertDialog open={open} onOpenChange={next => { if (!busy.current) onOpenChange(next) }}>
    <AlertDialogContent onEscapeKeyDown={e => { if (busy.current) e.preventDefault() }}>
      <AlertDialogHeader>
        <AlertDialogTitle>{en ? 'Cancel repeats from this week?' : '从本周起取消重复？'}</AlertDialogTitle>
        <AlertDialogDescription>
          {count === null
            ? (en ? `Week beginning Monday ${weekDate}. Loading affected events…` : `本周周一起始日期：${weekDate}，正在读取影响范围…`)
            : (en ? `Includes ${count} events in this series from Monday ${weekDate} and all later weeks. Earlier weeks stay unchanged.` : `包含该周周一（${weekDate}）开始及以后本系列的 ${count} 次事件，之前周不变。`)}
          {' '}{en ? 'You can restore the entire batch after confirming.' : '确认后可通过提示恢复整批事件。'}
        </AlertDialogDescription>
      </AlertDialogHeader>
      {error && <p role="alert" className="mt-2 text-sm text-text-danger">{error}</p>}
      {error && count === null && <button type="button" className="mt-2 text-sm text-accent" onClick={() => setAttempt(n => n + 1)}>{en ? 'Retry' : '重试'}</button>}
      <AlertDialogFooter className="mt-4">
        <AlertDialogCancel disabled={saving}>{en ? 'Keep events' : '保留事件'}</AlertDialogCancel>
        <AlertDialogAction disabled={saving || count === null || count === 0} className="bg-color-text-danger text-white disabled:opacity-50" onClick={e => { e.preventDefault(); void cancel() }}>
          {saving ? (en ? 'Cancelling…' : '正在取消…') : (en ? 'Confirm cancellation' : '确认取消重复')}
        </AlertDialogAction>
      </AlertDialogFooter>
    </AlertDialogContent>
  </AlertDialog>
}
