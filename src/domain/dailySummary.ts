import { eventIntersectsTimeRange, type CalendarEvent } from './event'
import { formatISODate, formatTime, getDayEnd, getDayStart, parseISODate } from './time'

export interface DailySummarySource {
  id: string
  title: string
  startTime: number
  endTime: number
  originalStartTime: number
  originalEndTime: number
  estimated: boolean
  kind: 'point' | 'span' | 'day'
  category?: string
  sourceType?: 'event' | 'todo' | 'outfit'
  sourceUpdatedAt?: number
}

export interface DailySummaryItem {
  id: string
  text: string
  sourceIds: string[]
}

export interface DailySummarySection {
  id: string
  title: string
  items: DailySummaryItem[]
}

export interface DailySummaryDraft {
  date: string
  revision: string
  summary: string
  sections: DailySummarySection[]
  sources: DailySummarySource[]
  generatedAt: number
  updatedAt: number
}

export interface DailySummaryStyle {
  length?: 'shorter' | 'longer'
  grouping?: 'combine' | 'split'
  categoryOrder?: string[]
}

export function getDailySummaryRange(key: string): { start: number; end: number } {
  const date = parseISODate(key)
  if (!/^\d{4}-\d{2}-\d{2}$/.test(key) || !Number.isFinite(date.getTime()) || formatISODate(date) !== key) {
    throw new Error('AI_INVALID_DATE')
  }
  return { start: getDayStart(date), end: getDayEnd(date) }
}

export function buildDailySummarySources(
  events: readonly CalendarEvent[], start: number, end: number,
): DailySummarySource[] {
  return events.filter((event) => event.deletedAt == null &&
    Number.isFinite(event.startTime) && Number.isFinite(event.endTime) && event.endTime >= event.startTime &&
    eventIntersectsTimeRange(event, start, end),
  ).map((event): DailySummarySource => ({
    id: event.id,
    title: event.title,
    startTime: Math.max(start, event.startTime),
    endTime: Math.min(end, event.endTime),
    originalStartTime: event.startTime,
    originalEndTime: event.endTime,
    estimated: event.dayRecall?.estimated === true,
    sourceUpdatedAt: event.updatedAt,
    kind: event.startTime === event.endTime ? 'point' : 'span',
  })).sort((left, right) => left.startTime - right.startTime || left.id.localeCompare(right.id))
}

export function sourceForPrompt(source: DailySummarySource, index: number, now: number) {
  const identity = {
    ref: index + 1,
    title: source.title,
    kind: source.kind,
    category: source.category,
    sourceType: source.sourceType,
  }
  if (source.kind === 'day') return identity
  return {
    ...identity,
    scheduled: source.originalStartTime > now,
    start: formatTime(source.startTime, '24h'),
    end: source.kind === 'point' ? undefined
      : source.endTime > source.startTime && new Date(source.endTime).getDate() !== new Date(source.startTime).getDate()
        ? '24:00' : formatTime(source.endTime, '24h'),
    crossesStart: source.startTime !== source.originalStartTime,
    crossesEnd: source.endTime !== source.originalEndTime,
    estimated: source.estimated,
  }
}

function record(value: unknown): Record<string, unknown> {
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw new Error('AI_INVALID_SUMMARY')
  return value as Record<string, unknown>
}

function text(value: unknown): string {
  if (typeof value !== 'string' || !value.trim()) throw new Error('AI_INVALID_SUMMARY')
  return value.trim()
}

function list(value: unknown): unknown[] {
  if (!Array.isArray(value) || value.length === 0) throw new Error('AI_INVALID_SUMMARY')
  return value
}

export function validateDailySummarySections(
  sections: unknown, sources: readonly DailySummarySource[], requireCoverage = true,
): DailySummarySection[] {
  const remaining = new Set(sources.map((source) => source.id))
  const sectionIds = new Set<string>()
  const itemIds = new Set<string>()
  if (!Array.isArray(sections)) throw new Error('AI_INVALID_SUMMARY')
  const normalized = sections.map((value: unknown) => {
    const section = record(value)
    const id = text(section.id)
    if (sectionIds.has(id)) throw new Error('AI_INVALID_SUMMARY')
    sectionIds.add(id)
    if (!Array.isArray(section.items)) throw new Error('AI_INVALID_SUMMARY')
    return {
      id,
      title: text(section.title),
      items: section.items.map((value: unknown) => {
        const item = record(value)
        const id = text(item.id)
        if (itemIds.has(id) || !Array.isArray(item.sourceIds)) throw new Error('AI_INVALID_SUMMARY')
        itemIds.add(id)
        const sourceIds = item.sourceIds.map((sourceId: unknown) => {
          if (typeof sourceId !== 'string' || !remaining.delete(sourceId)) throw new Error('AI_INVALID_COVERAGE')
          return sourceId
        })
        return { id, text: text(item.text), sourceIds }
      }),
    }
  })
  if (requireCoverage && remaining.size) throw new Error('AI_INVALID_COVERAGE')
  return normalized
}

export function parseDailySummaryResponse(raw: string, date: string, sources: readonly DailySummarySource[]) {
  let response: unknown
  try {
    response = JSON.parse(raw.trim().replace(/^```(?:json)?\s*([\s\S]*?)\s*```$/i, '$1'))
  } catch {
    throw new Error('AI_INVALID_SUMMARY')
  }
  const output = record(response)
  if (output.date !== date) throw new Error('AI_INVALID_SUMMARY')
  const sections = list(output.sections).map((value, sectionIndex) => {
    const section = record(value)
    const id = `section-${sectionIndex + 1}`
    return {
      id,
      title: section.title,
      items: list(section.items).map((value, itemIndex) => {
        const item = record(value)
        const sourceIds = list(item.refs).map((ref) => {
          if (typeof ref !== 'number' || !Number.isInteger(ref) || !sources[ref - 1]) {
            throw new Error('AI_INVALID_COVERAGE')
          }
          return sources[ref - 1].id
        })
        return { id: `${id}-item-${itemIndex + 1}`, text: item.text, sourceIds }
      }),
    }
  })
  return { summary: text(output.summary), sections: validateDailySummarySections(sections, sources) }
}

export function learnDailySummaryStyle(
  previous: readonly DailySummarySection[], edited: readonly DailySummarySection[],
  overview?: { before: string; after: string },
): DailySummaryStyle {
  const oldItems = previous.flatMap((section) => section.items)
  const newItems = edited.flatMap((section) => section.items)
  const originalText = new Map(oldItems.map((item) => [item.id, item.text]))
  const changedOverview = overview && overview.before !== overview.after
  let oldLength = changedOverview ? Array.from(overview.before).length : 0
  let newLength = changedOverview ? Array.from(overview.after).length : 0
  for (const item of newItems) {
    const before = originalText.get(item.id)
    if (before !== undefined && before !== item.text) {
      oldLength += Array.from(before).length
      newLength += Array.from(item.text).length
    }
  }

  const newSources = new Set(newItems.flatMap((item) => item.sourceIds))
  const oldSources = new Set(oldItems.flatMap((item) => item.sourceIds))
  const shared = (item: DailySummaryItem) => item.sourceIds.some((id) => newSources.has(id) && oldSources.has(id))
  const oldGroups = oldItems.filter(shared).length
  const newGroups = newItems.filter(shared).length
  const style: DailySummaryStyle = {}
  if (newLength < oldLength * 0.85) style.length = 'shorter'
  if (newLength > oldLength * 1.15) style.length = 'longer'
  if (newGroups < oldGroups) style.grouping = 'combine'
  if (newGroups > oldGroups) style.grouping = 'split'
  const sharedTitles = new Set(previous.map(section => section.title))
  const categoryOrder = [...new Set(edited.map(section => section.title).filter(title => sharedTitles.has(title)))]
  const previousOrder = [...sharedTitles].filter(title => categoryOrder.includes(title))
  if (categoryOrder.some((title, index) => title !== previousOrder[index])) style.categoryOrder = categoryOrder
  return style
}
