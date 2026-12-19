import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import type { CalendarEvent } from '@/domain/event'
import { useEventStore } from '@/stores/eventStore'
import { useAppSettingsStore } from '@/stores/settingsStore'
import { CancelRecurringEventsDialog } from '../CancelRecurringEventsDialog'
import { EventDetailCard } from '../EventDetailCard'

const event: CalendarEvent = {
  id: 'current', title: '数学课', startTime: new Date(2026, 6, 8, 10).getTime(),
  endTime: new Date(2026, 6, 8, 11).getTime(), categoryId: 'accent', color: 'accent', createdAt: 0, updatedAt: 0,
  recurrence: { seriesId: 'series', frequency: 'weekly', intervalWeeks: 1, weekdays: [3], weekCount: 16, occurrenceStartTime: new Date(2026, 5, 24, 10).getTime() },
}
const getSeriesFromWeek = vi.fn<(id: string) => Promise<CalendarEvent[]>>()
const cancelSeriesFromWeek = vi.fn<(id: string) => Promise<string[]>>()
const restoreEvents = vi.fn<(ids: string[]) => Promise<void>>()
const originalStore = useEventStore.getState()
const originalLanguage = useAppSettingsStore.getState().settings.language

function show() {
  const onOpenChange = vi.fn()
  const onCancelled = vi.fn()
  const view = render(<CancelRecurringEventsDialog event={event} open onOpenChange={onOpenChange} onCancelled={onCancelled} />)
  return { ...view, onOpenChange, onCancelled }
}

beforeEach(() => {
  vi.clearAllMocks()
  useAppSettingsStore.setState(s => ({ settings: { ...s.settings, language: 'zh' } }))
  useEventStore.setState({ getSeriesFromWeek, cancelSeriesFromWeek, restoreEvents })
  getSeriesFromWeek.mockResolvedValue(Array.from({ length: 24 }, (_, i) => ({ ...event, id: `e${i}` })))
  cancelSeriesFromWeek.mockResolvedValue(['current', 'future-1', 'future-2'])
  restoreEvents.mockResolvedValue(undefined)
})

afterEach(() => {
  const dismiss = screen.queryByRole('button', { name: '关闭提示' })
  if (dismiss) fireEvent.click(dismiss)
  cleanup()
  useEventStore.setState(originalStore)
  useAppSettingsStore.setState(s => ({ settings: { ...s.settings, language: originalLanguage } }))
})

describe('CancelRecurringEventsDialog', () => {
  it('详情浮层打开系列确认后可以取消，仍保留仅删除本次的入口', async () => {
    const onClose = vi.fn()
    const onDelete = vi.fn()
    render(<EventDetailCard event={event} anchorEl={document.body} onEdit={vi.fn()} onClose={onClose} onDelete={onDelete} />)
    const cancelRepeats = screen.getByRole('button', { name: '从本周起取消重复' })
    fireEvent.click(cancelRepeats)
    expect(await screen.findByRole('alertdialog')).toBeTruthy()
    await screen.findByText(/24 次事件/)
    fireEvent.click(screen.getByRole('button', { name: '保留事件' }))
    expect(screen.queryByRole('alertdialog')).toBeNull()
    await waitFor(() => expect(cancelRepeats).toHaveFocus())
    expect(onClose).not.toHaveBeenCalled()
    fireEvent.click(screen.getByTitle('删除'))
    expect(screen.getByText('仅删除本次“数学课”，可撤销。')).toBeTruthy()
    expect(onDelete).not.toHaveBeenCalled()
  })

  it('英文显示范围并等待完整异步数量后才允许确认', async () => {
    useAppSettingsStore.setState(s => ({ settings: { ...s.settings, language: 'en' } }))
    let finish!: (events: CalendarEvent[]) => void
    getSeriesFromWeek.mockImplementationOnce(() => new Promise(resolve => { finish = resolve }))
    show()
    expect(screen.getByRole('button', { name: 'Confirm cancellation' })).toBeDisabled()
    await waitFor(() => expect(getSeriesFromWeek).toHaveBeenCalledTimes(1))
    await act(async () => finish([event]))
    expect(screen.getByText(/Includes 1 events/)).toHaveTextContent('Earlier weeks stay unchanged')
    expect(screen.getByRole('button', { name: 'Confirm cancellation' })).toBeEnabled()
  })

  it('同步读取异常也展示真实错误', async () => {
    getSeriesFromWeek.mockImplementationOnce(() => { throw new Error('仓库尚未初始化') })
    show()
    expect(await screen.findByRole('alert')).toHaveTextContent('仓库尚未初始化')
  })

  it('读取完整系列数量，按原始发生日期的周一说明范围', async () => {
    show()
    expect(await screen.findByText(/24 次事件，之前周不变/)).toHaveTextContent('2026/6/22')
    expect(getSeriesFromWeek).toHaveBeenCalledWith('current')
    expect(screen.queryByText(/永久/)).toBeNull()
    expect(cancelSeriesFromWeek).not.toHaveBeenCalled()
  })

  it('确认防重入，关闭卡片后仍可按返回的全部id恢复', async () => {
    let finish!: (ids: string[]) => void
    cancelSeriesFromWeek.mockImplementationOnce(() => new Promise(resolve => { finish = resolve }))
    const { unmount, onOpenChange, onCancelled } = show()
    const confirm = await screen.findByRole('button', { name: '确认取消重复' })
    await waitFor(() => expect(confirm).toBeEnabled())
    fireEvent.click(confirm)
    fireEvent.click(confirm)
    expect(cancelSeriesFromWeek).toHaveBeenCalledTimes(1)
    await act(async () => finish(['current', 'outside-visible-week', 'future']))
    expect(onOpenChange).toHaveBeenCalledWith(false)
    expect(onCancelled).toHaveBeenCalledTimes(1)
    unmount()
    fireEvent.click(await screen.findByRole('button', { name: '恢复全部' }))
    await waitFor(() => expect(restoreEvents).toHaveBeenCalledWith(['current', 'outside-visible-week', 'future']))
    await waitFor(() => expect(screen.queryByRole('status')).toBeNull())
  })

  it('取消失败显示真实原因、保留窗口并可重试', async () => {
    cancelSeriesFromWeek.mockRejectedValueOnce(new Error('磁盘只读'))
    const { onOpenChange } = show()
    const confirm = screen.getByRole('button', { name: '确认取消重复' })
    await waitFor(() => expect(confirm).toBeEnabled())
    fireEvent.click(confirm)
    expect(await screen.findByRole('alert')).toHaveTextContent('磁盘只读')
    expect(onOpenChange).not.toHaveBeenCalled()
    expect(confirm).toBeEnabled()
  })

  it('范围读取失败禁用确认，支持重试', async () => {
    getSeriesFromWeek.mockRejectedValueOnce(new Error('读取系列失败'))
    show()
    expect(await screen.findByRole('alert')).toHaveTextContent('读取系列失败')
    expect(screen.getByRole('button', { name: '确认取消重复' })).toBeDisabled()
    fireEvent.click(screen.getByRole('button', { name: '重试' }))
    expect(await screen.findByText(/24 次事件/)).toBeTruthy()
  })

  it('整批恢复失败显示原因并允许再次恢复', async () => {
    restoreEvents.mockRejectedValueOnce(new Error('恢复写入失败'))
    const { unmount } = show()
    const confirm = screen.getByRole('button', { name: '确认取消重复' })
    await waitFor(() => expect(confirm).toBeEnabled())
    fireEvent.click(confirm)
    await screen.findByRole('button', { name: '恢复全部' })
    unmount()
    fireEvent.click(screen.getByRole('button', { name: '恢复全部' }))
    expect(await screen.findByRole('alert')).toHaveTextContent('恢复写入失败')
    fireEvent.click(screen.getByRole('button', { name: '恢复全部' }))
    await waitFor(() => expect(restoreEvents).toHaveBeenCalledTimes(2))
    await waitFor(() => expect(screen.queryByRole('status')).toBeNull())
  })
})
