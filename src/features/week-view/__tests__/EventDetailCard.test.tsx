import { afterEach, describe, it, expect, vi } from 'vitest'
import { cleanup, render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { EventDetailCard } from '../EventDetailCard'
import type { CalendarEvent, SleepData } from '@/domain/event'
import { useAppSettingsStore } from '@/stores/settingsStore'

function getScene() {
  return screen.getByRole('dialog').querySelector('.journal-scene')!
}

const originalLanguage = useAppSettingsStore.getState().settings.language

afterEach(() => {
  cleanup()
  document.querySelectorAll('[data-test-anchor]').forEach(anchor => anchor.remove())
  useAppSettingsStore.setState(s => ({ settings: { ...s.settings, language: originalLanguage } }))
})

function makeAnchor(): HTMLElement {
  const el = document.createElement('button')
  el.setAttribute('data-test-anchor', '')
  document.body.appendChild(el)
  return el
}

function makeEvent(over: Partial<CalendarEvent> = {}): CalendarEvent {
  return {
    id: 'e1',
    title: '睡觉',
    startTime: new Date(2026, 5, 26, 4, 0).getTime(),
    endTime:   new Date(2026, 5, 26, 10, 0).getTime(),
    color: 'stone',
    categoryId: 'stone',
    createdAt: 0,
    updatedAt: 0,
    ...over,
  }
}

function sleepData(over: Partial<SleepData> = {}): SleepData {
  return { type: 'sleep', sleepType: 'main', bedtime: 0, wakeTime: 0, ...over }
}

function renderCard(over: Partial<CalendarEvent> = {}) {
  const anchor = makeAnchor()
  const onEdit = vi.fn()
  const onDelete = vi.fn()
  const onClose = vi.fn()
  render(
    <EventDetailCard
      event={makeEvent(over)}
      anchorEl={anchor}
      onEdit={onEdit}
      onDelete={onDelete}
      onClose={onClose}
    />,
  )
  return { anchor, onEdit, onDelete, onClose }
}

describe('EventDetailCard — 通用结构', () => {
  it('画出标题与日期时间', () => {
    renderCard()
    expect(screen.getByRole('dialog', { name: '睡觉' })).toBeTruthy()
    expect(screen.getByText('6月26日 星期五')).toBeTruthy()
    expect(screen.getByText('04:00')).toBeTruthy()
    expect(screen.getByText('10:00')).toBeTruthy()
    expect(screen.getByText('6 小时')).toBeTruthy()
    expect(getScene()).toHaveAttribute('data-scene', 'note')
    expect(getScene().closest('[aria-hidden="true"]')).toBeTruthy()
  })

  it('普通事件不显示睡眠质量', () => {
    renderCard({ title: '写代码', color: 'accent', categoryId: 'accent' })
    expect(screen.queryByText('睡眠质量')).toBeNull()
  })

  it('显示跨年两端日期与英文时长，去掉重复餐次和标签', () => {
    useAppSettingsStore.setState(s => ({ settings: { ...s.settings, language: 'en' } }))
    renderCard({
      title: 'Night Snack',
      startTime: new Date(2026, 11, 31, 23, 45).getTime(),
      endTime: new Date(2027, 0, 1, 0, 15).getTime(),
      typedData: { type: 'meal', mealOrder: 'night_snack', source: 'home', foodTags: ['fruit', 'fruit'] },
      description: 'First line\nSecond line',
    })
    expect(screen.getByText(/Dec 31, 2026/)).toBeTruthy()
    expect(screen.getByText(/Jan 1, 2027/)).toBeTruthy()
    expect(screen.getByText('30 min')).toBeTruthy()
    expect(screen.getByText('Home')).toBeTruthy()
    expect(screen.getByText('Fruit')).toBeTruthy()
    expect(screen.getAllByText('Night Snack')).toHaveLength(1)
    expect(screen.getByText(/First line\s+Second line/)).toBeTruthy()
    expect(getScene()).toHaveAttribute('data-scene', 'meal')
  })

  it('键盘可编辑、打开及取消删除确认，Escape 将焦点送回事件', async () => {
    useAppSettingsStore.setState(s => ({ settings: { ...s.settings, language: 'en' } }))
    const user = userEvent.setup()
    const { anchor, onEdit, onDelete, onClose } = renderCard({
      title: '   ', typedData: { type: 'hygiene', activity: 'brush-teeth' },
    })
    const edit = screen.getByRole('button', { name: 'Edit' })
    const remove = screen.getByRole('button', { name: 'Delete' })
    expect(screen.getByRole('dialog', { name: 'Untitled' })).toHaveFocus()
    expect(getScene()).toHaveAttribute('data-scene', 'hygiene')
    await user.tab()
    expect(edit).toHaveFocus()
    await user.keyboard('{Enter}')
    expect(onEdit).toHaveBeenCalledOnce()
    await user.tab()
    expect(remove).toHaveFocus()
    await user.keyboard('{Enter}')
    expect(screen.getByRole('alertdialog', { name: 'Delete event?' })).toBeTruthy()
    expect(screen.getByRole('button', { name: 'Cancel' })).toHaveFocus()
    await user.keyboard('{Escape}')
    await waitFor(() => expect(remove).toHaveFocus())
    expect(onDelete).not.toHaveBeenCalled()
    expect(onClose).not.toHaveBeenCalled()
    await user.keyboard('{Escape}')
    expect(onClose).toHaveBeenCalledOnce()
    expect(anchor).toHaveFocus()
  })

  it('仅在确认后删除事件', async () => {
    const user = userEvent.setup()
    const { onDelete } = renderCard()
    await user.click(screen.getByRole('button', { name: '删除' }))
    expect(onDelete).not.toHaveBeenCalled()
    await user.click(within(screen.getByRole('alertdialog')).getByRole('button', { name: '删除' }))
    expect(onDelete).toHaveBeenCalledOnce()
  })
})

describe('EventDetailCard — 睡眠特色', () => {
  it('五分质量映射到中文标签（4 → 良好）', () => {
    renderCard({ typedData: sleepData({ quality: 4 }) })
    expect(screen.getByText('睡眠质量')).toBeTruthy()
    expect(screen.getByText('良好')).toBeTruthy()
    expect(getScene()).toHaveAttribute('data-scene', 'sleep')
  })

  it('未评级时默认「一般」（3 档）', () => {
    renderCard({ typedData: sleepData() })
    expect(screen.getByText('一般')).toBeTruthy()
    expect(screen.queryByText('未评级')).toBeNull()
  })

  it('小睡 + 夜醒 显示对应角标', () => {
    renderCard({ typedData: sleepData({ sleepType: 'nap', hasAwakening: true }) })
    expect(screen.getByText('小睡')).toBeTruthy()
    expect(screen.getByText('夜醒')).toBeTruthy()
  })

  it('失眠 + 噩梦 显示对应角标', () => {
    renderCard({ typedData: sleepData({ sleepType: 'insomnia', hasNightmare: true }) })
    expect(screen.getByText('失眠')).toBeTruthy()
    expect(screen.getByText('噩梦')).toBeTruthy()
  })

  it('主睡且无异常时不显示任何角标', () => {
    renderCard({ typedData: sleepData({ quality: 3 }) })
    expect(screen.queryByText('小睡')).toBeNull()
    expect(screen.queryByText('失眠')).toBeNull()
    expect(screen.queryByText('夜醒')).toBeNull()
  })
})
