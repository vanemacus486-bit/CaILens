import type { CalendarEvent } from './event'

export type Season = 0 | 1 | 2 | 3
export type DurationMode = 'time' | 'span'
export interface DurationRange { start: number; end: number }

export function seasonAt(date: Date): { year: number; season: Season } {
  const m = date.getMonth()
  if (m < 2) return { year: date.getFullYear() - 1, season: 3 }
  return { year: date.getFullYear(), season: Math.floor((m - 2) / 3) as Season }
}

export function seasonRange(year: number, season: Season): DurationRange {
  const month = 2 + season * 3
  return { start: +new Date(year, month, 1), end: +new Date(year, month + 3, 1) }
}

export function customDurationRange(first: string, last: string): DurationRange | null {
  if (!first || !last || first > last) return null
  const start = new Date(`${first}T00:00:00`)
  const end = new Date(`${last}T00:00:00`)
  if (!Number.isFinite(+start) || !Number.isFinite(+end)) return null
  end.setDate(end.getDate() + 1)
  return { start: +start, end: +end }
}

function dayNumber(time: number): number {
  const date = new Date(time)
  return Date.UTC(date.getFullYear(), date.getMonth(), date.getDate()) / 86_400_000
}

export interface DurationEntry { id: string; start: number; end: number }
export interface DurationRow {
  id: string
  title: string
  categoryId: CalendarEvent['categoryId']
  color: CalendarEvent['color']
  entries: DurationEntry[]
  milliseconds: number
  span: number
  days: number
  first: number
  last: number
}

export function summarizeEventDuration(events: readonly CalendarEvent[], range: DurationRange): DurationRow[] {
  const groups = new Map<string, DurationRow>()
  const sorted = [...events].sort((a, b) => a.startTime - b.startTime || a.id.localeCompare(b.id))
  for (const event of sorted) {
    if (event.deletedAt != null) continue
    const start = Math.max(range.start, event.startTime)
    const end = Math.min(range.end, event.endTime)
    if (!(end > start)) continue
    const title = event.title.trim()
    const id = JSON.stringify([title, event.categoryId])
    const row = groups.get(id) ?? {
      id, title, categoryId: event.categoryId, color: event.color, entries: [],
      milliseconds: 0, span: 0, days: 0, first: start, last: end,
    }
    row.entries.push({ id: event.id, start, end })
    row.color = event.color
    row.last = Math.max(end, row.last)
    row.milliseconds += end - start
    groups.set(id, row)
  }
  for (const row of groups.values()) {
    row.span = dayNumber(row.last - 1) - dayNumber(row.first) + 1
    let lastDay = -Infinity
    for (const entry of row.entries) {
      const start = Math.max(dayNumber(entry.start), lastDay + 1)
      const end = dayNumber(entry.end - 1)
      row.days += Math.max(0, end - start + 1)
      lastDay = Math.max(lastDay, end)
    }
  }
  return [...groups.values()]
}

const steps = [1, 2, 3, 4, 5, 6, 8, 10, 12, 15, 20, 25, 30, 40, 50, 60, 80, 100, 150, 200, 250, 300]
export const durationValue = (row: DurationRow, mode: DurationMode) => mode === 'time' ? row.milliseconds / 60_000 : row.span

export function durationAxis(max: number, mode: DurationMode) {
  const hours = mode === 'time' && max >= 240
  const unit = hours ? 60 : 1
  const step = steps.find(value => value * unit * 4 >= max) ?? Math.ceil(max / unit / 4)
  return { hours, max: step * unit * 4, ticks: Array.from({ length: 5 }, (_, index) => index * step) }
}
