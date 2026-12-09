import { useState } from 'react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react'
import type { CalendarEvent, MealOrder } from '@/domain/event'
import { DietView } from '../DietView'
import { dietFrequencyRows, dietReviewDays, dietReviewRange, dietTimelineLayout } from '../dietReviewModel'

const anchor = new Date(2026, 10, 9)
function meal(id: string, day: number, time: string, title = '鸡蛋', order: MealOrder = 'breakfast'): CalendarEvent {
  const [hour, minute] = time.split(':').map(Number)
  const startTime = new Date(2026, 10, day, hour, minute).getTime()
  return {
    id, title, startTime, endTime: startTime + 20 * 60000,
    color: 'sand', categoryId: 'sand', createdAt: startTime, updatedAt: startTime,
    typedKey: 'meal', typedData: { type: 'meal', mealOrder: order, source: 'home', foodTags: ['protein'] },
  }
}
function Harness({ events = [] }: { events?: CalendarEvent[] }) {
  const [mode, setMode] = useState<'timeline' | 'frequency'>('timeline')
  const [date, setDate] = useState(anchor)
  return <DietView rangeEvents={events} anchorDate={date} mode={mode} onModeChange={setMode} onAnchorChange={setDate} />
}
afterEach(cleanup)

describe('diet review data and layout', () => {
  it('uses an exclusive next-Monday boundary and filters soft-deleted records', () => {
    const deleted = { ...meal('deleted', 10, '12:00'), deletedAt: 1 }
    const days = dietReviewDays([meal('sunday', 15, '23:59'), meal('next', 16, '00:00'), deleted], anchor, 'week')
    expect(days).toHaveLength(7)
    expect(days.flatMap((day) => day.meals).map((event) => event.eventId)).toEqual(['sunday'])
  })

  it('counts repeated titles and all records on the same day without splitting titles', () => {
    const days = dietReviewDays([meal('a', 9, '08:00'), meal('b', 9, '12:00', '鸡蛋', 'lunch'), meal('c', 10, '08:00', '鸡蛋、豆浆')], anchor, 'week')
    const rows = dietFrequencyRows(days, 'week').rows
    expect(rows).toHaveLength(2)
    expect(rows[0].title).toBe('鸡蛋')
    expect(rows[0].total).toBe(2)
    expect(rows[0].cells[0].map((event) => event.mealOrder)).toEqual(['breakfast', 'lunch'])
  })

  it('keeps an actual month anchor near a week boundary', () => {
    const { start, end } = dietReviewRange(new Date(2026, 10, 1), 'month')
    expect(start.getMonth()).toBe(10)
    expect(start.getDate()).toBe(1)
    expect(end.getMonth()).toBe(11)
    const month = dietFrequencyRows(dietReviewDays([meal('last', 30, '12:00')], start, 'month'), 'month')
    expect(month.columns).toHaveLength(6)
    expect(month.columns[0].start.getDate()).toBe(1)
    expect(month.columns[5].end.getDate()).toBe(30)
    expect(month.rows[0].cells[5]).toHaveLength(1)
  })

  it('keeps midnight, same-time, close and late records visible without overlaps', () => {
    const events = [meal('early', 9, '00:05'), meal('a', 9, '12:00'), meal('b', 9, '12:00'), meal('c', 9, '12:01'), meal('late', 9, '23:59')]
    const layout = dietTimelineLayout(dietReviewDays(events, anchor, 'week'))
    expect(layout.startHour).toBe(0)
    expect(layout.columns[0]).toHaveLength(5)
    layout.columns[0].forEach((card, index, cards) => {
      expect(card.top + layout.cardHeight).toBeLessThanOrEqual(layout.height)
      if (index > 0) expect(card.top).toBeGreaterThanOrEqual(cards[index - 1].top + layout.cardHeight)
    })
    expect(layout.columns[0][2].top).toBeGreaterThan(layout.columns[0][2].actualTop)
  })

  it('uses calendar days for DST weeks and year boundaries', () => {
    const dst = dietReviewDays([], new Date(2026, 2, 8), 'week')
    expect(dst.map((day) => day.date.getDate())).toEqual([2, 3, 4, 5, 6, 7, 8])
    const year = dietReviewDays([], new Date(2027, 0, 1), 'week')
    expect(year[0].key).toBe('2026-12-28')
    expect(year[6].key).toBe('2027-01-03')
  })
})

describe('DietView', () => {
  it('renders a complete empty week and a truthful empty frequency state', () => {
    const { container } = render(<Harness />)
    expect(container.querySelectorAll('.diet-day-head')).toHaveLength(7)
    expect(container.querySelector('.diet-detail')).toBeNull()
    fireEvent.click(screen.getByRole('button', { name: '展开当天详情' }))
    expect(container.querySelector('.diet-detail')).toHaveTextContent('未记录不等于没有吃饭')
    fireEvent.click(screen.getByRole('tab', { name: '食物次数' }))
    expect(screen.getByText('这段时间，还没有饮食记录')).toBeVisible()
  })

  it('keeps chart details while removing the summary overview', () => {
    const title = '番茄牛腩、杂粮饭和清炒青菜'.repeat(8)
    const { container } = render(<Harness events={[meal('one', 9, '08:00'), meal('two', 10, '12:00', title, 'lunch')]} />)
    expect(screen.queryByRole('region', { name: '饮食记录概览' })).not.toBeInTheDocument()
    expect(container.querySelector('.stats-metric-bar')).toBeNull()
    const card = screen.getByRole('button', { name: `11月10日 12:00 午餐：${title}` })
    card.focus()
    fireEvent.click(card)
    expect(screen.getByRole('complementary', { name: '当天饮食详情' })).toHaveTextContent(title)
    expect(screen.getByRole('complementary', { name: '当天饮食详情' })).toHaveTextContent('自做')
    expect(container.querySelector('.diet-detail-item.is-focused')).toHaveTextContent(title)
    expect(document.activeElement?.tagName).not.toBe('BODY')
  })

  it('can close/reopen details and select an unrecorded day', () => {
    render(<Harness events={[meal('one', 9, '08:00')]} />)
    fireEvent.click(screen.getByRole('button', { name: '展开当天详情' }))
    fireEvent.click(screen.getByRole('button', { name: '关闭当天详情' }))
    expect(screen.queryByRole('complementary', { name: '当天饮食详情' })).not.toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: '展开当天详情' }))
    fireEvent.click(screen.getByRole('button', { name: '11月10日，0餐' }))
    expect(screen.getByRole('complementary', { name: '当天饮食详情' })).toHaveTextContent('暂无饮食记录')
  })

  it('keeps same-day frequency dots and totals consistent', () => {
    const { container } = render(<Harness events={[meal('one', 9, '08:00'), meal('two', 9, '12:00', '鸡蛋', 'lunch')]} />)
    fireEvent.click(screen.getByRole('tab', { name: '食物次数' }))
    const table = screen.getByRole('table', { name: '本周食物出现次数' })
    expect(within(table).getAllByRole('img')).toHaveLength(2)
    expect(container.querySelector('.diet-frequency-total b')).toHaveTextContent('2')
    fireEvent.change(screen.getByRole('combobox', { name: '食物排序' }), { target: { value: 'name' } })
    expect(within(table).getAllByRole('img')).toHaveLength(2)
  })

  it('steps through weeks and months with matching overview and dates', () => {
    render(<Harness events={[meal('one', 9, '08:00')]} />)
    fireEvent.click(screen.getByRole('button', { name: '下一周' }))
    expect(screen.queryByRole('button', { name: /08:00 早餐：鸡蛋/ })).not.toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: '上一周' }))
    expect(screen.getByRole('button', { name: /08:00 早餐：鸡蛋/ })).toBeVisible()
    fireEvent.click(screen.getByRole('tab', { name: '食物次数' }))
    fireEvent.click(screen.getByRole('tab', { name: '月' }))
    expect(screen.getByText('2026 年 11 月')).toBeVisible()
    expect(screen.getByRole('table', { name: '本月食物出现次数' })).toBeVisible()
    fireEvent.click(screen.getByRole('button', { name: '下一月' }))
    expect(screen.getByText('2026 年 12 月')).toBeVisible()
    expect(screen.getByText('这段时间，还没有饮食记录')).toBeVisible()
  })

  it('supports arrow-key navigation for both tab groups', () => {
    render(<Harness />)
    const timeline = screen.getByRole('tab', { name: '时间线' })
    timeline.focus()
    fireEvent.keyDown(timeline, { key: 'ArrowRight' })
    expect(screen.getByRole('tab', { name: '食物次数' })).toHaveAttribute('aria-selected', 'true')
    expect(screen.getByRole('tab', { name: '食物次数' })).toHaveFocus()
    const week = screen.getByRole('tab', { name: '周' })
    week.focus()
    fireEvent.keyDown(week, { key: 'End' })
    expect(screen.getByRole('tab', { name: '月' })).toHaveAttribute('aria-selected', 'true')
  })

  it('reports date changes through the host callback', () => {
    const onDate = vi.fn()
    render(<DietView rangeEvents={[]} anchorDate={anchor} mode="timeline" onModeChange={() => {}} onAnchorChange={onDate} />)
    fireEvent.click(screen.getByRole('button', { name: '下一周' }))
    expect(onDate).toHaveBeenCalledWith(new Date(2026, 10, 16))
  })
})
