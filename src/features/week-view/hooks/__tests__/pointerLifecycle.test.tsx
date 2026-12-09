import { useRef } from 'react'
import { act, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { CalendarEvent } from '@/domain/event'
import { useEventDrag } from '../useEventDrag'
import { useDragToResize } from '../useDragToResize'

const start = new Date(2026, 5, 22, 9).getTime()
const event: CalendarEvent = {
  id: 'drag-1', title: 'test', color: 'accent', categoryId: 'accent',
  startTime: start, endTime: start + 3_600_000, createdAt: 0, updatedAt: 0,
}
const dates = [new Date(2026, 5, 22)]

function DragHarness({ onCommit }: { onCommit: (id: string, start: number, end: number) => void }) {
  const gridRef = useRef<HTMLDivElement>(null)
  const drag = useEventDrag({ event, visibleDateRange: dates, gridRef, onDragStart: () => {}, onCommit, onCancel: () => {} })
  return <div ref={gridRef} data-testid="grid"><div /><div><button onPointerDown={drag.onPointerDown}>move</button></div></div>
}

function ResizeHarness({ onCommit }: { onCommit: (start: number, end: number) => void }) {
  const gridRef = useRef<HTMLDivElement>(null)
  const eventBlockRef = useRef<HTMLDivElement>(null)
  const resize = useDragToResize({
    eventId: event.id, originalStartTime: event.startTime, originalEndTime: event.endTime,
    columnDate: dates[0], gridRef, eventBlockRef,
    onResizeStart: () => {}, onResizeEnd: onCommit, onResizeCancel: () => {},
  })
  return <div ref={gridRef} data-testid="grid"><div /><div><div><div ref={eventBlockRef}><button onPointerDown={resize.onPointerDown}>resize</button></div></div></div></div>
}

beforeEach(() => {
  vi.stubGlobal('PointerEvent', MouseEvent)
  vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockReturnValue(new DOMRect(0, 0, 700, 1440))
  Object.defineProperty(HTMLElement.prototype, 'setPointerCapture', { configurable: true, value: () => {} })
})
afterEach(() => {
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
  Reflect.deleteProperty(HTMLElement.prototype, 'setPointerCapture')
})

describe.each([
  ['move', DragHarness, 'dragging-event'],
  ['resize', ResizeHarness, 'resizing-event'],
] as const)('%s pointer lifecycle', (label, Harness, bodyClass) => {
  it('uses the latest committed callback during an active gesture', () => {
    const first = vi.fn()
    const latest = vi.fn()
    const view = render(<Harness onCommit={first} />)
    fireEvent.pointerDown(screen.getByRole('button', { name: label }), { button: 0, clientX: 100, clientY: 540 })
    fireEvent.pointerMove(document, { clientX: 100, clientY: 600 })
    expect(document.body).toHaveClass(bodyClass)
    view.rerender(<Harness onCommit={latest} />)
    fireEvent.pointerUp(document, { clientX: 100, clientY: 660 })
    expect(first).not.toHaveBeenCalled()
    expect(latest).toHaveBeenCalledOnce()
    expect(document.body).not.toHaveClass(bodyClass)
  })

  it('removes document listeners on unmount before the pointer is released', () => {
    const onCommit = vi.fn()
    const view = render(<Harness onCommit={onCommit} />)
    const remove = vi.spyOn(document, 'removeEventListener')
    fireEvent.pointerDown(screen.getByRole('button', { name: label }), { button: 0, clientX: 100, clientY: 540 })
    fireEvent.pointerMove(document, { clientX: 100, clientY: 600 })
    act(() => { view.unmount() })
    for (const type of ['pointermove', 'pointerup', 'pointercancel', 'keydown']) {
      expect(remove).toHaveBeenCalledWith(type, expect.any(Function))
    }
    fireEvent.pointerUp(document, { clientX: 100, clientY: 660 })
    expect(onCommit).not.toHaveBeenCalled()
    expect(document.body).not.toHaveClass(bodyClass)
  })
})
