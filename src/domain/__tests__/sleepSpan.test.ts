import { describe, it, expect } from 'vitest'
import { computeSleepDefaultSpan, SLEEP_DEFAULT_SPAN_MIN } from '../sleepSpan'

// ── Seam: computeSleepDefaultSpan 纯函数 ─────────────────
// 验证「在某一刻新建睡眠时，默认填什么区间」这一条业务规则。
// 期望值全部来自手工算好的时刻，不复用函数内部算式。

const at = (d: number, h: number, m = 0) => new Date(2026, 5, d, h, m, 0, 0).getTime()

describe('computeSleepDefaultSpan', () => {
  it('默认时长是 8 小时', () => {
    expect(SLEEP_DEFAULT_SPAN_MIN).toBe(8 * 60)
  })

  // 用户的核心诉求：点哪一天，就从那一天开始睡，往后排满 8 小时。
  it('锚点是入睡时刻（start）：22:00 点下去 → 22:00 到次日 06:00', () => {
    const span = computeSleepDefaultSpan({ anchor: at(22, 22) })
    expect(span.startTime).toBe(at(22, 22))
    expect(span.endTime).toBe(at(23, 6))
    expect(span.crossDay).toBe(true)
  })

  it('白天的小睡不跨天：10:00 点下去 → 10:00–18:00，crossDay 为 false', () => {
    const span = computeSleepDefaultSpan({ anchor: at(22, 10) })
    expect(span.startTime).toBe(at(22, 10))
    expect(span.endTime).toBe(at(22, 18))
    expect(span.crossDay).toBe(false)
  })

  // 夜间补记：锚点是醒来时刻，往前补 8 小时，入睡落在昨天。
  it('锚点是醒来时刻（end）：早上 07:00 补记 → 昨天 23:00 到 07:00', () => {
    const span = computeSleepDefaultSpan({ anchor: at(23, 7), anchorRole: 'end' })
    expect(span.startTime).toBe(at(22, 23))
    expect(span.endTime).toBe(at(23, 7))
    expect(span.crossDay).toBe(true)
  })

  it('醒来锚点在下午时不跨天：15:00 补记 → 07:00–15:00', () => {
    const span = computeSleepDefaultSpan({ anchor: at(22, 15), anchorRole: 'end' })
    expect(span.startTime).toBe(at(22, 7))
    expect(span.endTime).toBe(at(22, 15))
    expect(span.crossDay).toBe(false)
  })

  it('可以指定别的时长：正午锚点睡 90 分钟的小睡', () => {
    const span = computeSleepDefaultSpan({ anchor: at(22, 12), durationMinutes: 90 })
    expect(span.startTime).toBe(at(22, 12))
    expect(span.endTime).toBe(at(22, 13, 30))
    expect(span.crossDay).toBe(false)
  })

  // crossDay 必须按真实日期判，而不能按「结束时刻 < 开始时刻」的钟面比较——
  // 否则 23:00 → 01:00（跨天）和 01:00 → 02:00（不跨天）会被混为一谈。
  it('crossDay 按真实日期判定：23:30 起睡 2 小时跨到次日', () => {
    const span = computeSleepDefaultSpan({ anchor: at(22, 23, 30), durationMinutes: 120 })
    expect(span.startTime).toBe(at(22, 23, 30))
    expect(span.endTime).toBe(at(23, 1, 30))
    expect(span.crossDay).toBe(true)
  })

  it('凌晨起睡不跨天：01:00 起睡 2 小时，crossDay 为 false', () => {
    const span = computeSleepDefaultSpan({ anchor: at(22, 1), durationMinutes: 120 })
    expect(span.startTime).toBe(at(22, 1))
    expect(span.endTime).toBe(at(22, 3))
    expect(span.crossDay).toBe(false)
  })
})
