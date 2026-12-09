import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { MemoryRouter, useLocation, useNavigate } from 'react-router-dom'
import { StatsDateLog } from '../StatsDateLog'
import { useEventStore } from '@/stores/eventStore'
import type { CalendarEvent } from '@/domain/event'

function Controls() {
  const location = useLocation()
  const navigate = useNavigate()
  return <><output>{location.pathname}{location.search}</output>
    <button onClick={() => navigate('/stats/log?date=2026-11-25')}>同周日期</button>
    <button onClick={() => navigate('/stats/log?date=2026-12-01')}>跨周日期</button></>
}
const scroll = vi.fn()
const originalQuery = useEventStore.getState().queryRange
const query = vi.fn<typeof originalQuery>()
const event: CalendarEvent = { id: 'exact-event', title: '跨夜记录', color: 'accent', categoryId: 'accent',
  startTime: new Date(2026, 10, 22, 23).getTime(), endTime: new Date(2026, 10, 23, 1).getTime(), createdAt: 0, updatedAt: 0 }
function mount() {
  return render(<MemoryRouter initialEntries={['/stats/log?date=2026-11-23']}><Controls /><StatsDateLog /></MemoryRouter>)
}
beforeEach(() => {
  scroll.mockClear()
  Element.prototype.scrollIntoView = scroll
  query.mockReset().mockResolvedValue([event, { ...event, id: 'deleted', title: '已删除', deletedAt: 1 }])
  useEventStore.setState({ queryRange: query })
})
afterEach(() => { cleanup(); useEventStore.setState({ queryRange: originalQuery }) })

describe('StatsDateLog', () => {
  it('loads the requested week, focuses and scrolls to the day; only an event link carries openEvent', async () => {
    mount()
    const day = await screen.findByRole('region', { name: '2026-11-23 日志' })
    await waitFor(() => expect(day).toHaveFocus())
    expect(day).toHaveAttribute('data-highlighted', 'true')
    expect(scroll).toHaveBeenCalledWith({ block: 'center', behavior: 'auto' })
    expect(query).toHaveBeenCalledWith(new Date(2026, 10, 23).getTime(), new Date(2026, 10, 30).getTime())
    expect(within(day).getByRole('link', { name: /跨夜记录/ })).toHaveAttribute('href', '/week?week=2026-11-16&view=week&openEvent=exact-event')
    expect(screen.queryByText(/已删除/)).not.toBeInTheDocument()
    expect(screen.getByRole('link', { name: '在日历中查看' }).getAttribute('href')).not.toContain('openEvent')
  })
  it('reacts to URL changes within the same week without refetching, and supports keyboard date stepping', async () => {
    mount()
    await screen.findByRole('region', { name: '2026-11-23 日志' })
    fireEvent.click(screen.getByRole('button', { name: '同周日期' }))
    expect(screen.getByRole('region', { name: '2026-11-25 日志' })).toHaveFocus()
    expect(screen.getByRole('region', { name: '2026-11-23 日志' })).toHaveAttribute('data-highlighted', 'false')
    expect(query).toHaveBeenCalledTimes(1)
    const next = screen.getByRole('button', { name: '后一天' })
    next.focus()
    await userEvent.keyboard('{Enter}')
    expect(screen.getByRole('region', { name: '2026-11-26 日志' })).toHaveFocus()
    expect(screen.getByRole('status')).toHaveTextContent('/stats/log?date=2026-11-26')
  })
  it('does not display stale events while a different week loads', async () => {
    mount()
    await screen.findByRole('region', { name: '2026-11-23 日志' })
    let resolve!: (events: CalendarEvent[]) => void
    query.mockImplementationOnce(() => new Promise((done) => { resolve = done }))
    fireEvent.click(screen.getByRole('button', { name: '跨周日期' }))
    expect(screen.queryByText(/跨夜记录/)).not.toBeInTheDocument()
    expect(screen.getByText('正在加载日志…')).toBeInTheDocument()
    await act(async () => resolve([]))
    expect(screen.getByRole('region', { name: '2026-12-01 日志' })).toHaveFocus()
  })
  it('ignores a slow response after the URL has moved to another week', async () => {
    let resolveOld!: (events: CalendarEvent[]) => void
    query.mockImplementationOnce(() => new Promise((done) => { resolveOld = done }))
    mount()
    fireEvent.click(screen.getByRole('button', { name: '跨周日期' }))
    const target = await screen.findByRole('region', { name: '2026-12-01 日志' })
    await act(async () => resolveOld([event]))
    expect(target).toHaveFocus()
    expect(screen.queryByText(/跨夜记录/)).not.toBeInTheDocument()
    expect(screen.queryByRole('region', { name: '2026-11-23 日志' })).not.toBeInTheDocument()
  })
  it('shows load errors and retries', async () => {
    query.mockRejectedValueOnce(new Error('read failed'))
    mount()
    expect(await screen.findByRole('alert')).toHaveTextContent('read failed')
    fireEvent.click(screen.getByRole('button', { name: '重试' }))
    expect(await screen.findByRole('region', { name: '2026-11-23 日志' })).toBeInTheDocument()
    expect(query).toHaveBeenCalledTimes(2)
  })
})
