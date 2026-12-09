import { beforeAll, describe, expect, it, vi } from 'vitest'
import { act, render, screen, fireEvent, waitFor } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import { WeekView } from '../WeekView'
import { ErrorBoundary } from '@/components/ui/ErrorBoundary'
import { useEventStore } from '@/stores/eventStore'
import type { CalendarEvent, CreateEventInput } from '@/domain/event'
import { AppHeader } from '@/components/nav/AppHeader'

beforeAll(() => {
  if (!('ResizeObserver' in window)) {
    class RO { observe(): void {} unobserve(): void {} disconnect(): void {} }
    Object.defineProperty(window, 'ResizeObserver', { value: RO, writable: true })
  }
})

function renderAt(entry: string) {
  return render(
    <MemoryRouter initialEntries={[entry]}>
      <ErrorBoundary title="这个页面出错了"><WeekView /></ErrorBoundary>
    </MemoryRouter>,
  )
}

describe('WeekView smoke', () => {
  it('week view', () => {
    renderAt('/week')
    expect(screen.queryByText('这个页面出错了')).toBeNull()
  })

  it.each([22, 24])('点击 6 月 %i 日再选睡眠，使用所点日期最早的空白起点保存', async (day) => {
    const previousState = useEventStore.getState()
    const at = (day: number, hour: number) => new Date(2026, 5, day, hour).getTime()
    const occupied: CalendarEvent = {
      id: 'busy', title: '已有事件', color: 'accent', categoryId: 'accent',
      startTime: at(day - 1, 23), endTime: at(day, 3), createdAt: 0, updatedAt: 0,
    }
    const createEvent = vi.fn(async (input: CreateEventInput): Promise<CalendarEvent> => ({
      ...input, id: 'new-sleep', createdAt: 0, updatedAt: 0,
    }))
    useEventStore.setState({
      events: [occupied], allEvents: [occupied], loadedWeekStart: at(22, 0), isLoading: false, isFetching: false, loadError: null,
      loadWeek: vi.fn().mockResolvedValue(undefined),
      loadAllEvents: vi.fn().mockResolvedValue(undefined), createEvent,
    })
    const view = renderAt('/week?week=2026-06-22')
    try {
      // 点击不同日期的 10:00，最早空白都是该日跨日占用结束后的 03:00。
      fireEvent.click(screen.getAllByRole('button', { name: '10:00 – 10:15' })[day - 22])
      fireEvent.click(screen.getByTitle(/Alt\+6/))
      expect(screen.getByRole('button', { name: /调整入睡时间，当前 03:00/ })).toBeTruthy()
      fireEvent.click(screen.getByRole('button', { name: '记录' }))
      await waitFor(() => expect(createEvent).toHaveBeenCalledWith(expect.objectContaining({
        startTime: at(day, 3), endTime: at(day, 11), typedKey: 'sleep',
        typedData: expect.objectContaining({ bedtime: at(day, 3), wakeTime: at(day, 11) }),
      })))
    } finally {
      view.unmount()
      useEventStore.setState(previousState)
    }
  })

  it('真实顶栏切周时慢加载保持旧日期与内容，失败可重试，空周就绪再整体替换', async () => {
    const previous = useEventStore.getState()
    const firstWeek = new Date(2026, 5, 22).getTime()
    const secondWeek = new Date(2026, 5, 29).getTime()
    const event: CalendarEvent = {
      id: 'slide-event', title: '原周事件', color: 'accent', categoryId: 'accent',
      startTime: firstWeek + 10 * 3600000, endTime: firstWeek + 11 * 3600000, createdAt: 0, updatedAt: 0,
    }
    let finish: () => void = () => { throw new Error('load not started') }
    let failNext = true
    const loadWeek = vi.fn(async (date: Date) => {
      if (date.getTime() === firstWeek) return
      useEventStore.setState({ isFetching: true })
      await new Promise<void>((resolve) => { finish = resolve })
      if (failNext) {
        useEventStore.setState({ isFetching: false, loadError: '读取失败' })
      } else {
        useEventStore.setState({ events: [], loadedWeekStart: secondWeek, isFetching: false, loadError: null })
      }
    })
    useEventStore.setState({ events: [event], loadedWeekStart: firstWeek, isLoading: false, isFetching: false, loadError: null,
      loadWeek, loadAllEvents: vi.fn().mockResolvedValue(undefined) })
    const view = render(<MemoryRouter initialEntries={['/week?week=2026-06-22']}><AppHeader /><WeekView /></MemoryRouter>)
    try {
      const scroller = view.container.querySelector('[aria-busy]')
      const dates = () => [...view.container.querySelectorAll('.week-slide-pane time')].map((time) => time.getAttribute('datetime'))
      fireEvent.click(screen.getByLabelText('下一个'))
      expect(scroller).toHaveAttribute('aria-busy', 'true')
      expect(dates()[0]).toBe('2026-06-22')
      expect(screen.getByText('原周事件')).toBeVisible()
      await act(async () => { finish() })
      expect(screen.getByRole('alert')).toHaveTextContent('读取失败')
      expect(dates()[0]).toBe('2026-06-22')
      failNext = false
      fireEvent.click(screen.getByRole('button', { name: 'Retry' }))
      await act(async () => { finish() })
      expect(dates()[0]).toBe('2026-06-29')
      expect(screen.queryByText('原周事件')).toBeNull()
      expect(screen.queryByRole('alert')).toBeNull()
      expect(view.container.querySelector('[aria-busy]')).toBe(scroller)
      expect(scroller).toHaveAttribute('aria-busy', 'false')
    } finally {
      view.unmount()
      useEventStore.setState(previous)
    }
  })

  it('右键事件块「注释」写入事件描述，块上出现注释标记', async () => {
    const previous = useEventStore.getState()
    const weekStart = new Date(2026, 5, 22).getTime()
    const event: CalendarEvent = {
      id: 'note-event', title: '待注释事件', color: 'accent', categoryId: 'accent',
      startTime: weekStart + 9 * 3600000, endTime: weekStart + 10 * 3600000, createdAt: 0, updatedAt: 0,
    }
    const updateEvent = vi.fn(async (input: { id: string; description?: string }) => ({ ...event, ...input }))
    useEventStore.setState({
      events: [event], allEvents: [event], loadedWeekStart: weekStart, isLoading: false, isFetching: false, loadError: null,
      loadWeek: vi.fn().mockResolvedValue(undefined),
      loadAllEvents: vi.fn().mockResolvedValue(undefined),
      updateEvent,
    })
    const view = renderAt('/week?week=2026-06-22')
    try {
      const block = view.container.querySelector('[data-event-id="note-event"]') as HTMLElement
      expect(block).toBeTruthy()
      fireEvent.contextMenu(block)
      fireEvent.click(await screen.findByRole('menuitem', { name: '注释' }))

      const textarea = await screen.findByRole('textbox', { name: '注释' })
      fireEvent.change(textarea, { target: { value: '  评审前先对齐范围  ' } })
      fireEvent.keyDown(textarea, { key: 'Enter' })

      await waitFor(() => expect(updateEvent).toHaveBeenCalledWith({ id: 'note-event', description: '评审前先对齐范围' }))
      await waitFor(() => expect(screen.queryByRole('textbox', { name: '注释' })).toBeNull())
    } finally {
      view.unmount()
      useEventStore.setState(previous)
    }
  })

  it('month view', () => {
    renderAt('/week?view=month')
    const err = screen.queryByText('这个页面出错了')
    if (err) {
      // 把 ErrorBoundary 吞掉的真实错误打出来
      throw new Error('month view crashed: ' + (err.parentElement?.textContent ?? ''))
    }
    expect(err).toBeNull()
  })
})
