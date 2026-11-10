/**
 * # sleepSpan — 睡眠事件的默认区间
 *
 * 规则一句话：**从锚点往后（或往前）排满整段时长**，跨零点就跨到次日。
 *
 * 锚点的两种角色：
 *   - `start`：锚点是**入睡时刻**，区间往后排。
 *     在日历上点了哪一天的空白，就从那一刻开始睡：今天 22:00 点空白、睡 8 小时
 *     → 22:00 到次日 06:00（今天剩下 2 小时，明天再补 6 小时），而不是把
 *     已经过去的白天占掉，更不是推到第二天晚上。
 *   - `end`：锚点是**醒来时刻**，区间往前排。
 *     早上补记昨晚时用这个：锚点落在「现在」，睡的是刚才那 8 小时。
 *
 * 纯函数，零副作用：不读时钟，所有输入由调用方传入。
 */

import { getDayStart } from './time'

/** 新建睡眠的默认时长：8 小时。 */
export const SLEEP_DEFAULT_SPAN_MIN = 8 * 60

/** 锚点在区间里的位置。 */
export type SleepAnchorRole = 'start' | 'end'

export interface SleepSpanInput {
  /** 触发创建的时刻（点击的空白格子 / 快速录入锚点），UTC ms */
  anchor: number
  /** 锚点是入睡时刻还是醒来时刻，默认入睡 */
  anchorRole?: SleepAnchorRole
  /** 时长（分钟），默认 8 小时 */
  durationMinutes?: number
}

export interface SleepSpan {
  /** 入睡时刻 */
  startTime: number
  /** 醒来时刻 */
  endTime: number
  /** 醒来落在次日（跨零点） */
  crossDay: boolean
}

/**
 * 计算睡眠事件的默认区间。
 *
 * - 起点 = 锚点（`start` 角色）或锚点 − 时长（`end` 角色）
 * - 终点 = 起点 + 时长，允许跨到次日
 * - crossDay 依据真实日期比较，而不是「结束时刻 < 开始时刻」——
 *   后者会把「23:00 → 次日 01:00」和「01:00 → 02:00」混为一谈。
 */
export function computeSleepDefaultSpan({
  anchor,
  anchorRole = 'start',
  durationMinutes = SLEEP_DEFAULT_SPAN_MIN,
}: SleepSpanInput): SleepSpan {
  const durationMs = durationMinutes * 60_000
  const startTime = anchorRole === 'start' ? anchor : anchor - durationMs
  const endTime = startTime + durationMs
  return {
    startTime,
    endTime,
    crossDay: getDayStart(new Date(endTime)) !== getDayStart(new Date(startTime)),
  }
}
