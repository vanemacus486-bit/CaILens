import { describe, it, expect, vi, beforeEach } from 'vitest'
import { render, screen, fireEvent, waitFor } from '@testing-library/react'
import { FloatingEventCard } from '../FloatingEventCard'
import type { CalendarEvent } from '@/domain/event'

// ── Helpers ─────────────────────────────────────────────

function makeAnchor(): HTMLElement {
  const el = document.createElement('div')
  document.body.appendChild(el)
  return el
}

function makeEvent(over: Partial<CalendarEvent> = {}): CalendarEvent {
  return {
    id: 'e1',
    title: '写代码',
    startTime: new Date(2026, 5, 22, 9, 0).getTime(),
    endTime: new Date(2026, 5, 22, 9, 30).getTime(),
    color: 'accent',
    categoryId: 'accent',
    createdAt: 0,
    updatedAt: 0,
    ...over,
  }
}

function renderCard(over: Partial<Parameters<typeof FloatingEventCard>[0]> = {}) {
  const onClose = vi.fn()
  const onSave = vi.fn<Parameters<typeof FloatingEventCard>[0]['onSave']>().mockResolvedValue('new-id')
  const onUpdate = vi.fn().mockResolvedValue(undefined)
  const onDelete = vi.fn().mockResolvedValue(undefined)
  const start = new Date(2026, 5, 22, 10, 0).getTime()
  const end = new Date(2026, 5, 22, 10, 30).getTime()
  render(
    <FloatingEventCard
      open
      anchorEl={makeAnchor()}
      defaultTimes={{ start, end }}
      onClose={onClose}
      onSave={onSave}
      onUpdate={onUpdate}
      onDelete={onDelete}
      {...over}
    />,
  )
  return { onClose, onSave, onUpdate, onDelete, start, end }
}

// ── Tests ───────────────────────────────────────────────

describe('FloatingEventCard', () => {
  beforeEach(() => {
    try { localStorage.clear() } catch { /* jsdom always has it */ }
  })

  it('新建模式真的画出：输入框 + 6 个分类点 + 记录按钮', () => {
    renderCard()
    expect(screen.getByPlaceholderText('这段时间在做什么？')).toBeTruthy()
    // 6 个分类点，title 形如「… · Alt+1」～「… · Alt+6」
    expect(screen.getAllByTitle(/Alt\+[1-6]/)).toHaveLength(6)
    // 默认分类 accent(Alt+1) 高亮
    expect(screen.getByTitle(/Alt\+1/).getAttribute('aria-pressed')).toBe('true')
    expect(screen.getByRole('button', { name: '记录' })).toBeTruthy()
    // 一次输入一次结束：没有「继续」这种留在原地接着记的入口
    expect(screen.queryByRole('button', { name: /继续/ })).toBeNull()
  })

  it('点击分类点切换高亮：aria-pressed 跟随', () => {
    renderCard()
    const dot2 = screen.getByTitle(/Alt\+2/)
    fireEvent.click(dot2)
    expect(dot2.getAttribute('aria-pressed')).toBe('true')
    expect(screen.getByTitle(/Alt\+1/).getAttribute('aria-pressed')).toBe('false')
  })

  it('输入框内可直接切换到只记录食物的饮食模式', () => {
    renderCard()

    fireEvent.click(screen.getByRole('button', { name: '记录吃了什么' }))

    expect(screen.getByPlaceholderText('牛肉面 鸡蛋…')).toBeTruthy()
    expect(screen.getByRole('dialog').querySelector('[data-scene="meal"]')).toBeTruthy()
    expect(screen.getByRole('button', { name: '切换餐次' })).toBeTruthy()
    expect(screen.queryAllByTitle(/Alt\+[1-6]/)).toHaveLength(0)
    expect(screen.getByRole('button', { name: '记下' })).toBeTruthy()
  })

  it('“午餐 + 食物”可在普通输入框中一次保存为饮食记录', async () => {
    const { onSave } = renderCard()
    const input = screen.getByPlaceholderText('这段时间在做什么？')

    fireEvent.change(input, { target: { value: '午餐 牛肉面' } })
    fireEvent.click(screen.getByRole('button', { name: '记录' }))

    await waitFor(() => expect(onSave).toHaveBeenCalledTimes(1))
    expect(onSave).toHaveBeenCalledWith(expect.objectContaining({
      title: '牛肉面',
      color: 'sand',
      categoryId: 'sand',
      typedKey: 'meal',
      typedData: expect.objectContaining({
        type: 'meal',
        mealOrder: 'lunch',
      }),
    }))
  })

  it('Enter 保存后立即关闭卡片——一次输入一次结束', async () => {
    const { onClose, onSave } = renderCard()
    const input = screen.getByPlaceholderText('这段时间在做什么？')

    fireEvent.change(input, { target: { value: '写代码' } })
    fireEvent.keyDown(input, { key: 'Enter' })

    await waitFor(() => expect(onSave).toHaveBeenCalledTimes(1))
    await waitFor(() => expect(onClose).toHaveBeenCalledTimes(1))
  })

  it('点「记录」保存后关闭卡片', async () => {
    const { onClose, onSave } = renderCard()
    const input = screen.getByPlaceholderText('这段时间在做什么？')

    fireEvent.change(input, { target: { value: '写代码' } })
    fireEvent.click(screen.getByRole('button', { name: '记录' }))

    await waitFor(() => expect(onSave).toHaveBeenCalledTimes(1))
    await waitFor(() => expect(onClose).toHaveBeenCalledTimes(1))
  })

  it('编辑模式：出现「删除」', () => {
    renderCard({ editingEvent: makeEvent() })
    expect(screen.getByRole('button', { name: '删除' })).toBeTruthy()
  })

  it('编辑饮食标题时保留原有餐次、来源和标签', async () => {
    const editingEvent = makeEvent({
      title: '鸡蛋',
      typedKey: 'meal',
      typedData: {
        type: 'meal',
        mealOrder: 'breakfast',
        source: 'takeout',
        foodTags: ['protein'],
      },
    })
    const { onUpdate } = renderCard({ editingEvent })

    fireEvent.change(screen.getByDisplayValue('鸡蛋'), { target: { value: '鸡蛋三明治' } })
    fireEvent.click(screen.getByRole('button', { name: '保存' }))

    await waitFor(() => expect(onUpdate).toHaveBeenCalledTimes(1))
    expect(onUpdate).toHaveBeenCalledWith(expect.objectContaining({
      id: editingEvent.id,
      title: '鸡蛋三明治',
      color: 'sand',
      categoryId: 'sand',
      typedData: {
        type: 'meal',
        mealOrder: 'breakfast',
        source: 'takeout',
        foodTags: ['protein'],
      },
    }))
  })

  it.each([
    { label: '春季跳时', month: 2, day: 7 },
    { label: '秋季回拨', month: 9, day: 31 },
    { label: '月底跨年', month: 11, day: 31 },
  ])('$label跨日保存保留次日本地钟面时间', async ({ month, day }) => {
    const start = new Date(2026, month, day, 23).getTime()
    const end = new Date(2026, month, day + 1, 8).getTime()
    const { onSave } = renderCard({ defaultTimes: { start, end } })
    fireEvent.change(screen.getByPlaceholderText('这段时间在做什么？'), { target: { value: '数学课' } })
    fireEvent.change(screen.getByLabelText('重复'), { target: { value: 'weekly' } })
    fireEvent.click(screen.getByRole('button', { name: '记录' }))
    await waitFor(() => expect(onSave).toHaveBeenCalledTimes(1))
    const saved = onSave.mock.calls[0][0]
    expect(saved.startTime).toBe(start)
    expect(saved.endTime).toBe(end)
    expect(new Date(saved.endTime).getHours()).toBe(8)
    const offsetChange = new Date(end).getTimezoneOffset() - new Date(start).getTimezoneOffset()
    expect(saved.endTime - saved.startTime).toBe((9 * 60 + offsetChange) * 60_000)
    expect(saved.repeat).toEqual({ frequency: 'weekly', intervalWeeks: 1, weekdays: [new Date(start).getDay()], weekCount: 16 })
  })

  it('浮卡按可用高度限制并允许滚动以访问重复设置和保存按钮', () => {
    renderCard()
    const card = screen.getByRole('dialog')
    expect(card.style.maxHeight).toBe('var(--radix-popover-content-available-height, calc(100dvh - 32px))')
    expect(card.style.overflowY).toBe('auto')
  })

  it('每周设置传入新建payload并保留分类和时间', async () => {
    const { onSave, start, end } = renderCard()
    fireEvent.change(screen.getByPlaceholderText('这段时间在做什么？'), { target: { value: '数学课' } })
    fireEvent.click(screen.getByTitle(/Alt\+2/))
    fireEvent.change(screen.getByLabelText('重复'), { target: { value: 'weekly' } })
    fireEvent.change(screen.getByLabelText('每隔几周'), { target: { value: '2' } })
    fireEvent.click(screen.getByRole('button', { name: '星期三' }))
    fireEvent.change(screen.getByLabelText('重复范围（自然周）'), { target: { value: '12' } })
    fireEvent.click(screen.getByRole('button', { name: '记录' }))
    await waitFor(() => expect(onSave).toHaveBeenCalledWith(expect.objectContaining({
      title: '数学课', categoryId: 'sage', startTime: start, endTime: end,
      repeat: { frequency: 'weekly', intervalWeeks: 2, weekdays: [1, 3], weekCount: 12 },
    })))
  })

  it('同步ref拦截连续Enter，保存中禁用按钮，失败保留输入并可重试', async () => {
    let rejectSave!: (reason: Error) => void
    const onSave = vi.fn<Parameters<typeof FloatingEventCard>[0]['onSave']>()
      .mockImplementationOnce(() => new Promise((_resolve, reject) => { rejectSave = reject }))
      .mockResolvedValue('saved')
    const { onClose } = renderCard({ onSave })
    const input = screen.getByPlaceholderText('这段时间在做什么？')
    fireEvent.change(input, { target: { value: '数学课' } })
    fireEvent.keyDown(input, { key: 'Enter' })
    fireEvent.keyDown(input, { key: 'Enter' })
    expect(onSave).toHaveBeenCalledTimes(1)
    expect(screen.getByRole('button', { name: '记录' })).toBeDisabled()
    rejectSave(new Error('磁盘空间不足'))
    expect(await screen.findByText('磁盘空间不足')).toBeTruthy()
    expect(input).toHaveValue('数学课')
    expect(onClose).not.toHaveBeenCalled()
    fireEvent.keyDown(input, { key: 'Enter' })
    await waitFor(() => expect(onSave).toHaveBeenCalledTimes(2))
  })

  it('空标题、空时间、空星期均有错误且不保存', () => {
    const { onSave } = renderCard()
    fireEvent.click(screen.getByRole('button', { name: '记录' }))
    expect(screen.getByText('请输入标题')).toBeTruthy()
    fireEvent.change(screen.getByPlaceholderText('这段时间在做什么？'), { target: { value: '数学课' } })
    fireEvent.change(screen.getByLabelText('重复'), { target: { value: 'weekly' } })
    fireEvent.click(screen.getByRole('button', { name: '星期一' }))
    fireEvent.click(screen.getByRole('button', { name: '记录' }))
    expect(screen.getAllByText('请至少选择一个星期几').length).toBeGreaterThan(0)
    fireEvent.click(screen.getByRole('button', { name: /6月22日 10:00/ }))
    const times = document.querySelectorAll('input[type="time"]')
    fireEvent.change(times[0], { target: { value: '' } })
    fireEvent.click(screen.getByRole('button', { name: '记录' }))
    expect(screen.getByText('请设置开始时间')).toBeTruthy()
    expect(onSave).not.toHaveBeenCalled()
  })

  it.each(['午餐 牛肉面', '洗澡'])('切换成类型化记录%s隐藏且不传重复规则', async title => {
    const { onSave } = renderCard()
    fireEvent.change(screen.getByLabelText('重复'), { target: { value: 'weekly' } })
    fireEvent.change(screen.getByPlaceholderText('这段时间在做什么？'), { target: { value: title } })
    expect(screen.queryByLabelText('重复')).toBeNull()
    fireEvent.click(screen.getByRole('button', { name: '记录' }))
    await waitFor(() => expect(onSave).toHaveBeenCalledTimes(1))
    expect(onSave.mock.calls[0][0]).not.toHaveProperty('repeat')
  })

  it('关闭重复后不携带旧规则，普通事件默认也不带repeat', async () => {
    const { onSave } = renderCard()
    fireEvent.change(screen.getByLabelText('重复'), { target: { value: 'weekly' } })
    fireEvent.change(screen.getByLabelText('重复'), { target: { value: 'none' } })
    fireEvent.change(screen.getByPlaceholderText('这段时间在做什么？'), { target: { value: '数学课' } })
    fireEvent.click(screen.getByRole('button', { name: '记录' }))
    await waitFor(() => expect(onSave).toHaveBeenCalledTimes(1))
    expect(onSave.mock.calls[0][0]).not.toHaveProperty('repeat')
  })

  it.each([
    ['睡眠', '睡觉', 'main', 8],
    ['睡觉', '睡觉', 'main', 8],
    ['小睡', '小睡', 'nap', 1],
    ['失眠', '失眠', 'insomnia', 1],
  ] as const)('输入“%s”立即进入睡眠并选中对应类型，保存保持一致', async (keyword, label, sleepType, hours) => {
    const { onSave, onClose } = renderCard()
    fireEvent.change(screen.getByLabelText('重复'), { target: { value: 'weekly' } })
    fireEvent.change(screen.getByPlaceholderText('这段时间在做什么？'), { target: { value: ` ${keyword} ` } })

    expect(screen.getByRole('button', { name: label }).getAttribute('aria-pressed')).toBe('true')
    expect(screen.getByText(`${hours}h00m`)).toBeTruthy()
    expect(screen.queryByLabelText('重复')).toBeNull()
    expect(screen.queryByPlaceholderText('这段时间在做什么？')).toBeNull()
    fireEvent.click(screen.getByRole('button', { name: '记录' }))

    const startTime = new Date(2026, 5, 22).getTime()
    const endTime = startTime + hours * 60 * 60_000
    await waitFor(() => expect(onSave).toHaveBeenCalledWith(expect.objectContaining({
      title: label, categoryId: 'stone', color: 'stone', typedKey: 'sleep', startTime, endTime,
      typedData: expect.objectContaining({ type: 'sleep', sleepType, bedtime: startTime, wakeTime: endTime }),
    })))
    expect(onSave.mock.calls[0][0]).not.toHaveProperty('repeat')
    expect(onClose).toHaveBeenCalledTimes(1)
  })

  it.each([
    ['睡眠', '睡觉', 'main'],
    ['睡觉', '睡觉', 'main'],
    ['小睡', '小睡', 'nap'],
    ['失眠', '失眠', 'insomnia'],
  ] as const)('中文组合输入“%s”确认前不切模式，确认后才能记录', async (keyword, label, sleepType) => {
    const { onSave, onClose } = renderCard()
    const input = screen.getByPlaceholderText('这段时间在做什么？')
    input.focus()
    fireEvent.compositionStart(input)
    fireEvent.change(input, { target: { value: keyword } })
    expect(input).toBeInTheDocument()
    expect(input).toHaveFocus()
    expect(screen.queryByRole('button', { name: label })).toBeNull()
    fireEvent.keyDown(input, { key: 'Enter', isComposing: true })
    fireEvent.keyDown(input, { key: 'Enter', keyCode: 229 })
    expect(onSave).not.toHaveBeenCalled()
    expect(onClose).not.toHaveBeenCalled()

    fireEvent.compositionEnd(input, { data: keyword })
    // 部分浏览器在 compositionend 后还有一次最终 input/change。
    fireEvent.change(input, { target: { value: keyword } })
    expect(screen.getByRole('button', { name: label })).toHaveAttribute('aria-pressed', 'true')
    const card = screen.getByRole('dialog')
    expect(card).toHaveFocus()
    fireEvent.keyDown(document.activeElement!, { key: 'Enter', keyCode: 229 })
    expect(onSave).not.toHaveBeenCalled()
    expect(onClose).not.toHaveBeenCalled()
    fireEvent.keyDown(document.activeElement!, { key: 'Enter' })
    await waitFor(() => expect(onSave).toHaveBeenCalledTimes(1))
    expect(onSave).toHaveBeenCalledWith(expect.objectContaining({
      title: label, typedKey: 'sleep', typedData: expect.objectContaining({ sleepType }),
    }))
    await waitFor(() => expect(onClose).toHaveBeenCalledTimes(1))
  })

  it('组合输入确认睡眠后再手动改类型，延迟最终 change 不覆盖选择', async () => {
    const { onSave } = renderCard()
    const input = screen.getByPlaceholderText('这段时间在做什么？')
    fireEvent.compositionStart(input)
    fireEvent.change(input, { target: { value: '小睡' } })
    fireEvent.compositionEnd(input, { data: '小睡' })
    fireEvent.click(screen.getByRole('button', { name: '睡觉' }))
    fireEvent.change(input, { target: { value: '小睡' } })
    expect(screen.getByRole('button', { name: '睡觉' })).toHaveAttribute('aria-pressed', 'true')
    fireEvent.click(screen.getByRole('button', { name: '记录' }))
    await waitFor(() => expect(onSave).toHaveBeenCalledWith(expect.objectContaining({
      typedData: expect.objectContaining({ sleepType: 'main' }),
    })))
  })

  it('饮食输入选词 Enter/Escape 不保存关闭，普通 Enter 仍保存', async () => {
    const { onSave, onClose } = renderCard()
    fireEvent.click(screen.getByRole('button', { name: '记录吃了什么' }))
    const input = screen.getByPlaceholderText('牛肉面 鸡蛋…')
    fireEvent.compositionStart(input)
    fireEvent.change(input, { target: { value: '牛肉面' } })
    fireEvent.keyDown(input, { key: 'Enter' })
    fireEvent.keyDown(input, { key: 'Escape' })
    expect(onSave).not.toHaveBeenCalled()
    expect(onClose).not.toHaveBeenCalled()
    fireEvent.compositionEnd(input, { data: '牛肉面' })
    fireEvent.keyDown(input, { key: 'Enter' })
    await waitFor(() => expect(onSave).toHaveBeenCalledWith(expect.objectContaining({
      title: '牛肉面', typedKey: 'meal',
    })))
    await waitFor(() => expect(onClose).toHaveBeenCalledTimes(1))
  })

  it('饮食普通 Escape 先返回输入态，再次 Escape 仅关闭一次', () => {
    const { onClose } = renderCard()
    fireEvent.click(screen.getByRole('button', { name: '记录吃了什么' }))
    fireEvent.keyDown(screen.getByPlaceholderText('牛肉面 鸡蛋…'), { key: 'Escape' })
    expect(onClose).not.toHaveBeenCalled()
    const input = screen.getByPlaceholderText('做了哪些杂务？')
    fireEvent.keyDown(input, { key: 'Escape' })
    expect(onClose).toHaveBeenCalledTimes(1)
  })

  it('候选词一度命中睡眠但最终提交其他标题时不被自动分类抢走', () => {
    renderCard()
    const input = screen.getByPlaceholderText('这段时间在做什么？')
    fireEvent.compositionStart(input)
    fireEvent.change(input, { target: { value: '睡觉' } })
    expect(input).toBeInTheDocument()
    fireEvent.change(input, { target: { value: '数学课' } })
    fireEvent.compositionEnd(input, { data: '数学课' })
    expect(screen.getByDisplayValue('数学课')).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: '睡觉' })).toBeNull()
  })

  it.each([
    { isComposing: true },
    { keyCode: 229 },
  ])('原生组合标记 %o 下 Enter/Escape 不保存也不关闭', (flags) => {
    const { onSave, onClose } = renderCard()
    const input = screen.getByPlaceholderText('这段时间在做什么？')
    fireEvent.change(input, { target: { value: '数学课' } })
    fireEvent.keyDown(input, { key: 'Enter', ...flags })
    fireEvent.keyDown(input, { key: 'Escape', ...flags })
    expect(onSave).not.toHaveBeenCalled()
    expect(onClose).not.toHaveBeenCalled()
  })

  it('组合输入期间无原生标记的 Escape 也不关闭 Radix 浮卡，结束后 Escape 正常关闭', () => {
    const { onClose } = renderCard()
    const input = screen.getByPlaceholderText('这段时间在做什么？')
    fireEvent.compositionStart(input)
    fireEvent.change(input, { target: { value: 'shuimian' } })
    fireEvent.keyDown(input, { key: 'Escape' })
    expect(onClose).not.toHaveBeenCalled()
    fireEvent.change(input, { target: { value: '' } })
    fireEvent.compositionEnd(input, { data: '' })
    fireEvent.keyDown(input, { key: 'Escape' })
    expect(onClose).toHaveBeenCalledTimes(1)
  })

  it.each(['睡眠报告', '小睡计划', '失眠研究'])('普通标题“%s”不误切睡眠模式', async (title) => {
    const { onSave } = renderCard()
    fireEvent.change(screen.getByPlaceholderText('这段时间在做什么？'), { target: { value: title } })
    expect(screen.queryByRole('button', { name: '睡觉' })).toBeNull()
    fireEvent.click(screen.getByRole('button', { name: '记录' }))
    await waitFor(() => expect(onSave).toHaveBeenCalledWith(expect.objectContaining({ title, typedKey: null })))
  })

  it('手动选过其他分类后，输入睡眠关键词仍切换对应类型', () => {
    renderCard()
    fireEvent.click(screen.getByTitle(/Alt\+5/))
    fireEvent.change(screen.getByPlaceholderText('怎么放松的？'), { target: { value: '小睡' } })
    expect(screen.getByRole('button', { name: '小睡' }).getAttribute('aria-pressed')).toBe('true')
  })

  it('先手动调整时间再输入睡眠关键词，保存保留手动时间', async () => {
    const { onSave, start } = renderCard()
    fireEvent.click(screen.getByRole('button', { name: /6月22日 10:00 – 10:30/ }))
    fireEvent.click(screen.getByRole('button', { name: '15分' }))
    fireEvent.change(screen.getByPlaceholderText('这段时间在做什么？'), { target: { value: '失眠' } })
    expect(screen.getByText('15m')).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: '记录' }))
    await waitFor(() => expect(onSave).toHaveBeenCalledWith(expect.objectContaining({
      startTime: start, endTime: start + 15 * 60_000,
      typedData: expect.objectContaining({ sleepType: 'insomnia' }),
    })))
  })

  it('关键词进入睡眠后可手动改选类型，保存不被原关键词覆盖', async () => {
    const { onSave } = renderCard()
    fireEvent.change(screen.getByPlaceholderText('这段时间在做什么？'), { target: { value: '小睡' } })
    fireEvent.click(screen.getByRole('button', { name: '睡觉' }))
    expect(screen.getByRole('button', { name: '睡觉' }).getAttribute('aria-pressed')).toBe('true')
    expect(screen.getByText('8h00m')).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: '记录' }))
    await waitFor(() => expect(onSave).toHaveBeenCalledWith(expect.objectContaining({
      title: '睡觉', typedKey: 'sleep', typedData: expect.objectContaining({ sleepType: 'main' }),
    })))
  })

  it('睡眠不显示重复设置', () => {
    renderCard({ defaultColor: 'stone' })
    expect(screen.queryByLabelText('重复')).toBeNull()
  })

  it('编辑系列明确仅当前事件，不传repeat', async () => {
    const { onUpdate } = renderCard({ editingEvent: makeEvent({ recurrence: {
      seriesId: 'series', frequency: 'weekly', intervalWeeks: 1, weekdays: [1], weekCount: 16,
      occurrenceStartTime: new Date(2026, 5, 22, 9).getTime(),
    } }) })
    expect(screen.getByText('每周重复 · 编辑仅修改当前事件')).toBeTruthy()
    expect(screen.getByRole('button', { name: '从本周起取消重复' })).toBeTruthy()
    expect(screen.queryByLabelText('重复')).toBeNull()
    fireEvent.click(screen.getByRole('button', { name: '保存' }))
    await waitFor(() => expect(onUpdate).toHaveBeenCalledTimes(1))
    expect(onUpdate.mock.calls[0][0]).not.toHaveProperty('repeat')
  })

  // ── 输入即事件块：一句话里的时间直接变成块的起止 ──

  it('输入「9:00-10:30 写代码」按 Enter → 存成 9:00–10:30 的事件块', async () => {
    const { onSave } = renderCard()
    const input = screen.getByPlaceholderText('这段时间在做什么？')

    fireEvent.change(input, { target: { value: '9:00-10:30 写代码' } })
    fireEvent.keyDown(input, { key: 'Enter' })

    await waitFor(() => expect(onSave).toHaveBeenCalledTimes(1))
    const saved = onSave.mock.calls[0][0]
    expect(saved.title).toBe('写代码')
    expect(saved.startTime).toBe(new Date(2026, 5, 22, 9, 0).getTime())
    expect(saved.endTime).toBe(new Date(2026, 5, 22, 10, 30).getTime())
  })

  it('输入「写代码 45分钟」按 Enter → 从当前起点推 45 分钟，标题不含时长', async () => {
    const { onSave, start } = renderCard()
    const input = screen.getByPlaceholderText('这段时间在做什么？')

    fireEvent.change(input, { target: { value: '写代码 45分钟' } })
    fireEvent.keyDown(input, { key: 'Enter' })

    await waitFor(() => expect(onSave).toHaveBeenCalledTimes(1))
    const saved = onSave.mock.calls[0][0]
    expect(saved.title).toBe('写代码')
    expect(saved.startTime).toBe(start)
    expect(saved.endTime).toBe(start + 45 * 60_000)
  })

  it('输入里带时间时，卡片头部实时显示解析出的区间', () => {
    renderCard()
    const input = screen.getByPlaceholderText('这段时间在做什么？')

    fireEvent.change(input, { target: { value: '9:00-10:30 写代码' } })

    // 头部时间条从默认的 10:00 – 10:30 变成 09:00 – 10:30
    const header = screen.getByText(/6月22日 09:00/)
    expect(header.textContent).toContain('09:00')
    expect(header.textContent).toContain('10:30')
    expect(header.textContent).not.toContain('10:00')
  })

  // ── 纸皮肤（A 版）的视觉契约 ──────────────────────────
  // 这三条不是实现细节：换回圆角浮层、把分类名做成胶囊、
  // 把分类点塞回方块按钮里，用户一眼就看出来不是那版了。

  it('卡片是纸：容器带 data-skin="paper"，不是圆角浮层', () => {
    renderCard()
    const card = document.querySelector('[data-skin="paper"]') as HTMLElement
    expect(card).toBeTruthy()
    expect(card.className).not.toMatch(/\brounded-xl\b/)
  })

  it('普通与卫生插画原位切换，保留标题输入', () => {
    renderCard()
    const card = screen.getByRole('dialog')
    const scene = card.querySelector('[data-scene="note"]')
    const input = screen.getByPlaceholderText('这段时间在做什么？')
    input.focus()
    fireEvent.change(input, { target: { value: '洗澡' } })
    expect(scene).toHaveAttribute('data-scene', 'hygiene')
    expect(input).toHaveFocus()
  })

  it('睡眠插画使用紧凑尺寸，读数可展开具名时间输入', () => {
    renderCard({ defaultColor: 'stone' })
    const card = screen.getByRole('dialog')
    expect(card.querySelector('[data-scene="sleep"]')).toHaveAttribute('data-compact', 'true')
    const readout = screen.getByRole('button', { name: /入睡 .*醒来/ })
    fireEvent.click(readout)
    expect(readout).toHaveAttribute('aria-expanded', 'true')
    expect(screen.getByLabelText('入睡')).toHaveAttribute('type', 'time')
    expect(screen.getByLabelText('醒来')).toHaveAttribute('type', 'time')
  })

  it('头部时间不做成胶囊，分类名是纯文字', () => {
    renderCard()
    const head = document.querySelector('[data-card-head="paper"]') as HTMLElement
    expect(head).toBeTruthy()
    // 分类名是裸文字，不再套一层带边框的圆胶囊
    const cat = head.querySelector('[data-card-cat]') as HTMLElement
    expect(cat).toBeTruthy()
    expect(cat.className).not.toMatch(/rounded-full/)
    expect(cat.className).not.toMatch(/\bborder\b(?!-)/)
  })

  it('分类点是裸圆点，不放在方块按钮边框里', () => {
    renderCard()
    const dots = document.querySelector('[data-card-dots="paper"]') as HTMLElement
    expect(dots).toBeTruthy()
    const first = dots.querySelector('button') as HTMLElement
    expect(first.className).not.toMatch(/\bh-8\b/)
    expect(first.className).not.toMatch(/\brounded-lg\b/)
  })

  // ── 纸的强调色必须来自当前分类 ─────────────────────────
  // 写死一个苔绿就等于「不管你在记什么，纸都长一个样」，
  // 而分类色是 CaILens 里最强的语义信号。

  it('纸的强调色跟随分类：默认 accent，切到次要矛盾变 sage', () => {
    renderCard()
    const card = document.querySelector('[data-skin="paper"]') as HTMLElement
    expect(card.style.getPropertyValue('--paper-card-accent')).toBe('var(--event-accent-fill)')

    fireEvent.click(screen.getByTitle(/Alt\+2/))
    expect(card.style.getPropertyValue('--paper-card-accent')).toBe('var(--event-sage-fill)')
  })

  it('饮食模式的纸用 sand 色，不是当前默认分类色', () => {
    renderCard()
    fireEvent.click(screen.getByRole('button', { name: '记录吃了什么' }))
    const card = document.querySelector('[data-skin="paper"]') as HTMLElement
    expect(card.style.getPropertyValue('--paper-card-accent')).toBe('var(--event-sand-fill)')
  })

  // ── 子模式也是同一张纸 ──────────────────────────────────
  // 饮食和睡眠只是默认模式的变体，不该长得像另一个应用。

  it('饮食模式里「记下这一顿」是纸上的文字按钮，不是圆角实心块', () => {
    renderCard()
    fireEvent.click(screen.getByRole('button', { name: '记录吃了什么' }))
    const submit = screen.getByRole('button', { name: '记下' })
    expect(submit.className).not.toMatch(/\brounded-lg\b/)
    expect(submit.className).toContain('font-serif')
  })

  // E 版：质量从五个 emoji 改成五档刻度 + 文字标签。
  // 契约「是文字不是圆角方块」不变，另加一条：好端必须在最左。
  it('睡眠模式的质量是五档刻度文字，且好端在最左', () => {
    renderCard({ editingEvent: makeEvent({
      color: 'stone',
      categoryId: 'stone',
      typedKey: 'sleep',
      typedData: { type: 'sleep', sleepType: 'main', bedtime: 0, wakeTime: 0 },
    }) })

    const labels = ['很好', '好', '一般', '差', '很差']
    const buttons = labels.map((l) => screen.getByRole('button', { name: l }))

    for (const btn of buttons) {
      expect(btn.className).not.toMatch(/\brounded-lg\b/)
    }

    // DOM 顺序即视觉顺序（绝对定位 + left%），好端在前
    for (let i = 1; i < buttons.length; i++) {
      const rel = buttons[i - 1].compareDocumentPosition(buttons[i])
      expect(rel & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
    }
  })

  // 睡眠时间从两个 time input 改成一条可拖的横轴：
  // 轴把时间展开成直线，零点跟着这一觉的起点走（入睡前 2 小时），拖圆点即改时间。
  it('睡眠时间是一条横轴，拖圆点能改时间', () => {
    renderCard({ editingEvent: makeEvent({
      color: 'stone',
      categoryId: 'stone',
      typedKey: 'sleep',
      typedData: { type: 'sleep', sleepType: 'main', bedtime: 0, wakeTime: 0 },
    }) })

    const band = document.querySelector('[data-sleep-band]') as HTMLElement
    expect(band).toBeTruthy()

    // jsdom 不做布局，手动给轨道一个 320px 宽的盒子
    band.getBoundingClientRect = () => ({
      x: 0, y: 0, left: 0, top: 0, right: 320, bottom: 28,
      width: 320, height: 28, toJSON: () => ({}),
    }) as DOMRect

    // 两个圆点各自报出自己的时刻（aria-label 是单字符串，不会被拆成多个文本节点）
    expect(screen.getByRole('button', { name: /调整入睡时间，当前 10:00/ })).toBeTruthy()
    expect(screen.getByRole('button', { name: /调整醒来时间，当前 10:30/ })).toBeTruthy()

    // 高亮段落在两个圆点之间：轴零点 = 10:00 − 2h = 08:00，轴长 16h
    // 入睡 10:00 → 2h/16h = 12.5%，醒来 10:30 → 2.5h/16h = 15.625%
    const segs = band.querySelectorAll('div')
    const fill = Array.from(segs).find((d) => d.style.left && d.style.width) as HTMLElement
    expect(fill).toBeTruthy()
    expect(parseFloat(fill.style.left)).toBeCloseTo(12.5, 1)
    expect(parseFloat(fill.style.width)).toBeCloseTo(3.125, 1)
  })

  it('当天没有事件时，新建睡眠从当天最早的空白时间 00:00 开始', () => {
    renderCard({ defaultColor: 'stone' })

    expect(screen.getByRole('button', { name: /调整入睡时间，当前 00:00/ })).toBeTruthy()
    expect(screen.getByRole('button', { name: /调整醒来时间，当前 08:00/ })).toBeTruthy()
    expect(screen.getByText('8h00m')).toBeTruthy()
  })

  it('点击当天空白区域创建睡眠时，从当天最早的空白时间开始排 8 小时', () => {
    const start = new Date(2026, 5, 22, 10, 0).getTime()
    const end = start + 60 * 60_000
    renderCard({ defaultColor: 'stone', defaultTimes: { start, end } })

    expect(screen.getByRole('button', { name: /调整入睡时间，当前 00:00/ })).toBeTruthy()
    expect(screen.getByRole('button', { name: /调整醒来时间，当前 08:00/ })).toBeTruthy()
    expect(screen.getByText('8h00m')).toBeTruthy()
    expect(screen.getByText(/6月22日 00:00 – 08:00/)).toBeTruthy()
  })

  it.each([
    ['小睡', 'nap'],
    ['失眠', 'insomnia'],
  ] as const)('新建%s默认 1 小时，来回切换后睡觉恢复 8 小时', async (label, sleepType) => {
    const startTime = new Date(2026, 5, 22, 3, 30).getTime()
    const { onSave } = renderCard({
      defaultColor: 'stone',
      existingEvents: [
        makeEvent({ startTime: new Date(2026, 5, 21, 23).getTime(), endTime: startTime }),
        makeEvent({ startTime: new Date(2026, 5, 22, 4).getTime(), endTime: new Date(2026, 5, 22, 5).getTime() }),
      ],
    })

    expect(screen.getByText('8h00m')).toBeTruthy()
    for (const nextLabel of [label, label === '小睡' ? '失眠' : '小睡', '睡觉', label]) {
      fireEvent.click(screen.getByRole('button', { name: nextLabel }))
      expect(screen.getByText(nextLabel === '睡觉' ? '8h00m' : '1h00m')).toBeTruthy()
      expect(screen.getByRole('button', { name: /调整入睡时间，当前 03:30/ })).toBeTruthy()
    }
    fireEvent.click(screen.getByRole('button', { name: '记录' }))

    const endTime = startTime + 60 * 60_000
    await waitFor(() => expect(onSave).toHaveBeenCalledWith(expect.objectContaining({
      title: label, startTime, endTime,
      typedData: expect.objectContaining({ sleepType, bedtime: startTime, wakeTime: endTime }),
    })))
  })

  it.each(['小睡', '失眠'])('%s从最早空白跨到次日，切回睡觉保存 8 小时', async (label) => {
    const startTime = new Date(2026, 5, 22, 23, 30).getTime()
    const { onSave } = renderCard({
      defaultColor: 'stone',
      existingEvents: [makeEvent({ startTime: new Date(2026, 5, 22).getTime(), endTime: startTime })],
    })

    fireEvent.click(screen.getByRole('button', { name: label }))
    expect(screen.getByText('1h00m')).toBeTruthy()
    expect(screen.getByText(/6月22日 23:30 – 6月23日 00:30/)).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: '睡觉' }))
    expect(screen.getByText('8h00m')).toBeTruthy()
    expect(screen.getByText(/6月22日 23:30 – 6月23日 07:30/)).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: '记录' }))

    const endTime = new Date(2026, 5, 23, 7, 30).getTime()
    await waitFor(() => expect(onSave).toHaveBeenCalledWith(expect.objectContaining({
      startTime, endTime,
      typedData: expect.objectContaining({ sleepType: 'main', bedtime: startTime, wakeTime: endTime }),
    })))
  })

  it.each([
    ['小睡', 'nap'],
    ['失眠', 'insomnia'],
  ] as const)('end anchor 快速录入%s，切换时始终以醒来时间向前补记', async (label, sleepType) => {
    const endTime = new Date(2026, 5, 23, 0, 30).getTime()
    const { onSave } = renderCard({
      defaultColor: 'stone', sleepAnchorRole: 'end',
      defaultTimes: { start: endTime - 30 * 60_000, end: endTime },
      existingEvents: [makeEvent({ startTime: new Date(2026, 5, 22).getTime(), endTime: new Date(2026, 5, 24).getTime() })],
    })

    for (const nextLabel of [label, '睡觉', label]) {
      fireEvent.click(screen.getByRole('button', { name: nextLabel }))
      expect(screen.getByText(nextLabel === '睡觉' ? '8h00m' : '1h00m')).toBeTruthy()
      expect(screen.getByRole('button', { name: /调整醒来时间，当前 00:30/ })).toBeTruthy()
      expect(screen.getByText(nextLabel === '睡觉'
        ? /6月22日 16:30 – 6月23日 00:30/
        : /6月22日 23:30 – 6月23日 00:30/)).toBeTruthy()
    }
    fireEvent.click(screen.getByRole('button', { name: '记录' }))

    const startTime = new Date(2026, 5, 22, 23, 30).getTime()
    await waitFor(() => expect(onSave).toHaveBeenCalledWith(expect.objectContaining({
      startTime, endTime,
      typedData: expect.objectContaining({ sleepType, bedtime: startTime, wakeTime: endTime }),
    })))
  })

  it.each(['小睡', '失眠'])('手动输入时间后，切换%s和睡觉不覆盖跨日区间', async (label) => {
    const { onSave } = renderCard({ defaultColor: 'stone' })
    fireEvent.click(screen.getByRole('button', { name: /6月22日 00:00 – 08:00/ }))
    fireEvent.change(screen.getByDisplayValue('08:00'), { target: { value: '01:15' } })
    fireEvent.change(screen.getByDisplayValue('00:00'), { target: { value: '23:45' } })

    for (const nextLabel of [label, '睡觉', label]) {
      fireEvent.click(screen.getByRole('button', { name: nextLabel }))
      expect(screen.getByText('1h30m')).toBeTruthy()
      expect(screen.getByText(/6月22日 23:45 – 6月23日 01:15/)).toBeTruthy()
    }
    fireEvent.click(screen.getByRole('button', { name: '记录' }))

    await waitFor(() => expect(onSave).toHaveBeenCalledWith(expect.objectContaining({
      startTime: new Date(2026, 5, 22, 23, 45).getTime(),
      endTime: new Date(2026, 5, 23, 1, 15).getTime(),
    })))
  })

  it.each(['微调', '拖动', '时长快捷键'])('%s时间后，子类型来回切换保留手动结果', async (method) => {
    const { onSave } = renderCard({ defaultColor: method === '时长快捷键' ? 'accent' : 'stone' })
    let expectedEnd: number
    if (method === '时长快捷键') {
      fireEvent.click(screen.getByRole('button', { name: /6月22日 10:00 – 10:30/ }))
      fireEvent.click(screen.getByRole('button', { name: '15分' }))
      fireEvent.click(screen.getByTitle(/Alt\+6/))
      expectedEnd = new Date(2026, 5, 22, 10, 15).getTime()
    } else if (method === '微调') {
      fireEvent.click(screen.getByRole('button', { name: '+15m' }))
      expectedEnd = new Date(2026, 5, 22, 8, 15).getTime()
    } else {
      const band = document.querySelector('[data-sleep-band]') as HTMLElement
      band.getBoundingClientRect = () => ({
        x: 0, y: 0, left: 0, top: 0, right: 320, bottom: 28,
        width: 320, height: 28, toJSON: () => ({}),
      }) as DOMRect
      fireEvent.pointerDown(screen.getByRole('button', { name: /调整醒来时间，当前 08:00/ }), { clientX: 210 })
      fireEvent.pointerUp(window)
      expectedEnd = new Date(2026, 5, 22, 8, 30).getTime()
    }
    const startTime = new Date(2026, 5, 22, method === '时长快捷键' ? 10 : 0).getTime()
    for (const label of ['小睡', '失眠', '睡觉']) {
      fireEvent.click(screen.getByRole('button', { name: label }))
    }
    fireEvent.click(screen.getByRole('button', { name: '记录' }))

    await waitFor(() => expect(onSave).toHaveBeenCalledWith(expect.objectContaining({
      startTime, endTime: expectedEnd,
      typedData: expect.objectContaining({ sleepType: 'main', bedtime: startTime, wakeTime: expectedEnd }),
    })))
  })

  it.each(['main', 'nap', 'insomnia'] as const)('编辑已有 %s 记录时切换子类型保留原有跨日时间', async (sleepType) => {
    const startTime = new Date(2026, 5, 22, 23, 15).getTime()
    const endTime = new Date(2026, 5, 23, 2, 45).getTime()
    const editingEvent = makeEvent({
      title: sleepType === 'main' ? '睡觉' : sleepType === 'nap' ? '小睡' : '失眠',
      color: 'stone', categoryId: 'stone', startTime, endTime, typedKey: 'sleep',
      typedData: { type: 'sleep', sleepType, bedtime: startTime, wakeTime: endTime, quality: 4 },
    })
    const { onSave, onUpdate } = renderCard({
      editingEvent, defaultTimes: { start: startTime, end: endTime }, sleepAnchorRole: 'end',
    })

    expect(screen.getByText('3h30m')).toBeTruthy()
    for (const label of ['小睡', '失眠', '睡觉']) {
      fireEvent.click(screen.getByRole('button', { name: label }))
      expect(screen.getByText('3h30m')).toBeTruthy()
      expect(screen.getByText(/6月22日 23:15 – 6月23日 02:45/)).toBeTruthy()
    }
    fireEvent.click(screen.getByRole('button', { name: '保存' }))

    await waitFor(() => expect(onUpdate).toHaveBeenCalledWith(expect.objectContaining({
      id: editingEvent.id, startTime, endTime,
      typedData: expect.objectContaining({ sleepType: 'main', bedtime: startTime, wakeTime: endTime, quality: 4 }),
    })))
    expect(onSave).not.toHaveBeenCalled()
  })

  it('当天最早空白在 22:00 时，从 22:00 跨到次日 06:00', () => {
    const start = new Date(2026, 5, 22, 22, 0).getTime()
    const end = start + 60 * 60_000
    renderCard({
      defaultColor: 'stone', defaultTimes: { start, end },
      existingEvents: [makeEvent({ startTime: new Date(2026, 5, 22).getTime(), endTime: start })],
    })

    expect(screen.getByRole('button', { name: /调整入睡时间，当前 22:00/ })).toBeTruthy()
    expect(screen.getByRole('button', { name: /调整醒来时间，当前 06:00/ })).toBeTruthy()
    expect(screen.getByText('8h00m')).toBeTruthy()
    expect(screen.getByText(/6月22日 22:00 – 6月23日 06:00/)).toBeTruthy()
    expect(screen.getByText(/醒来 06:00 · 次日/)).toBeTruthy()
  })

  // 回归：点的是「哪一天」，事件就必须落在哪一天。
  // 旧模型把入睡/醒来都按锚点那天的日期解释，点凌晨 02:00 会把整段平移到第二天，
  // 于是夜里 02:00 点一下，事件跑到「第二天晚上 → 第三天」去了。
  it('点凌晨 02:00 创建睡眠时，仍然落在那一天，不会被推到第二天', () => {
    const start = new Date(2026, 5, 22, 2, 0).getTime()
    const end = start + 60 * 60_000
    renderCard({ defaultColor: 'stone', defaultTimes: { start, end } })

    expect(screen.getByRole('button', { name: /调整入睡时间，当前 00:00/ })).toBeTruthy()
    expect(screen.getByRole('button', { name: /调整醒来时间，当前 08:00/ })).toBeTruthy()
    expect(screen.getByText(/6月22日 00:00 – 08:00/)).toBeTruthy()
    // 白天的小睡不跨天，头上不该出现「次日」
    expect(screen.queryByText(/次日/)).toBeNull()
  })

  it('切换睡眠分类时查找最早空白，保存的事件与入睡/醒来详情一致', async () => {
    const startTime = new Date(2026, 5, 22, 3, 30).getTime()
    const endTime = new Date(2026, 5, 22, 11, 30).getTime()
    const { onSave } = renderCard({
      existingEvents: [
        makeEvent({ startTime: new Date(2026, 5, 22, 1).getTime(), endTime: startTime }),
        makeEvent({ startTime: new Date(2026, 5, 21, 23).getTime(), endTime: new Date(2026, 5, 22, 2).getTime() }),
      ],
    })
    fireEvent.click(screen.getByTitle(/Alt\+6/))
    expect(screen.getByRole('button', { name: /调整入睡时间，当前 03:30/ })).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: '记录' }))
    await waitFor(() => expect(onSave).toHaveBeenCalledWith(expect.objectContaining({
      startTime, endTime, typedKey: 'sleep',
      typedData: expect.objectContaining({ bedtime: startTime, wakeTime: endTime }),
    })))
  })

  it('整天空白已被占用时提示，并阻止自动保存到占用时段', async () => {
    const { onSave } = renderCard({
      defaultColor: 'stone',
      existingEvents: [makeEvent({
        startTime: new Date(2026, 5, 22).getTime(), endTime: new Date(2026, 5, 23).getTime(),
      })],
    })
    expect(screen.getByText('当天没有空白时间，请手动设置睡眠时间')).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: '记录' }))
    expect(onSave).not.toHaveBeenCalled()
  })

  // 快速记录是「补记刚才」：锚点是现在，睡的是这之前的 8 小时。
  // 入睡落在昨天也照样成立，日期基准跟着入睡时刻走。
  it('快速记录补记睡眠时，从锚点往前推 8 小时，跨零点落在昨天', () => {
    const anchor = new Date(2026, 5, 23, 7, 0).getTime()
    renderCard({ defaultColor: 'stone', sleepAnchorRole: 'end', defaultTimes: { start: anchor, end: anchor } })

    expect(screen.getByRole('button', { name: /调整入睡时间，当前 23:00/ })).toBeTruthy()
    expect(screen.getByRole('button', { name: /调整醒来时间，当前 07:00/ })).toBeTruthy()
    expect(screen.getByText('8h00m')).toBeTruthy()
    // 入睡在 6月22日，醒来在 6月23日
    expect(screen.getByText(/6月22日 23:00 – 6月23日 07:00/)).toBeTruthy()
  })

  // 拖动横轴上的入睡圆点跨过零点：日期基准跟着走，时长按新的绝对时间算
  it('拖动入睡圆点跨过零点时，日期基准跟着换日', () => {
    const start = new Date(2026, 5, 22, 22, 0).getTime()
    const end = start + 60 * 60_000
    renderCard({
      defaultColor: 'stone', defaultTimes: { start, end },
      existingEvents: [makeEvent({ startTime: new Date(2026, 5, 22).getTime(), endTime: start })],
    })

    const band = document.querySelector('[data-sleep-band]') as HTMLElement
    band.getBoundingClientRect = () => ({
      x: 0, y: 0, left: 0, top: 0, right: 320, bottom: 28,
      width: 320, height: 28, toJSON: () => ({}),
    }) as DOMRect

    // 轴零点 = 22:00 − 2h = 20:00，轴长 16h（960 分钟）。
    // 拖到 40.625% → 20:00 + 390 分钟 = 次日 02:30
    const startDot = screen.getByRole('button', { name: /调整入睡时间，当前 22:00/ })
    fireEvent.pointerDown(startDot, { clientX: 130 })

    // 醒来时刻（6月23日 06:00）保持不动，日期基准换到 6月23日，
    // 所以醒来不再是「次日」，时长缩短到 3.5 小时
    expect(screen.getByRole('button', { name: /调整入睡时间，当前 02:30/ })).toBeTruthy()
    expect(screen.getByRole('button', { name: /调整醒来时间，当前 06:00/ })).toBeTruthy()
    expect(screen.getByText('3h30m')).toBeTruthy()
    expect(screen.getByText(/6月23日 02:30 – 06:00/)).toBeTruthy()
    expect(screen.queryByText(/次日/)).toBeNull()
  })
})
