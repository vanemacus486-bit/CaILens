import { beforeAll, describe, expect, it, vi } from 'vitest'
import { render, screen, fireEvent, waitFor } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import { WeekView } from '../WeekView'
import { ErrorBoundary } from '@/components/ui/ErrorBoundary'
import { useEventStore } from '@/stores/eventStore'
import type { CalendarEvent, CreateEventInput } from '@/domain/event'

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
      events: [occupied], allEvents: [occupied], isLoading: false, loadError: null,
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
