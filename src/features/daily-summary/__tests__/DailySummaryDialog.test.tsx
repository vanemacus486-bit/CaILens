import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import DailySummaryDialog from '../DailySummaryDialog'
import type { DailySummaryDraft } from '@/domain/dailySummary'

const service = vi.hoisted(() => ({
  loadDailySummary: vi.fn(), loadDailySummaryEdits: vi.fn(), getDailySummaryChanges: vi.fn(),
  generateDailySummary: vi.fn(), regenerateDailySummary: vi.fn(), saveDailySummary: vi.fn(),
  saveDailySummaryEdits: vi.fn(), discardDailySummaryEdits: vi.fn(), previewDailySummaryInput: vi.fn(),
}))
vi.mock('@/services/ai/dailySummary', () => service)

const date = '2021-01-01'
const draft: DailySummaryDraft = {
  date, revision: 'original', summary: '我的一天', sources: [], generatedAt: 1, updatedAt: 1,
  sections: [{ id: 'group-1', title: '学习', items: [
    { id: 'item-1', text: '上课', sourceIds: [] },
    { id: 'item-2', text: '写作业', sourceIds: [] },
  ] }],
}

beforeEach(() => {
  vi.resetAllMocks()
  service.loadDailySummary.mockResolvedValue(draft)
  service.loadDailySummaryEdits.mockResolvedValue(null)
  service.getDailySummaryChanges.mockResolvedValue({ added: [], modified: [], removed: [] })
  service.saveDailySummaryEdits.mockResolvedValue(undefined)
  service.discardDailySummaryEdits.mockResolvedValue(undefined)
})
afterEach(cleanup)

function show() {
  const onClose = vi.fn()
  render(<DailySummaryDialog selectedDay={date} en={false} onClose={onClose} onRecall={vi.fn()} />)
  return { onClose }
}

describe('today summary dialog', () => {
  it('recovers scratch edits, changes order via buttons and flushes the latest text on close', async () => {
    service.loadDailySummaryEdits.mockResolvedValue({ ...draft, summary: '暂存概览' })
    const { onClose } = show()
    const dialog = within(await screen.findByRole('dialog'))
    const overview = await dialog.findByDisplayValue('暂存概览')
    fireEvent.click(dialog.getAllByRole('button', { name: '下移条目' })[0])
    fireEvent.change(overview, { target: { value: '新的概览' } })
    fireEvent.click(dialog.getByRole('button', { name: '关闭' }))
    await waitFor(() => expect(onClose).toHaveBeenCalledOnce())
    expect(service.saveDailySummaryEdits).toHaveBeenLastCalledWith(expect.objectContaining({
      revision: 'original', summary: '新的概览', sections: [{ ...draft.sections[0], items: [...draft.sections[0].items].reverse() }],
    }))
    expect(service.saveDailySummary).not.toHaveBeenCalled()
    expect(service.generateDailySummary).not.toHaveBeenCalled()
  })

  it('keeps the existing summary when regeneration fails or a candidate is dismissed', async () => {
    service.regenerateDailySummary.mockRejectedValueOnce(new Error('rate_limited'))
      .mockResolvedValueOnce({ ...draft, revision: 'preview', summary: '新的候选' })
    show()
    fireEvent.click(await screen.findByRole('button', { name: '重新整理' }))
    expect(await screen.findByText('已达到服务商的额度或频率限制，请稍后重试。')).toBeTruthy()
    expect(screen.getByDisplayValue('我的一天')).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: '重试' }))
    expect(await screen.findByDisplayValue('新的候选')).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: '保留当前整理' }))
    expect(await screen.findByDisplayValue('我的一天')).toBeTruthy()
    expect(service.saveDailySummary).not.toHaveBeenCalled()
  })
})
