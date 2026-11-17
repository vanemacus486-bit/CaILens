import { describe, it, expect, beforeEach, vi } from 'vitest'
import { render, screen, waitFor } from '@testing-library/react'
import { DEFAULT_CATEGORIES } from '@/domain/category'
import { useCategoryStore } from '@/stores/categoryStore'
import { cleanupTypedEventKeywords } from '@/use-cases/cleanupTypedEventKeywords'
import { SettingsCategoriesPage } from '../SettingsCategoriesPage'

/**
 * 「分类」页的信息结构断言。
 *
 * 这里要守住的是两种归类方式的边界：饮食 / 卫生 / 睡眠是**按类型记录**，
 * 独立成组并写明归属；它们不是关键词分类，不该混进庶务的关键词管理里。
 *
 * 清理用例通过 mock 隔离：本测试只关心页面结构，不拉起事件仓库。
 */

vi.mock('@/use-cases/cleanupTypedEventKeywords', () => ({
  cleanupTypedEventKeywords: vi.fn(async () => 0),
}))

describe('SettingsCategoriesPage — 关键词分类与按类型记录分开', () => {
  beforeEach(() => {
    useCategoryStore.setState({ categories: [...DEFAULT_CATEGORIES], isLoaded: true })
    vi.mocked(cleanupTypedEventKeywords).mockReset()
    vi.mocked(cleanupTypedEventKeywords).mockResolvedValue(0)
  })

  it('同时渲染每周预算与按类型记录两段', () => {
    render(<SettingsCategoriesPage />)
    expect(screen.getByRole('heading', { name: '分类' })).toBeTruthy()
    expect(screen.getByText('每周预算')).toBeTruthy()
    expect(screen.getByText('按类型记录')).toBeTruthy()
  })

  it('饮食 / 卫生 / 睡眠各自成行，并写明归入的分类名', () => {
    render(<SettingsCategoriesPage />)

    expect(screen.getByText('饮食')).toBeTruthy()
    expect(screen.getByText('卫生')).toBeTruthy()
    expect(screen.getByText('睡眠')).toBeTruthy()

    // 饮食与卫生 → 庶务时间，睡眠 → 睡眠时长（分类名可被用户改名，从 store 取）
    expect(screen.getAllByText('庶务时间')).toHaveLength(2)
    expect(screen.getAllByText('睡眠时长').length).toBeGreaterThan(0)
  })

  it('按类型记录明确说明不参与关键词分类', () => {
    render(<SettingsCategoriesPage />)
    expect(screen.getByText(/不学习标题/)).toBeTruthy()
  })

  it('清理了历史关键词时给出回执', async () => {
    vi.mocked(cleanupTypedEventKeywords).mockResolvedValueOnce(3)

    render(<SettingsCategoriesPage />)

    await waitFor(() => {
      expect(screen.getByText(/清理 3 个/)).toBeTruthy()
    })
  })
})
