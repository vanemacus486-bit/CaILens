import { useEffect, useRef, useState } from 'react'
import { addDays } from 'date-fns'
import { ChevronLeft, ChevronRight, Loader2, Sparkles } from 'lucide-react'
import { Dialog, DialogContent, DialogDescription, DialogTitle } from '@/components/ui/dialog'
import { formatISODate, parseISODate } from '@/domain/time'
import { useUIStore } from '@/stores/uiStore'
import {
  discardDailySummaryEdits, generateDailySummary, getDailySummaryChanges, loadDailySummary,
  loadDailySummaryEdits, previewDailySummaryInput, regenerateDailySummary, saveDailySummary, saveDailySummaryEdits,
  type DailySummaryDraft,
} from '@/services/ai/dailySummary'
import { SummaryEditor } from './SummaryEditor'

export type Translate = (zh: string, en: string) => string

const button = 'inline-flex items-center justify-center gap-1 rounded-sm px-2.5 py-1.5 text-sm text-text-secondary hover:bg-surface-hover hover:text-text-primary disabled:opacity-50 disabled:pointer-events-none'
const primary = `${button} bg-text-primary !text-surface-raised hover:bg-text-secondary`
const configErrors = ['AI_NOT_CONFIGURED', 'required_key', 'unauthenticated', 'model', 'invalid_url']

function errorMessage(code: string, tr: Translate) {
  switch (code) {
    case 'AI_NO_RECORDS': return tr('这一天还没有可整理的记录。', 'There are no records for this day.')
    case 'AI_NOT_CONFIGURED':
    case 'required_key': return tr('请先在 AI 功能设置中配置模型和 API Key。', 'Set up a model and API key in AI settings.')
    case 'unauthenticated': return tr('服务商拒绝了当前 API Key，请检查设置。', 'The provider rejected this API key. Check your settings.')
    case 'model': return tr('当前模型不可用，请检查模型名称或权限。', 'Check the model name and your access to it.')
    case 'invalid_url': return tr('接口地址无效，请检查 AI 功能设置。', 'The API address is invalid. Check AI settings.')
    case 'rate_limited': return tr('已达到服务商的额度或频率限制，请稍后重试。', 'The provider limit was reached. Try again later.')
    case 'AI_INVALID_SUMMARY':
    case 'AI_INVALID_COVERAGE':
    case 'invalid_response': return tr('模型返回的内容有缺失或格式有误，可以重试。', 'The model returned incomplete or invalid content. You can retry.')
    case 'AI_SOURCES_CHANGED': return tr('整理期间有记录变动，请重新生成。', 'Records changed during generation. Try again.')
    case 'AI_DRAFT_CONFLICT': return tr('整理稿已变动，请关闭后重新打开。', 'This draft has changed. Close and reopen it.')
    default: return tr('暂时无法完成操作，请重试。', 'Could not complete the action. Try again.')
  }
}

export default function DailySummaryDialog({ selectedDay, en, onClose, onRecall }: {
  selectedDay: string | null; en: boolean; onClose: () => void; onRecall: (date: string) => void
}) {
  const today = formatISODate(new Date())
  const [day, setDay] = useState(() => selectedDay && selectedDay <= today && /^\d{4}-\d\d-\d\d$/.test(selectedDay) && Number.isFinite(parseISODate(selectedDay).getTime()) ? selectedDay : today)
  const tr: Translate = (zh, english) => en ? english : zh
  return <DayPanel key={day} {...{ day, today, setDay, tr, onClose, onRecall }} />
}

function DayPanel({ day, today, setDay, tr, onClose, onRecall }: {
  day: string; today: string; setDay: (date: string) => void; tr: Translate; onClose: () => void; onRecall: (date: string) => void
}) {
  const [draft, setDraft] = useState<DailySummaryDraft | null>(null)
  const [base, setBase] = useState<DailySummaryDraft | null>(null)
  const [busy, setBusy] = useState<'loading' | 'generating' | 'saving' | null>('loading')
  const [error, setError] = useState('')
  const [saveError, setSaveError] = useState(false)
  const [changed, setChanged] = useState(false)
  const [saved, setSaved] = useState(false)
  const [dirty, setDirty] = useState(false)
  const [preview, setPreview] = useState(false)
  const [readAttempt, setReadAttempt] = useState(0)
  const [inputPreview, setInputPreview] = useState<Awaited<ReturnType<typeof previewDailySummaryInput>> | 'loading' | 'failed' | null>(null)
  const retry = useRef<() => void>(() => undefined)
  const mounted = useRef(false)

  useEffect(() => {
    mounted.current = true
    let live = true
    void Promise.all([loadDailySummary(day), loadDailySummaryEdits(day)]).then(async ([active, edits]) => {
      if (!live) return
      setBase(active)
      setDraft(edits ?? active)
      setDirty(Boolean(edits))
      setPreview(Boolean(edits && edits.revision !== active?.revision))
      setBusy(null)
      if (active) {
        try {
          const changes = await getDailySummaryChanges(active)
          if (live) setChanged(Boolean(changes.added.length || changes.modified.length || changes.removed.length))
        } catch { /* The saved draft can still be read and edited. */ }
      }
    }, () => { if (live) { setError('read'); setBusy(null) } })
    return () => { live = false; mounted.current = false }
  }, [day, readAttempt])

  useEffect(() => {
    if (!dirty || !draft || busy) return
    const timer = window.setTimeout(() => {
      void saveDailySummaryEdits(draft).then(() => { if (mounted.current) setSaveError(false) }, () => {
        if (mounted.current) setSaveError(true)
      })
    }, 450)
    return () => window.clearTimeout(timer)
  }, [dirty, draft, busy])

  async function inspectInput() {
    if (inputPreview && inputPreview !== 'failed') { setInputPreview(null); return }
    setInputPreview('loading')
    try { setInputPreview(await previewDailySummaryInput(day)) } catch { setInputPreview('failed') }
  }

  async function leave(action: () => void) {
    if (busy === 'saving') return
    if (dirty && draft) {
      try { await saveDailySummaryEdits(draft) } catch { setSaveError(true); return }
    }
    action()
  }

  function revise(content: DailySummaryDraft) {
    setDraft(content)
    setDirty(true)
    setSaved(false)
  }

  async function generate(update = false) {
    retry.current = () => { void generate(update) }
    setError('')
    setBusy('generating')
    try {
      const result = await (update ? regenerateDailySummary(day) : generateDailySummary(day))
      if (!mounted.current) return
      if (!update) setBase(result)
      setPreview(update)
      setDraft(result)
      setDirty(false)
      setSaved(false)
    } catch (reason) {
      if (mounted.current) setError(reason instanceof Error ? reason.message : '')
    } finally {
      if (mounted.current) setBusy(null)
    }
  }

  async function save() {
    if (!draft || busy) return
    retry.current = () => { void save() }
    setBusy('saving')
    setError('')
    try {
      const final = await saveDailySummary(draft)
      setBase(final)
      setDraft(final)
      if (preview) setChanged(false)
      setPreview(false)
      setDirty(false)
      setSaveError(false)
      setSaved(true)
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : 'save')
    } finally {
      setBusy(null)
    }
  }

  async function returnToPrevious() {
    if (!draft || busy) return
    setBusy('saving')
    try {
      await discardDailySummaryEdits(day, draft.revision)
      setDraft(base)
      setDirty(false)
      setPreview(false)
      setError('')
      setSaveError(false)
    } catch { setSaveError(true) }
    finally { setBusy(null) }
  }

  const canSave = Boolean(draft?.sections.every(section => section.title.trim() && section.items.every(item => item.text.trim())))
  return (
    <Dialog open onOpenChange={open => { if (!open) void leave(onClose) }}>
      <DialogContent className="flex max-h-[min(82vh,46rem)] w-[calc(100vw-24px)] max-w-[580px] flex-col gap-0 overflow-hidden p-0" onKeyDown={event => {
        if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 's') {
          event.preventDefault()
          if (canSave) void save()
        }
      }}>
        <header className="shrink-0 px-5 pb-2 pt-4">
          <DialogTitle className="flex items-center gap-2"><Sparkles size={17} />{tr('今日整理', 'Daily summary')}</DialogTitle>
          <DialogDescription className="sr-only">{tr('整理和编辑日历中已经记录的活动。', 'Organize and edit a summary of your existing calendar records.')}</DialogDescription>
          <div className="mt-2 flex flex-wrap items-center gap-1 text-sm">
            <button className={button} aria-label={tr('前一天', 'Previous day')} onClick={() => void leave(() => setDay(formatISODate(addDays(parseISODate(day), -1))))}><ChevronLeft size={15} /></button>
            <input type="date" value={day} max={today} aria-label={tr('整理日期', 'Summary date')} className="rounded-sm bg-transparent px-1 py-1 text-text-primary" onChange={event => {
              const date = event.currentTarget.value
              if (date && date <= today) void leave(() => setDay(date))
            }} />
            <button className={button} disabled={day >= today} aria-label={tr('后一天', 'Next day')} onClick={() => void leave(() => setDay(formatISODate(addDays(parseISODate(day), 1))))}><ChevronRight size={15} /></button>
            {draft && !preview && <button className={`${button} ml-auto`} disabled={Boolean(busy) || dirty} onClick={() => void generate(true)}>{changed ? tr('更新整理', 'Update summary') : tr('重新整理', 'Regenerate')}</button>}
          </div>
        </header>
        <div className="min-h-24 overflow-y-auto border-y border-border-subtle px-5 py-4" aria-busy={Boolean(busy)}>
          {busy && busy !== 'saving' && <p role="status" className="flex items-center gap-2 py-4 text-sm text-text-secondary"><Loader2 size={15} className="animate-spin" />{busy === 'loading'
            ? tr('正在读取整理…', 'Loading summary…')
            : inputPreview && typeof inputPreview === 'object'
              ? tr(`正在整理 ${inputPreview.count} 条记录…`, `Organizing ${inputPreview.count} records…`)
              : tr('正在整理当天记录…', 'Organizing the day’s records…')}</p>}
          {error && <div role="alert" className="mb-3 rounded-md bg-surface-sunken p-3 text-sm text-text-primary">
            <p>{errorMessage(error, tr)}</p>
            {configErrors.includes(error) && <button className={button} onClick={() => void useUIStore.getState().openSettings('ai')}>{tr('检查设置', 'Check settings')}</button>}
            {error === 'AI_NO_RECORDS' && !draft && <button className={button} onClick={() => onRecall(day)}>{tr('一句话补记', 'Recall a day')}</button>}
            {error === 'read' && <button className={button} onClick={() => { setError(''); setBusy('loading'); setReadAttempt(value => value + 1) }}>{tr('重试', 'Retry')}</button>}
            {error !== 'read' && error !== 'AI_DRAFT_CONFLICT' && <button className={button} onClick={() => retry.current()}>{tr('重试', 'Retry')}</button>}
          </div>}
          {!busy && !error && !draft && <p className="py-2 text-sm text-text-secondary">{tr('使用当天已保存的记录。生成时会把这些记录发送给所选模型服务。', 'Generating sends the records already saved for this day to your selected provider.')}</p>}
          {!busy && !preview && <div className="mb-2 text-xs text-text-secondary">
            <button className={button} disabled={inputPreview === 'loading'} onClick={() => void inspectInput()}>
              {inputPreview === 'loading' ? tr('正在读取…', 'Loading…') : inputPreview && inputPreview !== 'failed' ? tr('收起发送预览', 'Hide request preview') : tr('查看将发送的数据', 'Preview data to send')}
            </button>
            {inputPreview === 'failed' && <p role="alert">{tr('暂时读不到发送预览。', 'The request preview could not be loaded.')}</p>}
            {inputPreview && typeof inputPreview === 'object' && <div className="rounded-md bg-surface-sunken p-3">
              {inputPreview.endpoint && <p className="break-all">{inputPreview.endpoint}</p>}
              <pre className="mt-1 max-h-40 overflow-auto whitespace-pre-wrap break-all">{inputPreview.payload}</pre>
            </div>}
          </div>}
          {draft && <>
            {preview && <p className="mb-3 rounded-md bg-surface-sunken px-3 py-2 text-sm text-text-secondary">{tr('这是新版本预览。保存后才会替换当前整理。', 'This is a preview. Save it to replace your current summary.')}</p>}
            {changed && !preview && <p className="mb-3 text-sm text-text-secondary">{tr('这一天的记录有变化，可以更新整理。', 'Records for this day have changed. You can update the summary.')}</p>}
            <SummaryEditor draft={draft} onChange={revise} disabled={Boolean(busy)} tr={tr} />
          </>}
        </div>
        <footer className="flex shrink-0 flex-wrap items-center justify-end gap-1 px-5 py-3">
          <span role={saveError ? 'alert' : 'status'} className="mr-auto text-xs text-text-secondary">
            {saveError ? tr('暂存失败，请重试保存。', 'Could not keep these edits. Try saving again.') : dirty ? tr('编辑中', 'Editing') : saved ? tr('已保存', 'Saved') : draft ? tr(`基于 ${draft.sources.length} 条记录`, `Based on ${draft.sources.length} records`) : ''}
          </span>
          {preview && <button className={button} disabled={Boolean(busy)} onClick={() => void returnToPrevious()}>{tr('保留当前整理', 'Keep current summary')}</button>}
          <button className={button} onClick={() => void leave(onClose)}>{tr('关闭', 'Close')}</button>
          {draft ? <button className={primary} disabled={Boolean(busy) || !canSave} onClick={() => void save()}>{busy === 'saving' ? tr('保存中…', 'Saving…') : tr('保存', 'Save')}</button> : !error && <button className={primary} disabled={Boolean(busy)} onClick={() => void generate()}>{tr('生成整理', 'Generate')}</button>}
        </footer>
      </DialogContent>
    </Dialog>
  )
}
