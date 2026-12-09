import { fireEvent, render, screen } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'
import { DragSortableList } from '../DragSortableList'

function setup() {
  const onReorder = vi.fn()
  render(
    <DragSortableList items={['a', 'b', 'c', 'd']} keyExtractor={(id) => id} onReorder={onReorder}>
      {(id, _index, { dragEventHandlers, isDragging, isDragOver, dropPosition }) => (
        <div key={id} data-testid={id} data-dragging={isDragging} data-over={isDragOver} data-position={dropPosition} {...dragEventHandlers}>{id}</div>
      )}
    </DragSortableList>,
  )
  for (const id of ['a', 'b', 'c', 'd']) {
    vi.spyOn(screen.getByTestId(id), 'getBoundingClientRect').mockReturnValue(new DOMRect(0, 0, 100, 100))
  }
  const dataTransfer = { effectAllowed: '', dropEffect: '', setDragImage: vi.fn() }
  return { onReorder, dataTransfer }
}

function dragOver(target: HTMLElement, y: number, dataTransfer: object) {
  // jsdom has no native DragEvent implementation; supply its pointer coordinate explicitly.
  const event = new MouseEvent('dragover', { bubbles: true, cancelable: true, clientY: y })
  Object.defineProperty(event, 'dataTransfer', { value: dataTransfer })
  fireEvent(target, event)
}

describe('DragSortableList', () => {
  it.each([
    ['a', 'c', 75, ['b', 'c', 'a', 'd']],
    ['a', 'c', 25, ['b', 'a', 'c', 'd']],
    ['d', 'b', 75, ['a', 'b', 'd', 'c']],
    ['d', 'b', 25, ['a', 'd', 'b', 'c']],
  ] as const)('moves %s to the requested half of %s (%s)', (source, target, y, expected) => {
    const { onReorder, dataTransfer } = setup()
    const from = screen.getByTestId(source)
    const to = screen.getByTestId(target)
    fireEvent.dragStart(from, { dataTransfer })
    expect(from).toHaveAttribute('data-dragging', 'true')
    dragOver(to, y, dataTransfer)
    expect(to).toHaveAttribute('data-over', 'true')
    expect(to).toHaveAttribute('data-position', y < 50 ? 'before' : 'after')
    fireEvent.drop(to, { dataTransfer })
    expect(onReorder).toHaveBeenCalledExactlyOnceWith([...expected])
    expect(from).toHaveAttribute('data-dragging', 'false')
    expect(to).toHaveAttribute('data-over', 'false')
  })

  it('cancels without reordering and clears the rendered indicator', () => {
    const { onReorder, dataTransfer } = setup()
    fireEvent.dragStart(screen.getByTestId('a'), { dataTransfer })
    dragOver(screen.getByTestId('b'), 75, dataTransfer)
    fireEvent.dragEnd(screen.getByTestId('a'), { dataTransfer })
    expect(onReorder).not.toHaveBeenCalled()
    expect(screen.getByTestId('a')).toHaveAttribute('data-dragging', 'false')
    expect(screen.getByTestId('b')).not.toHaveAttribute('data-position')
  })
})
