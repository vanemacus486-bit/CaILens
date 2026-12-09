import { useState } from 'react'
import { describe, it, expect, vi } from 'vitest'
import { render, screen, fireEvent } from '@testing-library/react'
import { CardInput } from '../CardInput'

// ── Seam: CardInput 的视觉契约 ─────────────────────────────
// 「纸」版皮肤的三条硬规则。它们不是实现细节：
// 换成无衬线、加回圆角盒子、把焦点环画回来，用户一眼就看得出来不是那版了。
// 所以这里用类名把它们钉住，防止后续重构悄悄漂回去。

function renderInput(over: Partial<Parameters<typeof CardInput>[0]> = {}) {
  const props = {
    value: '',
    onChange: () => {},
    placeholder: '这段时间在做什么？',
    ...over,
  }
  const { container } = render(<CardInput {...props} />)
  return { container, input: screen.getByRole('textbox') }
}

describe('CardInput — 组合输入', () => {
  it('候选值本地显示且隐藏补全，确认仅上报一次，后续输入仍正常', () => {
    const onChange = vi.fn()
    const { input } = renderInput({ onChange, ghostSuffix: '报告' })
    fireEvent.compositionStart(input)
    fireEvent.change(input, { target: { value: 'shui' } })
    fireEvent.change(input, { target: { value: '睡眠' } })
    expect(input).toHaveValue('睡眠')
    expect(screen.queryByText('报告')).toBeNull()
    expect(onChange).not.toHaveBeenCalled()
    fireEvent.compositionEnd(input, { data: '睡眠' })
    expect(onChange.mock.calls).toEqual([['睡眠']])
    // 父组件未回写 value，最终 change 必定再次触发；仍不应重复上报。
    fireEvent.change(input, { target: { value: '睡眠' } })
    expect(onChange.mock.calls).toEqual([['睡眠']])
    fireEvent.change(input, { target: { value: '睡眠报告' } })
    expect(onChange.mock.calls).toEqual([['睡眠'], ['睡眠报告']])
  })

  it('最终字符仅在 compositionend 出现时也提交，连续两次组合输入互不干扰', () => {
    const onChange = vi.fn()
    function ControlledInput() {
      const [value, setValue] = useState('')
      return <CardInput value={value} onChange={next => { setValue(next); onChange(next) }} placeholder="组合输入" />
    }
    render(<ControlledInput />)
    const input = screen.getByPlaceholderText('组合输入')
    fireEvent.compositionStart(input)
    fireEvent.change(input, { target: { value: 'shui' } })
    fireEvent.compositionEnd(input, { target: { value: '睡眠' }, data: '睡眠' })
    expect(input).toHaveValue('睡眠')
    fireEvent.compositionStart(input)
    fireEvent.change(input, { target: { value: '小' } })
    fireEvent.compositionEnd(input, { target: { value: '小睡' }, data: '小睡' })
    expect(input).toHaveValue('小睡')
    expect(onChange.mock.calls).toEqual([['睡眠'], ['小睡']])
  })
})

describe('CardInput — 纸皮肤', () => {
  it('输入文字用衬线字体，不是无衬线', () => {
    const { input } = renderInput()
    expect(input.className).toContain('font-serif')
    expect(input.className).not.toContain('font-sans')
  })

  it('没有圆角盒子：容器不带边框，也不带圆角', () => {
    const { container } = renderInput()
    const box = container.querySelector('[data-card-input]') as HTMLElement
    expect(box).toBeTruthy()
    expect(box.className).not.toMatch(/\brounded-xl\b/)
    expect(box.className).not.toMatch(/\bborder\b(?!-)/)
  })

  it('聚焦反馈走容器上的 data 属性，由样式表画下划线而不是焦点环', () => {
    const { container } = renderInput()
    const box = container.querySelector('[data-card-input]') as HTMLElement
    expect(box.getAttribute('data-skin')).toBe('paper')
  })
})
