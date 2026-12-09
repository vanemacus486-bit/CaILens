import { describe, it, expect, vi, beforeAll } from 'vitest'
import { useState } from 'react'
import { render, screen, fireEvent, waitFor } from '@testing-library/react'
import { EventNotePopover } from '../EventNotePopover'
import { EVENT_NOTE_MAX_LENGTH } from '@/domain/eventNote'
import type { CalendarEvent } from '@/domain/event'

beforeAll(() => {
  // Radix 的虚拟锚点只需要一个可 focus 的 DOM 元素
  const anchor = document.createElement('div')
  anchor.tabIndex = 0
  document.body.appendChild(anchor)
})

function makeEvent(over: Partial<CalendarEvent> = {}): CalendarEvent {
  return {
    id: 'e1',
    title: '测试事件',
    startTime: new Date(2026, 3, 20, 9, 0).getTime(),
    endTime: new Date(2026, 3, 20, 9, 15).getTime(),
    color: 'accent',
    categoryId: 'accent',
    createdAt: 0,
    updatedAt: 0,
    ...over,
  }
}

function renderPopover(event: CalendarEvent, overrides: { onSave?: (n: string | undefined) => void; onClose?: () => void } = {}) {
  const anchor = document.createElement('div')
  anchor.tabIndex = 0
  document.body.appendChild(anchor)
  const onSave = overrides.onSave ?? vi.fn()
  const onClose = overrides.onClose ?? vi.fn()
  render(
    <EventNotePopover event={event} anchorEl={anchor} onSave={onSave} onClose={onClose} />,
  )
  const textarea = screen.getByRole('textbox', { name: '注释' }) as HTMLTextAreaElement
  return { textarea, onSave, onClose, anchor }
}

describe('EventNotePopover', () => {
  it('prefills the existing note and focuses the input', async () => {
    const { textarea } = renderPopover(makeEvent({ description: '已写好的注释' }))
    expect(textarea.value).toBe('已写好的注释')
    await waitFor(() => expect(document.activeElement).toBe(textarea))
  })

  it('saves the trimmed note on Enter', () => {
    const { textarea, onSave } = renderPopover(makeEvent())
    textarea.value = ''
    fireEvent.change(textarea, { target: { value: '  新注释  ' } })
    fireEvent.keyDown(textarea, { key: 'Enter' })
    expect(onSave).toHaveBeenCalledTimes(1)
    expect(onSave).toHaveBeenCalledWith('新注释')
  })

  it('inserts a newline on Shift+Enter instead of saving', () => {
    const { textarea, onSave } = renderPopover(makeEvent())
    fireEvent.change(textarea, { target: { value: '第一行' } })
    fireEvent.keyDown(textarea, { key: 'Enter', shiftKey: true })
    expect(onSave).not.toHaveBeenCalled()
  })

  it('does not save while an IME composition is active', () => {
    const { textarea, onSave } = renderPopover(makeEvent())
    fireEvent.change(textarea, { target: { value: '拼音候选' } })
    fireEvent.keyDown(textarea, { key: 'Enter', isComposing: true })
    expect(onSave).not.toHaveBeenCalled()
  })

  it('saves undefined when the note is cleared', () => {
    const { textarea, onSave } = renderPopover(makeEvent({ description: '旧注释' }))
    fireEvent.change(textarea, { target: { value: '   ' } })
    fireEvent.click(screen.getByRole('button', { name: '保存' }))
    expect(onSave).toHaveBeenCalledWith(undefined)
  })

  it('closes on Escape and returns focus to the block', async () => {
    const anchor = document.createElement('div')
    anchor.tabIndex = 0
    document.body.appendChild(anchor)
    const onClose = vi.fn()

    // 真实流程里父组件在关闭时卸载弹层，焦点回收发生在卸载那一刻
    function Harness() {
      const [open, setOpen] = useState(true)
      if (!open) return null
      return (
        <EventNotePopover
          event={makeEvent()}
          anchorEl={anchor}
          onSave={vi.fn()}
          onClose={() => { onClose(); setOpen(false) }}
        />
      )
    }

    render(<Harness />)
    await waitFor(() => expect(document.activeElement).toBe(screen.getByRole('textbox', { name: '注释' })))
    fireEvent.keyDown(document.activeElement ?? document.body, { key: 'Escape' })
    expect(onClose).toHaveBeenCalledTimes(1)
    await waitFor(() => expect(document.activeElement).toBe(anchor))
  })

  it('closes without saving when cancelled', () => {
    const { textarea, onSave, onClose } = renderPopover(makeEvent())
    fireEvent.change(textarea, { target: { value: '不想保存' } })
    fireEvent.click(screen.getByRole('button', { name: '取消' }))
    expect(onClose).toHaveBeenCalledTimes(1)
    expect(onSave).not.toHaveBeenCalled()
  })

  it('caps input length', () => {
    const { textarea } = renderPopover(makeEvent())
    expect(textarea.maxLength).toBe(EVENT_NOTE_MAX_LENGTH)
  })
})
