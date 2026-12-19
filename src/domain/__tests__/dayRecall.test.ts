import { describe, expect, it } from 'vitest'
import { parseDayRecall, recallDate } from '../dayRecall'
import type { RecallItem } from '../dayRecall'
import type { CalendarEvent } from '../event'

const day = '2026-12-14'
const now = new Date(2026, 11, 15, 19, 15)
const example = '我今早大概七点起来的，起来以后跑了个步，上午写了点代码，中午吃了碗面，下午开了个会，晚上刷了会儿手机。'

function event(title: string, date: number, start: number, end: number, categoryId = 'accent'): CalendarEvent {
  const at = (minute: number) => new Date(2026, 11, date, 0, minute).getTime()
  return { id: `${title}-${date}-${start}`, title, startTime: at(start), endTime: at(end),
    color: categoryId, categoryId, createdAt: 0, updatedAt: 0 }
}

function checkTimeline(items: readonly RecallItem[], latest: number) {
  let end = 0
  for (const item of items) {
    expect(item.start).toBeGreaterThanOrEqual(end)
    expect(item.end).toBeLessThanOrEqual(latest)
    if (item.kind === 'wake') expect(item.end).toBe(item.start)
    else expect(item.end).toBeGreaterThan(item.start)
    end = item.end
  }
}

describe('recallDate', () => {
  it.each([
    ['我今天跑了步', '2026-12-15'], ['昨天写代码', '2026-12-14'], ['前天开会', '2026-12-13'],
    ['补记上周五', '2026-12-11'], ['上星期日', '2026-12-13'], ['上周一', '2026-12-07'],
    ['二〇二四年二月二十九日 跑步', '2024-02-29'], ['２０２４年２月２９号', '2024-02-29'],
    ['2024-2-29 写代码', '2024-02-29'], ['12月1日', '2026-12-01'],
    ['2026年2月29日', null], ['我今早起来', null], ['上午跑步', null],
  ])('extracts the explicit date in %s', (text, expected) => {
    expect(recallDate(text, now)).toBe(expected)
  })

  it('crosses month and year boundaries with local calendar days', () => {
    expect(recallDate('前天', new Date(2027, 0, 1, 0, 5))).toBe('2026-12-30')
    expect(recallDate('上周五', new Date(2027, 0, 3, 23, 55))).toBe('2026-12-25')
  })
})

describe('parseDayRecall', () => {
  it.each([[day, 1440], ['2026-12-15', 1155]] as const)('keeps all six items for %s with one wake', (selectedDay, latest) => {
    const result = parseDayRecall(example, selectedDay, now)
    expect(result.items.map(({ title }) => title)).toEqual(['起床', '跑步', '写代码', '吃面', '开会', '刷手机'])
    expect(result.items[0]).toEqual({ title: '起床', start: 420, end: 420, kind: 'wake', estimated: true, color: 'stone' })
    expect(result.items[3]).toMatchObject({ kind: 'meal', color: 'sand' })
    expect(result.warnings).toEqual([])
    checkTimeline(result.items, latest)
  })

  it('splits dictated periods without punctuation and ignores the introductory command', () => {
    const { items, warnings } = parseDayRecall('帮我补一下上周五 早上七点起床跑步 上午写代码中午吃饭下午两点开会晚上刷手机', day, now)
    expect(items.map(i => i.title)).toEqual(['起床', '跑步', '写代码', '吃饭', '开会', '刷手机'])
    expect(warnings).toEqual([])
    expect(parseDayRecall('上午九点到下午两点写代码', day, now).items).toMatchObject([{ start: 540, end: 840 }])
    expect(parseDayRecall('补一下昨天，上午看书', day, now).items.map(i => i.title)).toEqual(['看书'])
    expect(parseDayRecall('我上午写代码下午开会', day, now).items.map(i => i.title)).toEqual(['写代码', '开会'])
  })

  it('understands fullwidth clocks, Chinese times, portions and compound durations', () => {
    const { items, warnings } = parseDayRecall('昨天早上七点一刻起床，然后八点跑了半小时步；９：３０写代码１小时２０分钟。中午十二点吃了碗牛肉面，下午两点半到三点开会', day, now)
    expect(items.map(({ title, start, end, estimated }) => [title, start, end, estimated])).toEqual([
      ['起床', 435, 435, false], ['跑步', 480, 510, false], ['写代码', 570, 650, false],
      ['吃牛肉面', 720, 750, true], ['开会', 870, 900, false],
    ])
    expect(warnings).toEqual([])
  })

  it('keeps a wake before an unpunctuated reference to getting up', () => {
    const { items } = parseDayRecall('早上七点起来以后跑了个步，然后给虎斑猫梳毛，接着跟小李对需求', day, now)
    expect(items.map(({ title }) => title)).toEqual(['起床', '跑步', '给虎斑猫梳毛', '跟小李对需求'])
    checkTimeline(items, 1440)
  })

  it('recognizes a range around its title and keeps a quantity in an unknown activity', () => {
    const { items, warnings } = parseDayRecall('从九点写代码到十点半，然后梳理了两点意见，晚上吃晚饭一个半小时', day, now)
    expect(items.map(({ title, start, end }) => [title, start, end])).toEqual([
      ['写代码', 540, 630], ['梳理了两点意见', 630, 660], ['吃晚饭', 1140, 1230],
    ])
    expect(warnings).toEqual([])
  })

  it('carries a standalone period into the next clause and retains unknown activity text', () => {
    const { items, warnings } = parseDayRecall('下午，做木工；修老钟二十五分钟，最后整理猫的照片', day, now)
    expect(items.map(({ title }) => title)).toEqual(['做木工', '修老钟', '整理猫的照片'])
    expect(items[0].start).toBe(840)
    expect(items[1].end - items[1].start).toBe(25)
    expect(warnings).toEqual([])
  })

  it('uses the most recent active same-title history for missing time and category', () => {
    const old = event('给猫梳毛', 10, 615, 652, 'custom-cat')
    const deleted = { ...event('给猫梳毛', 13, 620, 625), deletedAt: 1 }
    const future = event('给猫梳毛', 16, 630, 639)
    const elsewhere = event('给猫梳毛', 8, 660, 690)
    const { items } = parseDayRecall('上午给猫梳毛', day, now, [old, deleted, future, elsewhere])
    expect(items).toEqual([{ title: '给猫梳毛', kind: 'activity', start: 615, end: 652, color: 'custom-cat', estimated: true }])
    const explicit = parseDayRecall('上午十点给猫梳毛半小时', day, now, [old]).items[0]
    expect(explicit).toMatchObject({ start: 600, end: 630, estimated: false })
  })

  it('avoids occupied slots and suppresses same-time duplicates while keeping later repetitions', () => {
    const occupied = [event('占位', 14, 540, 580), event('跑了个步', 14, 440, 470),
      { ...event('已删除', 14, 580, 750), deletedAt: 0 }]
    const { items, warnings } = parseDayRecall('早上七点二十跑步，上午写代码，下午又去跑步', day, now, occupied)
    expect(items.map(({ title, start }) => [title, start])).toEqual([['写代码', 580], ['跑步', 840]])
    expect(warnings).toEqual(['「跑步」已有对应记录，已跳过重复项。'])
    checkTimeline(items, 1440)
  })

  it('uses an existing overnight main sleep as the wake anchor without duplicating it', () => {
    const sleep = event('睡觉', 13, 23 * 60, 31 * 60)
    sleep.typedData = { type: 'sleep', sleepType: 'main', bedtime: sleep.startTime, wakeTime: sleep.endTime }
    const { items, warnings } = parseDayRecall('今天早上起来，起床之后跑步', day, now, [sleep])
    expect(items.map(({ title, start }) => [title, start])).toEqual([['跑步', 420]])
    expect(warnings).toEqual(['「起床」已有对应记录，已跳过重复项。'])
  })

  it('prioritizes explicit starts when earlier activities need an estimated end', () => {
    const { items, warnings } = parseDayRecall('上午写代码，九点半开会，九点四十五分吃面', day, now)
    expect(items.map(({ title, start, end }) => [title, start, end])).toEqual([
      ['写代码', 480, 570], ['开会', 570, 585], ['吃面', 585, 615],
    ])
    expect(warnings).toContain('「开会」的结束时间受已有时段限制，已缩短。')
  })

  it('reports an explicit conflict and an activity with no available slot', () => {
    const occupied = [event('占满', 14, 0, 1440)]
    const { items, warnings } = parseDayRecall('九点到十点开会，然后给虎斑猫梳毛', day, now, occupied)
    expect(items).toEqual([])
    expect(warnings).toEqual(['「开会」的明确时间与已有时段冲突，无法排入。', '「给虎斑猫梳毛」在可用时间内无法排入。'])
  })

  it('clips at midnight or now and reports future starts', () => {
    const yesterday = parseDayRecall('晚上十一点半到凌晨一点修老钟', day, now)
    expect(yesterday.items[0]).toMatchObject({ title: '修老钟', start: 1410, end: 1440, estimated: true })
    expect(yesterday.warnings[0]).toContain('日界')
    const today = parseDayRecall('19:00-20:00写代码，晚上八点刷手机', '2026-12-15', now)
    expect(today.items).toMatchObject([{ title: '写代码', start: 1140, end: 1155, estimated: true }])
    expect(today.warnings).toHaveLength(2)
    expect(today.warnings[1]).toContain('当前时间')
  })

  it('preserves an activity with invalid time and reports incomplete input', () => {
    const result = parseDayRecall('25:90修老钟，二十分钟', day, now)
    expect(result.items[0]).toMatchObject({ title: '修老钟', estimated: true })
    expect(result.warnings).toEqual(['「25:90修老钟」的时间无效，相关时间按估算处理。', '「二十分钟」缺少活动名称。'])
    expect(parseDayRecall('上午', day, now).warnings).toEqual(['「上午」缺少活动名称。'])
    expect(parseDayRecall('跑步', '2026-02-30', now).warnings).toEqual(['补记日期或当前时间无效。'])
    expect(parseDayRecall('', day, now)).toEqual({ items: [], warnings: [] })
  })
})
