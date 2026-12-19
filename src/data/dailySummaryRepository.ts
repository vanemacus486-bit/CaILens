import {
  buildDailySummarySources, getDailySummaryRange, validateDailySummarySections,
  type DailySummaryDraft, type DailySummarySource, type DailySummaryStyle,
} from '@/domain/dailySummary'
import { getAdapterSync } from './adapterFactory'
import { readAiRecord, withAiRecordLock, writeAiRecord } from './aiStorage'
import { getCategoryRepo, getDailyContextRepo, getEventRepo, getSettingsRepo, getTodoRepo } from './getRepositories'

export interface DailySummaryRecord {
  active: DailySummaryDraft | null
  original?: DailySummaryDraft
  preview?: DailySummaryDraft
  autoAttemptedAt?: number
  style?: DailySummaryStyle & { savedAt: number }
  scratch?: DailySummaryDraft
}

const key = (date: string) => `summary-${date}`

function validateDraft(draft: DailySummaryDraft, date: string): void {
  if (draft.date !== date || typeof draft.revision !== 'string' || typeof draft.summary !== 'string' ||
      !Number.isFinite(draft.generatedAt) || !Number.isFinite(draft.updatedAt) || !Array.isArray(draft.sources)) {
    throw new Error('AI_STORAGE_READ')
  }
  const seen = new Set<string>()
  for (const source of draft.sources) {
    if (!source || typeof source.id !== 'string' || seen.has(source.id) || typeof source.title !== 'string' ||
        typeof source.estimated !== 'boolean' || !['point', 'span', 'day'].includes(source.kind) ||
        ![source.startTime, source.endTime, source.originalStartTime, source.originalEndTime].every(Number.isFinite)) {
      throw new Error('AI_STORAGE_READ')
    }
    seen.add(source.id)
  }
  validateDailySummarySections(draft.sections, draft.sources, false)
}

export async function loadDailySummaryRecord(date: string): Promise<DailySummaryRecord> {
  getDailySummaryRange(date)
  const raw = await readAiRecord(key(date))
  if (raw === null) return { active: null }
  try {
    if (typeof raw !== 'object' || !raw || !('active' in raw)) throw new Error('AI_STORAGE_READ')
    const record = raw as DailySummaryRecord
    if (record.active !== null) validateDraft(record.active, date)
    if (record.original) validateDraft(record.original, date)
    if (record.preview) validateDraft(record.preview, date)
    return record
  } catch {
    throw new Error('AI_STORAGE_READ')
  }
}

export function writeDailySummaryRecord(date: string, record: DailySummaryRecord): Promise<void> {
  getDailySummaryRange(date)
  return writeAiRecord(key(date), record)
}

export function withDailySummaryLock<T>(date: string, work: () => Promise<T>): Promise<T> {
  getDailySummaryRange(date)
  return withAiRecordLock(key(date), work)
}

export async function readDailySummaryInput(date: string, includeNotes: boolean) {
  const { start, end } = getDailySummaryRange(date)
  try {
    const loadEvents = async () => {
      await getAdapterSync().events.ensureComplete?.()
      return getEventRepo().getByTimeRange(start, end)
    }
    const [events, categories, todos, settings, outfits] = await Promise.all([
      loadEvents(), getCategoryRepo().getAll(), getTodoRepo().queryByStatus('done'), getSettingsRepo().get(),
      getDailyContextRepo().getOutfitsByDateRange(date, date),
    ])
    const categoryNames = new Map(categories.map(({ id, name }) => [id, name]))
    const byId = new Map(events.map((event) => [event.id, event]))
    const context = new Map<string, { notes?: string; recordType?: string; details?: Record<string, unknown> }>()
    const sources: DailySummarySource[] = buildDailySummarySources(events, start, end).map((source) => {
      const event = byId.get(source.id)
      const typed = event?.typedData
      context.set(source.id, {
        notes: includeNotes ? event?.description : undefined,
        recordType: typed?.type ?? event?.typedKey ?? event?.dayRecall?.kind,
        details: typed?.type === 'meal' ? { mealOrder: typed.mealOrder, foodTags: typed.foodTags, source: typed.source }
          : typed?.type === 'sleep' ? { sleepType: typed.sleepType, quality: typed.quality } : undefined,
      })
      return { ...source, category: categoryNames.get(event?.categoryId ?? ''), sourceType: 'event' }
    })
    const sourceIds = new Set(sources.map((source) => source.id))
    for (const todo of todos) {
      const time = todo.completedAt
      if (todo.deletedAt || time === null || !Number.isFinite(time) || time < start || time >= end) continue
      let id = `todo:${todo.id}`
      while (sourceIds.has(id)) id = `todo:${id}`
      sourceIds.add(id)
      sources.push({
        id, title: todo.title, category: categoryNames.get(todo.categoryId ?? todo.domain ?? ''),
        startTime: time, endTime: time, originalStartTime: time, originalEndTime: time,
        estimated: false, kind: 'point', sourceType: 'todo', sourceUpdatedAt: todo.updatedAt,
      })
    }
    for (const outfit of outfits) {
      const title = outfit.items.map(item => item.label.trim()).filter(Boolean).join('、')
      if (!title && !(includeNotes && outfit.note?.trim())) continue
      let id = `outfit:${outfit.id}`
      while (sourceIds.has(id)) id = `outfit:${id}`
      sourceIds.add(id)
      context.set(id, { recordType: 'outfit', notes: includeNotes ? outfit.note : undefined })
      sources.push({
        id, title: title || '穿搭', startTime: start, endTime: start, originalStartTime: start, originalEndTime: start,
        estimated: false, kind: 'day', sourceType: 'outfit', sourceUpdatedAt: outfit.updatedAt,
      })
    }
    sources.sort((left, right) => left.startTime - right.startTime || left.id.localeCompare(right.id))
    return { sources, context, language: settings.language }
  } catch {
    throw new Error('AI_SOURCE_READ')
  }
}
