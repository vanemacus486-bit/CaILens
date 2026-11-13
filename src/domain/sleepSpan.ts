/**
 * 睡眠事件默认区间：日历创建从所点击日期最早的空白时间开始；
 * 快速记录以醒来时刻往前补记。默认时长 8 小时，允许跨日。
 * 纯函数，不读时钟或持久化数据。
 */
import { getDayStart } from './time'
import type { CalendarEvent } from './event'

export const SLEEP_DEFAULT_SPAN_MIN = 8 * 60

/** start：查找当天最早空白起点；end：以锚点为醒来时刻。 */
export type SleepAnchorRole = 'start' | 'end'

export interface SleepSpanInput {
  /** 点击的日期 / 快速录入的醒来时刻，UTC ms */
  anchor: number
  anchorRole?: SleepAnchorRole
  durationMinutes?: number
  /** 已有事件，包含从前一天跨入的区间；软删除事件不占用时间。 */
  events?: readonly Pick<CalendarEvent, 'startTime' | 'endTime' | 'deletedAt'>[]
}

export interface SleepSpan {
  startTime: number
  endTime: number
  crossDay: boolean
}

/**
 * 从本地零点扫描已占用区间，返回首个空白起点。
 * 只选择起点，不要求空白足以容纳完整的默认时长。
 * 当天完全被占用时返回 null，由调用方提示手动设置。
 */
export function computeSleepDefaultSpan({
  anchor,
  anchorRole = 'start',
  durationMinutes = SLEEP_DEFAULT_SPAN_MIN,
  events = [],
}: SleepSpanInput): SleepSpan | null {
  const durationMs = durationMinutes * 60_000
  let startTime = anchor - durationMs
  if (anchorRole === 'start') {
    const date = new Date(anchor)
    const dayStart = getDayStart(date)
    const dayEnd = new Date(date.getFullYear(), date.getMonth(), date.getDate() + 1).getTime()
    const occupied = events.filter((event) =>
      !event.deletedAt
      && Number.isFinite(event.startTime) && Number.isFinite(event.endTime)
      && event.endTime > event.startTime
      && event.startTime < dayEnd && event.endTime > dayStart,
    ).sort((a, b) => a.startTime - b.startTime)

    startTime = dayStart
    for (const event of occupied) {
      if (event.startTime > startTime) break
      startTime = Math.max(startTime, event.endTime)
      if (startTime >= dayEnd) return null
    }
  }
  const endTime = startTime + durationMs
  return {
    startTime,
    endTime,
    crossDay: getDayStart(new Date(endTime)) !== getDayStart(new Date(startTime)),
  }
}
