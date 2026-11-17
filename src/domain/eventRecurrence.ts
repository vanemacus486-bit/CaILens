import type { CreateEventInput, WeeklyRepeatRule } from './event'

function validTimestamp(timestamp: number): boolean {
  return Number.isFinite(timestamp) && Number.isFinite(new Date(timestamp).getTime())
}

/** 本地自然周周一零点，返回 UTC 毫秒。 */
export function getRecurrenceWeekStart(timestamp: number): number {
  if (!validTimestamp(timestamp)) throw new Error('Invalid recurrence timestamp')
  const date = new Date(timestamp)
  date.setHours(0, 0, 0, 0)
  date.setDate(date.getDate() - (date.getDay() + 6) % 7)
  if (!validTimestamp(date.getTime())) throw new Error('Invalid recurrence week start')
  return date.getTime()
}

/** weekCount 是从起始自然周起的覆盖周数；weekday 使用 Date.getDay() 的 0–6。 */
export function buildWeeklyEventInputs(
  input: CreateEventInput,
  rule: WeeklyRepeatRule,
  seriesId: string,
): CreateEventInput[] {
  if (rule.frequency !== 'weekly'
    || !Number.isInteger(rule.intervalWeeks) || rule.intervalWeeks < 1
    || !Number.isInteger(rule.weekCount) || rule.weekCount < 1 || rule.weekCount > 52
    || !Array.isArray(rule.weekdays) || rule.weekdays.length === 0
    || rule.weekdays.some((day) => !Number.isInteger(day) || day < 0 || day > 6)) {
    throw new Error('Invalid weekly repeat rule: use integer intervals, 1–52 weeks and weekdays 0–6')
  }
  if (!seriesId.trim()) throw new Error('Recurrence seriesId must not be empty')
  if (!validTimestamp(input.startTime) || !validTimestamp(input.endTime)
    || input.endTime <= input.startTime) {
    throw new Error('Invalid recurrence dates: endTime must be after startTime')
  }

  const start = new Date(input.startTime)
  const end = new Date(input.endTime)
  // UTC is used only to count local calendar dates, never to advance occurrences.
  const localDayNumber = (date: Date): number => {
    const day = new Date(0)
    day.setUTCFullYear(date.getFullYear(), date.getMonth(), date.getDate())
    day.setUTCHours(0, 0, 0, 0)
    return day.getTime() / 86_400_000
  }
  const endDayOffset = localDayNumber(end) - localDayNumber(start)
  const weekStart = new Date(getRecurrenceWeekStart(input.startTime))
  const weekdays = [...new Set(rule.weekdays)].sort((a, b) => (a + 6) % 7 - (b + 6) % 7)
  const { repeat, ...base } = input
  void repeat
  const results: CreateEventInput[] = []

  for (let week = 0; week < rule.weekCount; week += rule.intervalWeeks) {
    for (const weekday of weekdays) {
      const occurrenceStart = new Date(weekStart)
      occurrenceStart.setDate(weekStart.getDate() + week * 7 + (weekday + 6) % 7)
      occurrenceStart.setHours(start.getHours(), start.getMinutes(), start.getSeconds(), start.getMilliseconds())
      const startTime = occurrenceStart.getTime()
      if (!validTimestamp(startTime)) throw new Error('Generated recurrence date is out of range')
      if (startTime < input.startTime) continue
      const occurrenceEnd = new Date(occurrenceStart)
      occurrenceEnd.setDate(occurrenceEnd.getDate() + endDayOffset)
      occurrenceEnd.setHours(end.getHours(), end.getMinutes(), end.getSeconds(), end.getMilliseconds())
      const endTime = occurrenceEnd.getTime()
      if (!validTimestamp(endTime) || endTime <= startTime) {
        throw new Error('Generated recurrence endTime must be finite and after startTime')
      }
      results.push({
        ...base,
        startTime,
        endTime,
        recurrence: { ...rule, weekdays: [...weekdays], seriesId, occurrenceStartTime: startTime },
      })
      if (results.length > 366) throw new Error('Weekly recurrence exceeds 366 events')
    }
  }
  if (results.length === 0) throw new Error('Weekly recurrence must generate at least one event')
  return results
}
