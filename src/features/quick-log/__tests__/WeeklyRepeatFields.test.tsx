import { useState } from 'react'
import { describe, expect, it } from 'vitest'
import { fireEvent, render, screen } from '@testing-library/react'
import { useAppSettingsStore } from '@/stores/settingsStore'
import type { WeeklyRepeatRule } from '@/domain/event'
import { WeeklyRepeatFields } from '../WeeklyRepeatFields'
import { getWeeklyRepeatPreview } from '../weeklyRepeatPreview'

const startTime = new Date(2026, 5, 24, 10).getTime() // Wednesday
const rule: WeeklyRepeatRule = { frequency: 'weekly', intervalWeeks: 1, weekdays: [1, 5], weekCount: 3 }

function Fields() {
  const [value, setValue] = useState<WeeklyRepeatRule | undefined>()
  return <WeeklyRepeatFields value={value} onChange={setValue} startTime={startTime} />
}

describe('WeeklyRepeatFields', () => {
  it('默认不重复，启用后默认16周且星期按一到日展示', () => {
    render(<Fields />)
    expect(screen.queryByRole('spinbutton')).toBeNull()
    fireEvent.change(screen.getByLabelText('重复'), { target: { value: 'weekly' } })
    expect(screen.getByLabelText('重复范围（自然周）')).toHaveValue(16)
    expect(screen.getAllByRole('button').map(b => b.textContent)).toEqual(['一', '二', '三', '四', '五', '六', '日'])
    expect(screen.getByRole('button', { name: '星期三' })).toHaveAttribute('aria-pressed', 'true')
    fireEvent.click(screen.getByRole('button', { name: '星期三' }))
    expect(screen.getByRole('alert')).toHaveTextContent('请至少选择一个星期几')
  })

  it('读取settings语言显示英文', () => {
    const original = useAppSettingsStore.getState().settings.language
    useAppSettingsStore.setState(s => ({ settings: { ...s.settings, language: 'en' } }))
    const { unmount } = render(<Fields />)
    fireEvent.change(screen.getByLabelText('Repeat'), { target: { value: 'weekly' } })
    expect(screen.getByLabelText('Total calendar weeks')).toHaveValue(16)
    expect(screen.getByText(/Range:/)).toHaveTextContent('16 events')
    unmount()
    useAppSettingsStore.setState(s => ({ settings: { ...s.settings, language: original } }))
  })

  it('总范围按自然周计算，略过起始日之前的周一', () => {
    const preview = getWeeklyRepeatPreview(rule, startTime)
    expect(preview.count).toBe(5)
    expect(preview.first).toBe(new Date(2026, 5, 26, 10).getTime())
    expect(preview.weekStart).toBe(new Date(2026, 5, 22).getTime())
    expect(preview.end).toBe(new Date(2026, 6, 12).getTime())
    expect(getWeeklyRepeatPreview({ ...rule, intervalWeeks: 2 }, startTime).count).toBe(3)
  })

  it('最大52周每天重复共364次，没有超过366事件上限', () => {
    const preview = getWeeklyRepeatPreview({ ...rule, weekCount: 52, weekdays: [0, 1, 2, 3, 4, 5, 6] }, new Date(2026, 5, 22, 10).getTime())
    expect(preview.count).toBe(364)
    expect(preview.error).toBeUndefined()
  })

  it('不补建过去日期，无匹配时提示延长范围', () => {
    expect(getWeeklyRepeatPreview({ ...rule, weekdays: [1], weekCount: 1 }, startTime).error).toContain('没有匹配日期')
  })

  it.each([
    { ...rule, intervalWeeks: 0 }, { ...rule, intervalWeeks: 13 },
    { ...rule, intervalWeeks: 1.5 }, { ...rule, weekCount: 0 },
    { ...rule, weekCount: 53 }, { ...rule, weekdays: [] },
    { ...rule, weekdays: [7] }, { ...rule, weekdays: [1, 1] },
  ])('拒绝非法重复规则 %j', invalid => {
    expect(getWeeklyRepeatPreview(invalid, startTime).error).toBeTruthy()
  })
})
