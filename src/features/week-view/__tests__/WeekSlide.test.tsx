import { act, render } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { WeekSlide } from '../WeekSlide'

function content(label: string) {
  return () => <><header>{label}</header><div className="week-grid"><div />{label} events</div></>
}

function animation() {
  const target = new EventTarget()
  return {
    addEventListener: target.addEventListener.bind(target),
    removeEventListener: target.removeEventListener.bind(target),
    cancel: vi.fn(),
    finish: () => target.dispatchEvent(new Event('finish')),
  }
}

const animations: ReturnType<typeof animation>[] = []
const animate = vi.fn<(keyframes: Keyframe[], options: KeyframeAnimationOptions) => ReturnType<typeof animation>>(() => {
  const result = animation()
  animations.push(result)
  return result
})

beforeEach(() => {
  animations.length = 0
  animate.mockClear()
  vi.stubGlobal('matchMedia', vi.fn(() => ({ matches: false, addEventListener: vi.fn(), removeEventListener: vi.fn() })))
  vi.stubGlobal('Animation', undefined)
  Object.defineProperty(HTMLElement.prototype, 'animate', { configurable: true, value: animate })
  vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockImplementation(function (this: HTMLElement) {
    const width = this.classList.contains('week-slide-pane') ? 800 : 100
    return { width, height: 500, top: 0, left: 0, right: width, bottom: 500, x: 0, y: 0, toJSON: () => ({}) }
  })
})

afterEach(() => {
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
  Reflect.deleteProperty(HTMLElement.prototype, 'animate')
})

describe('WeekSlide', () => {
  it('首次加载和后台刷新不动画；下周整周向左滑，结束后清理旧周', () => {
    const view = render(<WeekSlide week={1} ready={false} pending>{content('loading')}</WeekSlide>)
    view.rerender(<WeekSlide week={1} ready pending={false}>{content('week 1')}</WeekSlide>)
    view.rerender(<WeekSlide week={1} ready pending={false}>{content('updated')}</WeekSlide>)
    expect(animate).not.toHaveBeenCalled()
    view.rerender(<WeekSlide week={2} ready pending={false}>{content('week 2')}</WeekSlide>)
    expect(animate.mock.calls).toHaveLength(2)
    expect(animate.mock.calls[0]).toEqual([
      [{ transform: 'translateX(700px)' }, { transform: 'translateX(0)' }], expect.objectContaining({ duration: 280 }),
    ])
    expect(animate.mock.calls[1][0]).toEqual([{ transform: 'translateX(0)' }, { transform: 'translateX(-700px)' }])
    expect(view.container.querySelector('.week-slide-outgoing')).toHaveTextContent('updated')
    expect(view.container.querySelector('.week-slide-outgoing')).toHaveAttribute('inert')
    act(() => { animations[0].finish() })
    expect(view.container.querySelector('.week-slide-outgoing')).toBeNull()
    expect(animations.every((item) => item.cancel.mock.calls.length === 1)).toBe(true)
  })

  it('连续切换只保留两层，完成当前动画后转到最后一周，支持反向', () => {
    const view = render(<WeekSlide week={4} ready pending={false}>{content('4')}</WeekSlide>)
    const axis = view.container.querySelector('.week-slide-axis')
    view.rerender(<WeekSlide week={5} ready pending={false}>{content('5')}</WeekSlide>)
    view.rerender(<WeekSlide week={6} ready pending={false}>{content('6')}</WeekSlide>)
    view.rerender(<WeekSlide week={3} ready pending={false}>{content('3')}</WeekSlide>)
    expect(animate).toHaveBeenCalledTimes(2)
    expect(view.container.querySelectorAll('.week-slide-pane')).toHaveLength(2)
    expect(view.container.querySelector('.week-slide')).toHaveAttribute('data-week', '5')
    act(() => { animations[0].finish() })
    expect(animate).toHaveBeenCalledTimes(4)
    expect(animate.mock.calls[2][0]).toEqual([{ transform: 'translateX(-700px)' }, { transform: 'translateX(0)' }])
    expect(animate.mock.calls[3][0]).toEqual([{ transform: 'translateX(0)' }, { transform: 'translateX(700px)' }])
    act(() => { animations[2].finish() })
    expect(view.container.querySelector('.week-slide')).toHaveAttribute('data-week', '3')
    expect(view.container.querySelectorAll('.week-slide-pane')).toHaveLength(1)
    expect(view.container.querySelector('.week-slide-axis')).toBe(axis)
  })

  it('减少动态效果直接替换，挂载时遇到旧缓存也不动画', () => {
    const view = render(<WeekSlide week={1} ready pending>{content('cached')}</WeekSlide>)
    view.rerender(<WeekSlide week={2} ready pending={false}>{content('initial')}</WeekSlide>)
    expect(animate).not.toHaveBeenCalled()
    vi.mocked(window.matchMedia).mockReturnValue({ ...window.matchMedia(''), matches: true })
    view.rerender(<WeekSlide week={3} ready pending={false}>{content('reduced')}</WeekSlide>)
    expect(animate).not.toHaveBeenCalled()
    expect(view.container.querySelectorAll('.week-slide-pane')).toHaveLength(1)
    expect(view.container).toHaveTextContent('reduced events')
  })

  it('卸载取消动画并移除监听', () => {
    const view = render(<WeekSlide week={1} ready pending={false}>{content('1')}</WeekSlide>)
    view.rerender(<WeekSlide week={2} ready pending={false}>{content('2')}</WeekSlide>)
    view.unmount()
    expect(animations.every((item) => item.cancel.mock.calls.length === 1)).toBe(true)
  })
})
