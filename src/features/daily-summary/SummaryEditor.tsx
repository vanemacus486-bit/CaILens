import { useState } from 'react'
import { ArrowDown, ArrowUp, GripVertical, Plus, Trash2 } from 'lucide-react'
import { formatTime } from '@/domain/time'
import type { DailySummaryDraft, DailySummaryItem, DailySummarySection } from '@/domain/dailySummary'
import type { Translate } from './DailySummaryDialog'

const field = 'w-full rounded-sm border border-transparent bg-transparent px-2 py-1.5 text-text-primary placeholder:text-text-tertiary hover:border-border-subtle focus:border-border-subtle focus:bg-surface-base focus:outline-none disabled:opacity-70'
const icon = 'grid size-7 shrink-0 place-items-center rounded-sm text-text-secondary hover:bg-surface-hover focus-visible:outline disabled:opacity-25'
const textButton = 'inline-flex items-center gap-1 rounded-sm px-2 py-1 text-xs text-text-secondary hover:bg-surface-hover disabled:opacity-50'

function move<T>(values: readonly T[], from: number, to: number): T[] {
  const next = [...values]
  next.splice(to, 0, ...next.splice(from, 1))
  return next
}

function newItem(): DailySummaryItem {
  return { id: crypto.randomUUID(), text: '', sourceIds: [] }
}

export function SummaryEditor({ draft, disabled, onChange, tr }: {
  draft: DailySummaryDraft; disabled: boolean; onChange: (draft: DailySummaryDraft) => void; tr: Translate
}) {
  const [drag, setDrag] = useState<{ section: string; item: string } | null>(null)
  const { sections } = draft
  const sources = new Map(draft.sources.map(source => [source.id, source]))
  const setSections = (sections: DailySummarySection[]) => onChange({ ...draft, sections })
  const updateSection = (id: string, change: (section: DailySummarySection) => DailySummarySection) => {
    setSections(sections.map(section => section.id === id ? change(section) : section))
  }
  function dropItem(sectionId: string, targetId?: string) {
    const origin = sections.find(section => section.id === drag?.section)
    const item = origin?.items.find(item => item.id === drag?.item)
    setDrag(null)
    if (!origin || !item || item.id === targetId) return
    const target = sections.find(section => section.id === sectionId)
    if (!target) return
    if (origin.id === target.id) {
      const from = origin.items.indexOf(item)
      const to = targetId ? target.items.findIndex(item => item.id === targetId) : target.items.length - 1
      if (to >= 0 && to !== from) updateSection(sectionId, section => ({ ...section, items: move(section.items, from, to) }))
      return
    }
    const items = [...target.items]
    const index = targetId ? items.findIndex(item => item.id === targetId) : items.length
    if (index < 0) return
    items.splice(index, 0, item)
    setSections(sections.map(section => {
      if (section.id === origin.id) return { ...section, items: section.items.filter(candidate => candidate.id !== item.id) }
      if (section.id === target.id) return { ...section, items }
      return section
    }))
  }
  return (
    <div className="space-y-3 text-sm">
      <textarea rows={2} aria-label={tr('当日概览', 'Overview')} placeholder={tr('写一句当日概览', 'Write a short overview')}
        className={`${field} resize-y bg-surface-sunken`} disabled={disabled} value={draft.summary}
        onChange={event => onChange({ ...draft, summary: event.currentTarget.value })} />
      {sections.map((section, sectionIndex) => (
        <section key={section.id} className="border-b border-border-subtle pb-2">
          <div className="flex items-center gap-1">
            <input className={`${field} font-semibold`} aria-label={tr(`第 ${sectionIndex + 1} 组分类名称`, `Group ${sectionIndex + 1} name`)}
              value={section.title} disabled={disabled} placeholder={tr('分类名称', 'Group name')}
              onChange={event => { const title = event.currentTarget.value; updateSection(section.id, section => ({ ...section, title })) }} />
            <button className={icon} aria-label={tr('上移分类', 'Move group up')} disabled={disabled || sectionIndex === 0} onClick={() => setSections(move(sections, sectionIndex, sectionIndex - 1))}><ArrowUp size={13} /></button>
            <button className={icon} aria-label={tr('下移分类', 'Move group down')} disabled={disabled || sectionIndex === sections.length - 1} onClick={() => setSections(move(sections, sectionIndex, sectionIndex + 1))}><ArrowDown size={13} /></button>
            <button className={icon} aria-label={tr('删除分类', 'Delete group')} disabled={disabled} onClick={() => setSections(sections.filter(candidate => candidate.id !== section.id))}><Trash2 size={13} /></button>
          </div>
          {section.items.map((item, index) => (
            <div key={item.id} className="flex items-start gap-1 rounded-sm" onDragOver={event => { if (drag) event.preventDefault() }}
              onDrop={event => { if (drag) { event.preventDefault(); dropItem(section.id, item.id) } }}>
              <span draggable={!disabled} aria-hidden className="mt-1 grid size-6 shrink-0 cursor-grab place-items-center text-text-tertiary" onDragStart={event => {
                event.dataTransfer.effectAllowed = 'move'
                event.dataTransfer.setData('text/plain', item.id)
                setDrag({ section: section.id, item: item.id })
              }} onDragEnd={() => setDrag(null)}><GripVertical size={14} /></span>
              <div className="min-w-0 flex-1">
                <textarea rows={1} className={`${field} block min-h-8 resize-y`} value={item.text} disabled={disabled}
                  aria-label={tr(`第 ${sectionIndex + 1} 组第 ${index + 1} 条`, `Group ${sectionIndex + 1}, item ${index + 1}`)} placeholder={tr('添加一条记录', 'Write a summary item')}
                  onChange={event => { const text = event.currentTarget.value; updateSection(section.id, section => ({ ...section, items: section.items.map(candidate => candidate.id === item.id ? { ...candidate, text } : candidate) })) }} />
                {item.sourceIds.length > 0 && <details className="mb-1 px-2 text-xs text-text-secondary">
                  <summary className="cursor-pointer">{tr(`${item.sourceIds.length} 条原始记录`, `${item.sourceIds.length} source records`)}</summary>
                  <ul className="space-y-1 py-1">
                    {item.sourceIds.map(id => {
                      const source = sources.get(id)
                      if (!source) return null
                      if (source.kind === 'day') return <li key={id}>{source.title}</li>
                      const time = formatTime(source.startTime, '24h')
                      const end = new Date(source.endTime).getDate() !== new Date(source.startTime).getDate() ? '24:00' : formatTime(source.endTime, '24h')
                      return <li key={id}>{source.estimated && '≈ '}{time}{source.kind === 'span' && `–${end}`} · {source.title}</li>
                    })}
                  </ul>
                </details>}
              </div>
              <div className="flex pt-0.5">
                <button className={icon} aria-label={tr('上移条目', 'Move item up')} disabled={disabled || index === 0} onClick={() => updateSection(section.id, section => ({ ...section, items: move(section.items, index, index - 1) }))}><ArrowUp size={13} /></button>
                <button className={icon} aria-label={tr('下移条目', 'Move item down')} disabled={disabled || index === section.items.length - 1} onClick={() => updateSection(section.id, section => ({ ...section, items: move(section.items, index, index + 1) }))}><ArrowDown size={13} /></button>
                <button className={icon} aria-label={tr('删除条目', 'Delete item')} disabled={disabled} onClick={() => updateSection(section.id, section => ({ ...section, items: section.items.filter(candidate => candidate.id !== item.id) }))}><Trash2 size={13} /></button>
              </div>
            </div>
          ))}
          <div onDragOver={event => { if (drag) event.preventDefault() }} onDrop={event => { if (drag) { event.preventDefault(); dropItem(section.id) } }}>
            <button className={textButton} disabled={disabled} onClick={() => updateSection(section.id, section => ({ ...section, items: [...section.items, newItem()] }))}><Plus size={13} />{tr('添加条目', 'Add item')}</button>
          </div>
        </section>
      ))}
      <button className={textButton} disabled={disabled} onClick={() => setSections([...sections, { id: crypto.randomUUID(), title: '', items: [newItem()] }])}><Plus size={13} />{tr('添加分类', 'Add group')}</button>
    </div>
  )
}
