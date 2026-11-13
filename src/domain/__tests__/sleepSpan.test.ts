import { describe, it, expect } from 'vitest'
import { computeSleepDefaultSpan, SLEEP_DEFAULT_SPAN_MIN } from '../sleepSpan'

const at = (d: number, h: number, m = 0) => new Date(2026, 5, d, h, m).getTime()
const busy = (startTime: number, endTime: number, deletedAt?: number) => ({ startTime, endTime, deletedAt })

// 起点规则只看点击的本地日期，不看点击在当天的哪个时刻。
describe('computeSleepDefaultSpan', () => {
  it('默认时长是 8 小时', () => {
    expect(SLEEP_DEFAULT_SPAN_MIN).toBe(8 * 60)
  })

  it.each([2, 10, 22])('空白日点击 %i:00，都从当天 00:00 开始', (hour) => {
    expect(computeSleepDefaultSpan({ anchor: at(22, hour) })).toEqual({
      startTime: at(22, 0), endTime: at(22, 8), crossDay: false,
    })
  })

  it('按时间顺序合并跨日、重叠和首尾相接的占用，选择第一个空白起点', () => {
    expect(computeSleepDefaultSpan({
      anchor: at(22, 15),
      events: [
        busy(at(22, 2), at(22, 3, 30)),
        busy(at(22, 1), at(22, 2, 30)),
        busy(at(21, 23), at(22, 1)),
        busy(at(22, 10), at(22, 11)),
      ],
    })).toEqual({ startTime: at(22, 3, 30), endTime: at(22, 11, 30), crossDay: false })
  })

  it('选择最早的空白，即使这段空白不足 8 小时，也不跳到后面的长空白', () => {
    expect(computeSleepDefaultSpan({
      anchor: at(22, 22),
      events: [busy(at(22, 0), at(22, 1)), busy(at(22, 2), at(22, 3))],
    })).toEqual({ startTime: at(22, 1), endTime: at(22, 9), crossDay: false })
  })

  it('忽略已删除事件、无效区间和不占用当天的事件', () => {
    expect(computeSleepDefaultSpan({
      anchor: at(22, 10),
      events: [
        busy(at(21, 20), at(22, 0)),
        busy(at(22, 0), at(22, 8), 1),
        busy(at(22, 0), at(22, 0)),
        busy(at(22, 0), at(21, 23)),
        busy(at(22, 0), NaN),
        busy(at(23, 0), at(23, 8)),
      ],
    })).toEqual({ startTime: at(22, 0), endTime: at(22, 8), crossDay: false })
  })

  it('白天一直被占用时，从当天最后的空白开始，允许跨到次日', () => {
    expect(computeSleepDefaultSpan({
      anchor: at(22, 23), events: [busy(at(22, 0), at(22, 22))],
    })).toEqual({ startTime: at(22, 22), endTime: at(23, 6), crossDay: true })
  })

  it('整天被占用时返回 null，不移到另一天或使用已占用的点击时刻', () => {
    expect(computeSleepDefaultSpan({
      anchor: at(22, 10), events: [busy(at(21, 23), at(23, 1))],
    })).toBeNull()
  })

  it('可以指定别的时长', () => {
    expect(computeSleepDefaultSpan({ anchor: at(22, 12), durationMinutes: 90 })).toEqual({
      startTime: at(22, 0), endTime: at(22, 1, 30), crossDay: false,
    })
  })

  it('快速记录仍以醒来时刻往前补记，不受当天占用影响', () => {
    expect(computeSleepDefaultSpan({
      anchor: at(23, 7), anchorRole: 'end', events: [busy(at(22, 0), at(24, 0))],
    })).toEqual({ startTime: at(22, 23), endTime: at(23, 7), crossDay: true })
  })

  it('醒来锚点在下午时不跨天', () => {
    expect(computeSleepDefaultSpan({ anchor: at(22, 15), anchorRole: 'end' })).toEqual({
      startTime: at(22, 7), endTime: at(22, 15), crossDay: false,
    })
  })
})
