import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { CailensDB } from '@/data/db'
import { IndexedDBAdapter } from '@/data/adapters/IndexedDBAdapter'
import { initRepositories } from '@/data/getRepositories'
import { useCategoryStore } from '@/stores/categoryStore'
import { SettingsCategories } from '../SettingsCategories'

let db: CailensDB
beforeEach(async () => {
  db = new CailensDB(`category-ui-${crypto.randomUUID()}`)
  initRepositories(new IndexedDBAdapter(db))
  await useCategoryStore.getState().loadCategories()
})
afterEach(async () => { cleanup(); vi.restoreAllMocks(); await db.delete() })

it('adds a colored category, saves a preset and applies the default without losing the saved preset', async () => {
  render(<SettingsCategories />)
  fireEvent.change(screen.getByLabelText('新分类名称'), { target: { value: '写作' } })
  fireEvent.click(screen.getByRole('button', { name: '添加分类' }))
  await waitFor(() => expect(screen.getByLabelText('分类名称：写作')).toBeTruthy())
  fireEvent.change(screen.getByLabelText('预设名称'), { target: { value: '工作周' } })
  fireEvent.click(screen.getByRole('button', { name: '保存当前方案' }))
  await waitFor(() => expect(screen.getByRole('option', { name: '工作周（7 类）' })).toBeTruthy())
  fireEvent.change(screen.getByLabelText('分类预设'), { target: { value: 'builtin-default' } })
  fireEvent.click(screen.getByRole('button', { name: '应用预设' }))
  fireEvent.click(screen.getByRole('button', { name: '确认' }))
  await waitFor(() => expect(screen.queryByLabelText('分类名称：写作')).toBeNull())
  expect(useCategoryStore.getState().presets.find((p) => p.name === '工作周')?.categories).toHaveLength(7)
})
it('offers 18 preset colors per picker and custom color inputs', () => {
  render(<SettingsCategories />)
  expect(screen.getAllByRole('button', { name: '颜色 18' })).toHaveLength(7)
  expect(screen.getAllByLabelText('自定义颜色')).toHaveLength(7)
})
it('requires confirmation before deleting and protects typed record categories', async () => {
  render(<SettingsCategories />)
  const buttons = screen.getAllByRole('button', { name: '删除分类' })
  expect(buttons[2]).toBeDisabled()
  expect(buttons[5]).toBeDisabled()
  fireEvent.click(buttons[0])
  fireEvent.click(screen.getByRole('button', { name: '取消' }))
  expect(screen.getByLabelText('分类名称：主要矛盾')).toBeTruthy()
  fireEvent.click(buttons[0])
  fireEvent.click(screen.getByRole('button', { name: '确认' }))
  await waitFor(() => expect(screen.queryByLabelText('分类名称：主要矛盾')).toBeNull())
})
it('shows write failures and keeps the user input for retry', async () => {
  const original = useCategoryStore.getState().addCategory
  useCategoryStore.setState({ addCategory: vi.fn().mockRejectedValue(new Error('磁盘写入失败')) })
  try {
    render(<SettingsCategories />)
    fireEvent.change(screen.getByLabelText('新分类名称'), { target: { value: '写作' } })
    fireEvent.click(screen.getByRole('button', { name: '添加分类' }))
    await waitFor(() => expect(screen.getByRole('status')).toHaveTextContent('磁盘写入失败'))
    expect(screen.getByLabelText('新分类名称')).toHaveValue('写作')
    expect(screen.getByRole('button', { name: '添加分类' })).not.toBeDisabled()
  } finally { act(() => { useCategoryStore.setState({ addCategory: original }) }) }
})
