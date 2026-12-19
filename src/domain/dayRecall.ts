import { addDays } from 'date-fns'
import { TYPED_EVENT_CATEGORY } from './category'
import type { CalendarEvent } from './event'
import { MINUTES_PER_DAY } from './minuteAxis'
import { formatISODate, getDayEnd, getMinutesFromDayStart, parseISODate } from './time'

export type RecallItem = {
  title: string
  start: number
  end: number
  kind: 'wake' | 'meal' | 'activity'
  estimated: boolean
  color: string
}

const CHINESE_DIGITS: Record<string, number> = { 零: 0, 〇: 0, 一: 1, 二: 2, 两: 2, 三: 3, 四: 4, 五: 5, 六: 6, 七: 7, 八: 8, 九: 9 }
const INTEGER = `[0-9${Object.keys(CHINESE_DIGITS).join('')}十百]+`
const NUMBER = `${INTEGER}(?:\\.[0-9]+)?`
const DATE = new RegExp(
  `上(?:周|星期|礼拜)[一二三四五六日天]|今天|昨天|前天|\\d{4}-\\d{1,2}-\\d{1,2}|(?:${INTEGER}年)?${INTEGER}月${INTEGER}[日号]`,
)

function readNumber(value: string): number {
  if (/^[0-9.]+$/.test(value)) return Number(value)
  if (!/[十百]/.test(value)) {
    return Number([...value].map((digit) => CHINESE_DIGITS[digit] ?? digit).join(''))
  }
  const [hundreds, rest] = value.includes('百') ? value.split('百') : ['', value]
  const [tens, units] = rest.includes('十') ? rest.split('十') : ['', rest]
  return (value.includes('百') ? (hundreds ? readNumber(hundreds) : 1) * 100 : 0)
    + (rest.includes('十') ? (tens ? readNumber(tens) : 1) * 10 : 0)
    + (units ? readNumber(units) : 0)
}

/** Extract a date only when the text names one explicitly. */
export function recallDate(text: string, now: Date): string | null {
  const value = text.normalize('NFKC').match(DATE)?.[0]
  if (!value || !Number.isFinite(now.getTime())) return null
  const relative = ['今天', '昨天', '前天'].indexOf(value)
  if (relative >= 0) return formatISODate(addDays(now, -relative))
  if (value.startsWith('上')) {
    const weekday = '一二三四五六日天'.indexOf(value.slice(-1)) % 7
    const daysSinceMonday = (now.getDay() + 6) % 7
    return formatISODate(addDays(now, weekday - daysSinceMonday - 7))
  }
  const parts = value.split(/[-年月日号]/).filter(Boolean).map(readNumber)
  const [year, month, day] = parts.length === 3 ? parts : [now.getFullYear(), ...parts]
  const iso = `${String(year).padStart(4, '0')}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`
  return isValidDay(iso) ? iso : null
}

function isValidDay(day: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(day) || day.startsWith('0000-')) return false
  const date = parseISODate(day)
  return Number.isFinite(date.getTime()) && formatISODate(date) === day
}

const PERIODS = [
  { words: '凌晨|半夜', from: 0, preferred: 2 * 60, to: 5 * 60 },
  { words: '今早|一早|早上|早晨|清晨', from: 5 * 60, preferred: 7 * 60, to: 11 * 60 },
  { words: '上午', from: 7 * 60, preferred: 9 * 60, to: 12 * 60 },
  { words: '中午|午间|午后', from: 11 * 60, preferred: 12 * 60, to: 14 * 60 },
  { words: '下午', from: 13 * 60, preferred: 14 * 60, to: 19 * 60 },
  { words: '傍晚', from: 16 * 60, preferred: 17 * 60 + 30, to: 21 * 60 },
  { words: '晚上|夜里|夜间|夜晚', from: 18 * 60, preferred: 19 * 60, to: MINUTES_PER_DAY },
]
type Period = typeof PERIODS[number]
const PERIOD = new RegExp(`^(?:${PERIODS.map(({ words }) => words).join('|')})`)
const CLOCK = `(?:${INTEGER}\\s*[:：]\\s*${INTEGER}|${INTEGER}\\s*[点时](?:半|一刻|三刻|${INTEGER}(?:分(?:钟)?)?)?)`
const APPROXIMATE = /大概|大约|差不多|将近|左右|前后|约/
const TIMED_WAKE_LINK = new RegExp(`(${CLOCK}\\s*(?:左右|前后|多)?\\s*(起床|起来|醒来|睡醒)(?:了)?)(以后|之后|后)(?=\\S)`, 'g')
const RANGE_SEPARATOR = '(?:到|至|[-~–—])'
const CLOCK_RANGE = new RegExp(`(?<start>${CLOCK})\\s*(?:左右|前后)?\\s*${RANGE_SEPARATOR}\\s*(?<period>${PERIOD.source.slice(1)})?\\s*(?<end>${CLOCK})`)
const INTERRUPTED_RANGE = new RegExp(`^从\\s*(?<start>${CLOCK})(?<activity>.+?)${RANGE_SEPARATOR}\\s*(?<period>${PERIOD.source.slice(1)})?\\s*(?<end>${CLOCK})`)
const CLOCK_TIME = new RegExp(`^${CLOCK}|${CLOCK}(?=\\s*(?:左右|前后|多|开始)?\\s*$)`)
const DURATION = new RegExp(`半个?小时|${NUMBER}个?半小时|${NUMBER}\\s*(?:个?小时|[hH])(?:\\s*半|\\s*${NUMBER}\\s*分(?:钟)?)?|${NUMBER}\\s*分钟|${NUMBER}\\s*分(?=$|左右|前后)`)
const LEADING_FILLER = /^(?:(?:我(?:呢|就)?|咱们|大概|大约|差不多|将近|约|先|接着|然后|后来|之后|以后|最后|又|再)(?=\S)|\s)+/
const TRAILING_FILLER = /(?:左右|前后|了吧|了|的|呢|呀|啊|吧|哦|\s)+$/

function clockMinute(value: string, period?: Period): number {
  const [hourText, minuteText = ''] = value.replace(/\s/g, '').split(/[:：点时]/)
  let hour = readNumber(hourText)
  const minute = minuteText === '半' ? 30 : minuteText === '一刻' ? 15 : minuteText === '三刻' ? 45
    : readNumber(minuteText.replace(/分(?:钟)?$/, ''))
  if (hour < 12 && period && period.from >= 11 * 60
    && (period.from > 11 * 60 || hour < 5)) hour += 12
  if (hour === 12 && period === PERIODS[0]) hour = 0
  if (minute > 59 || hour > 24 || (hour === 24 && minute !== 0)) return NaN
  return hour * 60 + minute
}

function durationMinutes(value: string): number {
  if (/^半/.test(value)) return 30
  const [hours, tail] = value.replace(/\s/g, '').split(/个?(?:小时|[hH])/)
  if (tail === undefined) return Math.round(readNumber(hours.replace(/分(?:钟)?$/, '')))
  const half = hours.endsWith('半') || tail === '半'
  return Math.round(readNumber(hours.replace(/个?半$/, '')) * 60
    + (half ? 30 : readNumber(tail.replace(/分(?:钟)?$/, ''))))
}

type Activity = Pick<RecallItem, 'title' | 'kind' | 'color'> & { defaultDuration: number }
const WAKE = /^(?:起床|起来|醒来|醒|睡醒)(?:了|的)*$/
const ACTIVITIES: { pattern: RegExp; title: string; color: string; defaultDuration: number }[] = [
  { pattern: /^(?:去)?(?:跑步|跑(?:了)?(?:个|会儿|一会儿)?步|跑)$/, title: '跑步', color: 'sky', defaultDuration: 30 },
  { pattern: /^(?:写|敲|码)(?:了)?(?:点|一点|些|会儿|一会儿)?代码$/, title: '写代码', color: 'accent', defaultDuration: 90 },
  { pattern: /^(?:去)?开(?:了)?(?:个|一个|会儿|一会儿)?会$/, title: '开会', color: 'sage', defaultDuration: 60 },
  { pattern: /^刷(?:了)?(?:会儿?|一会儿?|一阵|一下)?手机$/, title: '刷手机', color: 'rose', defaultDuration: 30 },
]

function describeActivity(title: string): Activity {
  if (WAKE.test(title)) return { title: '起床', kind: 'wake', color: TYPED_EVENT_CATEGORY.sleep, defaultDuration: 0 }
  const known = ACTIVITIES.find(({ pattern }) => pattern.test(title))
  if (known) return { title: known.title, kind: 'activity', color: known.color, defaultDuration: known.defaultDuration }
  const food = title.match(/^(?:去)?吃(?:了|过)?(?:一?(?:大|小)?(?:碗|份|盘|顿|个|块|口|些|点))?(.+)$/)?.[1]
  if (food || /^(?:早餐|早饭|午餐|午饭|晚餐|晚饭|宵夜|夜宵|吃饭)$/.test(title)) {
    return { title: food ? `吃${food}` : title, kind: 'meal', color: TYPED_EVENT_CATEGORY.meal, defaultDuration: 30 }
  }
  return { title, kind: 'activity', color: 'sand', defaultDuration: 30 }
}

type Draft = Activity & {
  start?: number
  end?: number
  duration?: number
  period?: Period
  approximate: boolean
  repeated: boolean
  followsWake: boolean
}

function readDrafts(text: string, warnings: string[]): Draft[] {
  const drafts: Draft[] = []
  let context = ''
  const clauses = text.normalize('NFKC').trim()
    .replace(/^(?:请)?(?:帮我)?(?:补一下|补记一下|补记|补填|记录一下)\s*/, '')
    .replace(TIMED_WAKE_LINK, '$1，$2$3')
    .replace(/(起床|起来|醒来)(?=跑步|跑了|去跑|吃早|洗漱)/g, '$1，')
    .replace(/([^我在到至从~–—\s,，。;；、-])\s*(?=早上|上午|中午|下午|傍晚|晚上|夜里|凌晨)/g, '$1，')
    .split(/[,，、。;；!?！？\n]+|\.(?=\s|$)|然后|紧接着|接着|随后|后来|最后|(?=再(?:去|跑步|开会|写代码|刷手机|吃饭))/)
  for (const clause of clauses) {
    const raw = `${context}${clause.trim()}`
    if (!raw) continue
    context = ''
    let title = raw.replace(LEADING_FILLER, '').replace(new RegExp(`^(?:${DATE.source})`), '').trim().replace(LEADING_FILLER, '')
    const repeated = /^(?:我)?(?:又|再)/.test(raw) || /^(?:又|再)/.test(clause.trim())
    const followsWake = /^(?:起床|起来|醒来|睡醒)(?:了)?(?:以后|之后|后)/.test(title)
    title = title.replace(/^(?:起床|起来|醒来|睡醒)(?:了)?(?:以后|之后|后)(?:就|便)?/, '')
    const periodWord = title.match(PERIOD)?.[0]
    const period = PERIODS.find(({ words }) => periodWord !== undefined && words.split('|').includes(periodWord))
    if (periodWord) title = title.slice(periodWord.length).replace(LEADING_FILLER, '')
    const range = title.match(CLOCK_RANGE) ?? title.match(INTERRUPTED_RANGE)
    const clock = range ?? title.match(CLOCK_TIME)
    const start = clock ? clockMinute(range?.groups?.start ?? clock[0], period) : undefined
    const endPeriod = range?.groups?.period
    const end = range?.groups ? clockMinute(range.groups.end, endPeriod
      ? PERIODS.find(({ words }) => words.split('|').includes(endPeriod)) : period) : undefined
    if (clock) title = title.replace(clock[0], range?.groups?.activity ?? '').replace(/^\s*从\s*/, '').replace(/^多(?=\S)/, '')
    const timeSpent = title.match(DURATION)
    const duration = timeSpent ? durationMinutes(timeSpent[0]) : undefined
    if (timeSpent) title = title.replace(timeSpent[0], '')
    title = title.replace(/^(?:\s|左右|前后|开始|才|就|又|再)+/, '')
      .replace(/(?:大概|大约|差不多|将近|约|开始)\s*$/, clock ? '' : '$&')
      .replace(TRAILING_FILLER, '').replace(/\s+/g, ' ').trim()
    const invalidTime = Number.isNaN(start) || Number.isNaN(end) || (end !== undefined && end === start)
    const invalidDuration = duration !== undefined && (!Number.isFinite(duration) || duration <= 0)
    if (invalidTime || invalidDuration) warnings.push(`「${raw}」的${invalidTime ? '时间' : '时长'}无效，相关时间按估算处理。`)
    if (!title) {
      if (!invalidTime && !invalidDuration && !timeSpent && (clock || period)) context = `${raw} `
      else if (timeSpent) warnings.push(`「${raw}」缺少活动名称。`)
      continue
    }
    drafts.push({
      ...describeActivity(title), period, approximate: APPROXIMATE.test(raw) || !!clock && raw.includes(`${clock[0]}多`), repeated, followsWake,
      start: invalidTime ? undefined : start, end: invalidTime ? undefined : end,
      duration: invalidDuration ? undefined : duration,
    })
  }
  if (context.trim()) warnings.push(`「${context.trim()}」缺少活动名称。`)
  return drafts
}

function titleKey(title: string): string {
  return describeActivity(title.normalize('NFKC').trim().toLowerCase()).title.replace(/\s+/g, '')
}

type Span = Pick<RecallItem, 'start' | 'end'>
type Reservation = Span & { key: string; wake?: number }

function sameDayReservations(events: readonly CalendarEvent[], date: Date): Reservation[] {
  const dayStart = date.getTime()
  const dayEnd = getDayEnd(date)
  const minute = (time: number) => time <= dayStart ? 0 : time >= dayEnd ? MINUTES_PER_DAY : getMinutesFromDayStart(time)
  return events.flatMap((event) => {
    const key = titleKey(event.title)
    const sleep = event.typedData
    const wakeTime = sleep?.type === 'sleep' && sleep.sleepType === 'main' ? sleep.wakeTime : key === '起床' ? event.startTime : null
    const wake = wakeTime !== null && wakeTime >= dayStart && wakeTime < dayEnd ? minute(wakeTime) : undefined
    const { startTime, endTime } = event
    const onDay = startTime < dayEnd && (endTime > dayStart || startTime === endTime && startTime >= dayStart)
    if (!onDay && wake === undefined) return []
    const start = minute(startTime)
    const end = minute(endTime)
    const partialMinute = startTime !== endTime && endTime > dayStart && endTime < dayEnd && endTime % 60_000 !== 0
    return [{ key, start, end: partialMinute ? end + 1 : end, wake }]
  })
}

function freeSpans(occupied: readonly Span[], from: number, to: number): Span[] {
  const free: Span[] = []
  let start = from
  const sorted = occupied.filter((span) => span.end > span.start).sort((a, b) => a.start - b.start)
  for (const span of sorted) {
    if (span.end <= start) continue
    if (span.start >= to) break
    if (span.start > start) free.push({ start, end: span.start })
    start = Math.max(start, span.end)
  }
  if (start < to) free.push({ start, end: to })
  return free
}

/** Pick the nearest free start, preferring a full duration whenever one fits. */
function estimateSpan(occupied: readonly Span[], from: number, to: number, preferred: number, duration: number, flexible: boolean): Span | undefined {
  const gaps = freeSpans(occupied, from, to)
  const pick = (length: number) => gaps.filter(({ start, end }) => end - start >= length)
    .map(({ start, end }) => {
      const candidate = Math.max(start, Math.min(preferred, end - length))
      return { start: candidate, end: Math.min(end, candidate + duration) }
    }).sort((a, b) => Math.abs(a.start - preferred) - Math.abs(b.start - preferred))[0]
  return pick(duration) ?? (flexible ? pick(1) : undefined)
}

export function parseDayRecall(
  text: string,
  day: string,
  now: Date,
  events: readonly CalendarEvent[] = [],
): { items: RecallItem[]; warnings: string[] } {
  if (!isValidDay(day) || !Number.isFinite(now.getTime())) return { items: [], warnings: ['补记日期或当前时间无效。'] }
  const date = parseISODate(day)
  const today = formatISODate(now)
  const limit = day === today ? getMinutesFromDayStart(now.getTime()) : MINUTES_PER_DAY
  const warnings: string[] = []
  const drafts = readDrafts(text, warnings)
  if (drafts.length === 0 && warnings.length === 0 && text.trim()) warnings.push('没有从原文读出活动。')
  const active = events.filter(({ deletedAt, startTime, endTime }) => deletedAt == null
    && Number.isFinite(startTime) && Number.isFinite(endTime) && endTime >= startTime)
  const occupied = sameDayReservations(active, date)
  const history = new Map<string, CalendarEvent>()
  for (const event of active) {
    if (event.endTime > date.getTime() || event.startTime === event.endTime) continue
    const key = titleKey(event.title)
    if ((history.get(key)?.startTime ?? -Infinity) < event.startTime) history.set(key, event)
  }
  const items: RecallItem[] = []
  const placed = new Map<Draft, Span>()
  const remember = (draft: Draft, span: Span, estimated: boolean, color: string) => {
    items.push({ title: draft.title, kind: draft.kind, color, estimated, ...span })
    placed.set(draft, span)
    occupied.push({ ...span, key: titleKey(draft.title), wake: draft.kind === 'wake' ? span.start : undefined })
  }
  const skipDuplicate = (draft: Draft, existing: Span) => {
    placed.set(draft, existing)
    warnings.push(`「${draft.title}」已有对应记录，已跳过重复项。`)
  }

  const statedStarts = drafts.flatMap(({ start }) => start === undefined || start >= limit ? [] : [start]).sort((a, b) => a - b)
  // Place explicit starts first so an earlier guess cannot occupy a stated time.
  for (const draft of drafts) {
    const { start, kind } = draft
    if (start === undefined) continue
    const wake = kind === 'wake'
    const key = titleKey(draft.title)
    const duplicate = occupied.find((span) => wake ? span.wake === start : span.key === key && span.start === start)
    if (duplicate) {
      skipDuplicate(draft, wake ? { start, end: start } : duplicate)
      continue
    }
    const previous = kind === 'activity' ? history.get(key) : undefined
    const duration = draft.duration ?? (previous ? Math.max(1, Math.round((previous.endTime - previous.startTime) / 60_000)) : draft.defaultDuration)
    const statedEnd = draft.end === undefined || wake ? undefined : draft.end < start ? MINUTES_PER_DAY + draft.end : draft.end
    const targetEnd = wake ? start : statedEnd ?? start + duration
    let end = Math.min(targetEnd, limit)
    if (start > limit || (!wake && start === limit)) {
      warnings.push(`「${draft.title}」的开始时间超出${day === today ? '当前时间' : '所选日期'}，无法排入。`)
      continue
    }
    const overlaps = occupied.filter((span) => span.end > span.start && (wake
      ? span.start < start && start < span.end : span.start < end && start < span.end))
    if (!wake && statedEnd === undefined && draft.duration === undefined) {
      end = Math.min(end, statedStarts.find((minute) => minute > start) ?? limit, ...overlaps.map((span) => span.start))
    }
    if ((wake && overlaps.length > 0) || (!wake && (end <= start || overlaps.some((span) => span.start < end && start < span.end)))) {
      warnings.push(`「${draft.title}」的明确时间与已有时段冲突，无法排入。`)
      continue
    }
    if (end < targetEnd) warnings.push(`「${draft.title}」的结束时间受${end === limit ? (day === today ? '当前时间' : '日界') : '已有时段'}限制，已缩短。`)
    remember(draft, { start, end }, draft.approximate || end < targetEnd
      || (!wake && statedEnd === undefined && draft.duration === undefined), previous?.categoryId ?? draft.color)
  }

  let cursor = 0
  for (const [index, draft] of drafts.entries()) {
    const done = placed.get(draft)
    if (draft.start !== undefined) {
      if (done) cursor = done.end
      continue
    }
    const key = titleKey(draft.title)
    const wake = draft.kind === 'wake'
    const existingWake = occupied.find((span) => span.wake !== undefined)?.wake
    if (wake && existingWake !== undefined && !draft.repeated) {
      skipDuplicate(draft, { start: existingWake, end: existingWake })
      cursor = Math.max(cursor, existingWake)
      continue
    }
    const previous = draft.kind === 'activity' ? history.get(key) : undefined
    const historyStart = previous ? getMinutesFromDayStart(previous.startTime) : undefined
    const period = draft.period
    const lower = Math.max(cursor, draft.followsWake ? existingWake ?? 0 : 0, period?.from ?? 0)
    const baseline = period?.preferred ?? (cursor || (wake ? 7 * 60 : draft.kind === 'meal' ? 12 * 60 : 9 * 60))
    const preferred = historyStart !== undefined && (!period || (historyStart >= period.from && historyStart < period.to)) ? historyStart : baseline
    const nextFixed = drafts.slice(index + 1).find((candidate) => candidate.start !== undefined && placed.has(candidate))?.start
    const upper = Math.min(limit, period?.to ?? MINUTES_PER_DAY, nextFixed !== undefined && nextFixed >= lower ? nextFixed : MINUTES_PER_DAY)
    const duplicate = !draft.repeated && occupied.find((span) => span.key === key && span.start <= limit
      && (period ? span.start >= period.from && span.start < period.to : span.start <= preferred && preferred < span.end))
    if (duplicate) {
      skipDuplicate(draft, duplicate)
      cursor = Math.max(cursor, duplicate.end)
      continue
    }
    const duration = draft.duration ?? (previous ? Math.max(1, Math.round((previous.endTime - previous.startTime) / 60_000)) : draft.defaultDuration)
    const span = estimateSpan(occupied, lower, wake ? Math.min(upper + 1, MINUTES_PER_DAY + 1) : upper,
      preferred, wake ? 1 : duration, draft.duration === undefined)
    if (!span) {
      warnings.push(`「${draft.title}」在可用时间内无法排入。`)
      continue
    }
    if (!wake && span.end - span.start < duration) warnings.push(`「${draft.title}」的可用时段较短，已缩短估算时长。`)
    if (wake) span.end = span.start
    remember(draft, span, true, previous?.categoryId ?? draft.color)
    cursor = span.end
  }
  return { items: items.sort((a, b) => a.start - b.start || a.end - b.end), warnings }
}
