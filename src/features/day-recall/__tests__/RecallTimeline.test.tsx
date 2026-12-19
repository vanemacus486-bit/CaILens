import { fireEvent, render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { RecallItem } from '@/domain/dayRecall'
import type { CalendarEvent } from '@/domain/event'
import { RecallTimeline } from '../RecallTimeline'

const wake: RecallItem = { title: 'Wake', kind: 'wake', start: 450, end: 450, color: 'stone', estimated: false }
const meal: RecallItem = { title: 'Breakfast', kind: 'meal', start: 480, end: 510, color: 'sand', estimated: true }
const work: RecallItem = { title: 'Work', kind: 'activity', start: 540, end: 570, color: 'sky', estimated: false }
const day = '2026-12-15'

function saved(id: string, start: Date, end: Date): CalendarEvent {
  return { id, title: id, startTime: +start, endTime: +end, categoryId: 'stone', color: 'stone', createdAt: 0, updatedAt: 0 }
}

function setup(overrides: Partial<React.ComponentProps<typeof RecallTimeline>> = {}) {
  const props = {
    items: [wake, meal, work], existing: [], day, maxMinute: 1440,
    onChange: vi.fn(), onSelect: vi.fn(), en: true, disabled: false, ...overrides,
  }
  return { ...render(<RecallTimeline {...props} />), ...props }
}

function pointer(target: Element, type: 'pointerDown' | 'pointerMove' | 'pointerUp' | 'pointerCancel' | 'lostPointerCapture', y: number, id = 7) {
  fireEvent[type](target, { pointerId: id, isPrimary: true, button: 0, pointerType: 'touch', clientX: 20, clientY: y })
}

function breakfast() {
  return screen.getByRole('button', { name: /Breakfast/ })
}

function slot(target: HTMLElement) {
  return target.closest<HTMLElement>('.recall-timeline-slot')!
}

afterEach(() => vi.restoreAllMocks())

describe('RecallTimeline', () => {
  it('keeps the original array index for selection and marks estimates', () => {
    const { onSelect, onChange } = setup()
    expect(screen.queryByText('Wake')).toBeNull()
    expect(breakfast()).toHaveAccessibleName('≈ Breakfast 08:00–08:30')
    pointer(breakfast(), 'pointerDown', 100)
    pointer(breakfast(), 'pointerUp', 102)
    fireEvent.click(breakfast(), { detail: 1 })
    fireEvent.keyDown(breakfast(), { key: 'Enter' })
    fireEvent.keyDown(breakfast(), { key: 'Enter', ctrlKey: true })
    fireEvent.keyDown(breakfast(), { key: 'Enter', metaKey: true })
    expect(onSelect).toHaveBeenCalledTimes(2)
    expect(onSelect).toHaveBeenNthCalledWith(1, 1)
    expect(onSelect).toHaveBeenNthCalledWith(2, 1)
    expect(onChange).not.toHaveBeenCalled()
  })

  it('captures a touch pointer, previews a snapped move and commits once without selecting', () => {
    const { onChange, onSelect } = setup()
    const button = breakfast()
    const capture = vi.fn()
    const release = vi.fn()
    Object.assign(button, { setPointerCapture: capture, hasPointerCapture: () => true, releasePointerCapture: release })
    pointer(button, 'pointerDown', 100)
    expect(capture).toHaveBeenCalledWith(7)
    pointer(button, 'pointerMove', 114, 8)
    expect(button).toHaveAccessibleName('≈ Breakfast 08:00–08:30')
    pointer(button, 'pointerMove', 111)
    expect(button).toHaveAccessibleName('≈ Breakfast 08:10–08:40')
    expect(onChange).not.toHaveBeenCalled()
    pointer(button, 'pointerUp', 114)
    pointer(button, 'lostPointerCapture', 114)
    fireEvent.click(button, { detail: 1 })
    expect(release).toHaveBeenCalledWith(7)
    expect(onSelect).not.toHaveBeenCalled()
    expect(onChange).toHaveBeenCalledExactlyOnceWith([wake, { ...meal, start: 490, end: 520, estimated: false }, work])
    expect(vi.mocked(onChange).mock.calls[0][0][0]).toBe(wake)
  })

  it.each([
    ['start', 21, { start: 495, end: 510 }],
    ['end', 70, { start: 480, end: 523 }],
    ['end', -70, { start: 480, end: 485 }],
  ] as const)('resizes the %s edge with snapping and clamps at the bounds', (edge, delta, span) => {
    const { onChange, onSelect } = setup({ maxMinute: 523 })
    const handle = slot(breakfast()).querySelector(`.recall-timeline-handle-${edge}`)!
    pointer(handle, 'pointerDown', 100)
    pointer(handle, 'pointerMove', 100 + delta)
    expect(onChange).not.toHaveBeenCalled()
    pointer(handle, 'pointerUp', 100 + delta)
    expect(onChange).toHaveBeenCalledExactlyOnceWith([wake, { ...meal, ...span, estimated: false }, work])
    expect(onSelect).not.toHaveBeenCalled()
  })

  it('preserves duration on both keyboard and pointer moves at the day limits', () => {
    const atStart = { ...meal, start: 0, end: 30 }
    const atLimit = { ...meal, start: 490, end: 520 }
    const { onChange, rerender, onSelect } = setup({ items: [atStart], maxMinute: 523 })
    fireEvent.keyDown(breakfast(), { key: 'ArrowUp' })
    expect(onChange).not.toHaveBeenCalled()
    fireEvent.keyDown(breakfast(), { key: 'ArrowDown' })
    expect(onChange).toHaveBeenNthCalledWith(1, [{ ...atStart, start: 5, end: 35, estimated: false }])
    rerender(<RecallTimeline items={[atLimit]} existing={[]} day={day} maxMinute={523} onChange={onChange} onSelect={onSelect} en disabled={false} />)
    fireEvent.keyDown(breakfast(), { key: 'ArrowDown' })
    expect(onChange).toHaveBeenNthCalledWith(2, [{ ...atLimit, start: 493, end: 523, estimated: false }])
    pointer(breakfast(), 'pointerDown', 100)
    pointer(breakfast(), 'pointerUp', 170)
    expect(onChange).toHaveBeenNthCalledWith(3, [{ ...atLimit, start: 493, end: 523, estimated: false }])
  })

  it('accounts for the scrolling parent during a captured drag', () => {
    const onChange = vi.fn()
    const { container } = render(<div data-testid="scroll-region" style={{ overflow: 'auto' }}>
      <RecallTimeline items={[meal]} existing={[]} maxMinute={1440} day={day} onChange={onChange} onSelect={vi.fn()} en disabled={false} />
    </div>)
    const axis = container.querySelector<HTMLElement>('.recall-timeline-axis')!
    let top = 50
    vi.spyOn(axis, 'getBoundingClientRect').mockImplementation(() => new DOMRect(0, top, 320, 250))
    pointer(breakfast(), 'pointerDown', 100)
    pointer(breakfast(), 'pointerMove', 107)
    expect(breakfast()).toHaveAccessibleName('≈ Breakfast 08:05–08:35')
    top -= 14
    fireEvent.scroll(screen.getByTestId('scroll-region'))
    expect(breakfast()).toHaveAccessibleName('≈ Breakfast 08:15–08:45')
    pointer(breakfast(), 'pointerUp', 107)
    expect(onChange).toHaveBeenCalledExactlyOnceWith([{ ...meal, start: 495, end: 525, estimated: false }])
  })

  it.each(['pointerCancel', 'lostPointerCapture'] as const)('discards the preview on %s', (type) => {
    const { onChange, onSelect } = setup()
    pointer(breakfast(), 'pointerDown', 100)
    pointer(breakfast(), 'pointerMove', 120)
    pointer(breakfast(), type, 120)
    expect(breakfast()).toHaveAccessibleName('≈ Breakfast 08:00–08:30')
    pointer(breakfast(), 'pointerUp', 120)
    fireEvent.click(breakfast(), { detail: 1 })
    expect(onChange).not.toHaveBeenCalled()
    expect(onSelect).not.toHaveBeenCalled()
  })

  it('lays out clipped cross-day records and overlapping drafts in separate lanes', () => {
    const previous = saved('Overnight', new Date(2026, 11, 14, 23), new Date(2026, 11, 15, 8, 15))
    const next = saved('Late shift', new Date(2026, 11, 15, 23), new Date(2026, 11, 16, 6))
    const outside = saved('Ends at midnight', new Date(2026, 11, 14, 22), new Date(2026, 11, 15))
    const { onChange, onSelect } = setup({
      items: [wake, meal, { ...work, start: 485, end: 515 }], existing: [previous, next, outside],
    })
    const overnight = screen.getByTitle('Overnight 00:00–08:15 (saved)')
    expect(screen.getByTitle('Late shift 23:00–24:00 (saved)')).toBeVisible()
    expect(screen.queryByText('Ends at midnight')).toBeNull()
    expect(new Set([slot(overnight).style.left, slot(breakfast()).style.left, slot(screen.getByRole('button', { name: /Work/ })).style.left]).size).toBe(3)
    pointer(overnight, 'pointerDown', 100)
    pointer(overnight, 'pointerUp', 200)
    fireEvent.click(overnight)
    expect(onChange).not.toHaveBeenCalled()
    expect(onSelect).not.toHaveBeenCalled()
  })

  it('cancels an in-progress edit when disabled and ignores subsequent input', () => {
    const items = [meal]
    const { rerender, onChange, onSelect } = setup({ items })
    pointer(breakfast(), 'pointerDown', 100)
    pointer(breakfast(), 'pointerMove', 121)
    rerender(<RecallTimeline items={items} existing={[]} day={day} maxMinute={1440} onChange={onChange} onSelect={onSelect} en={false} disabled />)
    expect(screen.getByRole('group', { name: '草稿时间轴' })).toBeVisible()
    expect(breakfast()).toBeDisabled()
    expect(breakfast()).toHaveAccessibleName('≈ Breakfast 08:00–08:30')
    pointer(breakfast(), 'pointerUp', 121)
    fireEvent.keyDown(breakfast(), { key: 'ArrowDown' })
    fireEvent.click(breakfast())
    expect(onChange).not.toHaveBeenCalled()
    expect(onSelect).not.toHaveBeenCalled()
  })

  it('adds no timeline height for a wake-only draft', () => {
    setup({ items: [wake] })
    expect(screen.queryByRole('group', { name: 'Draft timeline' })).toBeNull()
  })
})
