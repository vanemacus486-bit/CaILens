import { act, fireEvent, render, screen } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { CalendarEvent } from '@/domain/event'
import { loadRecallEvents, saveDayRecall } from '@/stores/dayRecallStore'
import DayRecall from '../DayRecall'

vi.mock('@/stores/dayRecallStore', () => ({ loadRecallEvents: vi.fn(), saveDayRecall: vi.fn() }))

function start() {
  const close = vi.fn()
  render(<DayRecall anchor="2020-10-05" selectedDay="2020-10-07" month={false} en={false} onClose={close} />)
  expect(screen.getByLabelText('补记日期')).toHaveValue('2020-10-07')
  const story = screen.getByLabelText('当天经历')
  fireEvent.change(story, { target: { value: '早上七点起床，上午写代码' } })
  fireEvent.compositionStart(story)
  fireEvent.keyDown(story, { key: 'Enter', keyCode: 229 })
  expect(loadRecallEvents).not.toHaveBeenCalled()
  fireEvent.compositionEnd(story)
  fireEvent.keyDown(story, { key: 'Enter' })
  return close
}

beforeEach(() => vi.resetAllMocks())

describe('DayRecall', () => {
  it('allows edits before history arrives and preserves them when a conflict arrives', async () => {
    let finish!: (rows: CalendarEvent[]) => void
    vi.mocked(loadRecallEvents).mockReturnValueOnce(new Promise(resolve => { finish = resolve }))
    start()
    const code = await screen.findByRole('button', { name: /写代码/ }, { timeout: 4000 })
    fireEvent.keyDown(code, { key: 'ArrowDown' })
    expect(code).toHaveAccessibleName('写代码 09:05–10:35')
    const old = { id: 'saved', title: '会议', startTime: +new Date(2020, 9, 7, 9), endTime: +new Date(2020, 9, 7, 10),
      categoryId: 'sage', color: 'sage', createdAt: 0, updatedAt: 0 }
    await act(async () => finish([old]))
    expect(screen.getByText('会议')).toBeVisible()
    expect(screen.getByRole('button', { name: '重新核对并生成' })).toBeEnabled()
    expect(screen.getByRole('button', { name: /写代码/ })).toHaveAccessibleName('写代码 09:05–10:35')
    expect(saveDayRecall).not.toHaveBeenCalled()
  })

  it('keeps a failed draft for retry and commits once after explicit confirmation', async () => {
    vi.mocked(loadRecallEvents).mockResolvedValue([])
    vi.mocked(saveDayRecall).mockRejectedValueOnce(new Error('保存失败')).mockResolvedValueOnce(async () => {})
    const close = start()
    const save = await screen.findByRole('button', { name: '确认补记' })
    expect(saveDayRecall).not.toHaveBeenCalled()
    fireEvent.click(save)
    expect(await screen.findByRole('alert')).toHaveTextContent('保存失败')
    expect(close).not.toHaveBeenCalled()
    await act(async () => { fireEvent.click(save); fireEvent.click(save) })
    expect(saveDayRecall).toHaveBeenCalledTimes(2)
    expect(close).toHaveBeenCalledExactlyOnceWith('2020-10-07')
  })
})
