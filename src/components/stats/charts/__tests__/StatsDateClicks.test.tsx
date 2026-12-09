import React from 'react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { DEFAULT_CATEGORIES } from '@/domain/category'
import { formatISODate } from '@/domain/time'
import type { Bucket } from '@/hooks/useStatsAggregation'

const chartClick = vi.hoisted(() => ({ current: undefined as undefined | ((state: { activeTooltipIndex: string | null }) => void) }))

vi.mock('recharts', async (importOriginal) => {
  const actual = await importOriginal<typeof import('recharts')>()
  return { ...actual,
    ComposedChart: (props: React.ComponentProps<typeof actual.ComposedChart>) => {
      chartClick.current = props.onClick ? (state) => props.onClick?.({
        ...state, isTooltipActive: true, activeIndex: state.activeTooltipIndex,
        activeLabel: undefined, activeDataKey: undefined, activeCoordinate: undefined,
      }, {} as React.MouseEvent<SVGGraphicsElement>) : undefined
      return <actual.ComposedChart {...props} />
    },
    ResponsiveContainer: ({ children }: { children: React.ReactElement<{ width?: number; height?: number }> }) =>
      React.cloneElement(children, { width: 800, height: 360 }),
  }
})
import { CategoryTrendChart } from '../CategoryTrendChart'
import { YearHeatmap } from '../YearHeatmap'
afterEach(cleanup)

const bucket: Bucket = { start: new Date(2025, 11, 29), end: new Date(2026, 0, 5),
  total: 2, byCategory: { accent: 2, sage: 0, sand: 0, sky: 0, rose: 0, stone: 0 }, byHourSlot: [] }

describe('statistics date clicks', () => {
  it.each(['day', 'week', 'month'] as const)('maps the %s chart click index to its actual bucket date', (periodType) => {
    const onDateSelect = vi.fn()
    render(<CategoryTrendChart history={[bucket]} categories={[...DEFAULT_CATEGORIES]}
      selected={['accent']} periodType={periodType} maturity={{ daysRecorded: 10, consecutiveDays: 10, maturityLevel: 'warming' }} onDateSelect={onDateSelect} />)
    act(() => chartClick.current?.({ activeTooltipIndex: '0' }))
    expect(onDateSelect).toHaveBeenCalledWith(bucket.start)
    act(() => chartClick.current?.({ activeTooltipIndex: null }))
    act(() => chartClick.current?.({ activeTooltipIndex: '' }))
    act(() => chartClick.current?.({ activeTooltipIndex: '99' }))
    expect(onDateSelect).toHaveBeenCalledTimes(1)
  })
  it('offers a native keyboard route for every trend bucket', async () => {
    const onDateSelect = vi.fn()
    render(<CategoryTrendChart history={[bucket]} categories={[...DEFAULT_CATEGORIES]}
      selected={['accent']} periodType="week" maturity={{ daysRecorded: 10, consecutiveDays: 10, maturityLevel: 'warming' }} onDateSelect={onDateSelect} />)
    expect(screen.queryByText('分类排行')).not.toBeInTheDocument()
    expect(screen.queryByText('预算达成')).not.toBeInTheDocument()
    screen.getByRole('button', { name: '2025-12-29 起' }).focus()
    await userEvent.keyboard(' ')
    expect(onDateSelect).toHaveBeenCalledWith(bucket.start)
  })
  it('heatmap mouse and keyboard open the exact local date; future days cannot navigate', async () => {
    const onDateSelect = vi.fn()
    render(<YearHeatmap rangeEvents={[]} categories={[...DEFAULT_CATEGORIES]} language="zh"
      now={new Date(2026, 0, 15, 12).getTime()} anchorYear={2026} selectedId="accent"
      onCategoryChange={vi.fn()} viewMode="year" onViewModeChange={vi.fn()} onDateSelect={onDateSelect} />)
    const day = screen.getByRole('button', { name: '2026-01-14 0.0h' })
    fireEvent.click(day)
    expect(formatISODate(onDateSelect.mock.calls[0][0])).toBe('2026-01-14')
    act(() => day.focus())
    await userEvent.keyboard('{Enter}')
    expect(onDateSelect).toHaveBeenCalledTimes(2)
    expect(screen.getByRole('button', { name: '2026-01-16 0.0h' })).toBeDisabled()
    fireEvent.click(screen.getByRole('button', { name: '2026-01-16 0.0h' }))
    expect(onDateSelect).toHaveBeenCalledTimes(2)
  })
})
