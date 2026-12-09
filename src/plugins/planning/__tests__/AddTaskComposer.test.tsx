import { act, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { AddTaskComposer, type AddTaskComposerProps } from '../AddTaskComposer'

beforeEach(() => {
  // Focus/scroll geometry is covered in browser checks, not this persistence test.
  vi.spyOn(window, 'requestAnimationFrame').mockReturnValue(0)
})
afterEach(() => { vi.restoreAllMocks() })

function setup() {
  const onSave = vi.fn<AddTaskComposerProps['onSave']>()
  const onOpenChange = vi.fn()
  render(<AddTaskComposer open onSave={onSave} onOpenChange={onOpenChange} />)
  fireEvent.change(screen.getByPlaceholderText('标题'), { target: { value: '写回归测试' } })
  fireEvent.change(screen.getByPlaceholderText('详细信息'), { target: { value: '保留失败输入' } })
  return { onSave, onOpenChange }
}

describe('AddTaskComposer persistence', () => {
  it('preserves title and details on failure, then resets only after successful retry', async () => {
    const { onSave } = setup()
    onSave.mockRejectedValueOnce(new Error('磁盘不可写')).mockResolvedValueOnce(undefined)
    fireEvent.click(screen.getByRole('button', { name: '保存' }))

    expect(await screen.findByRole('alert')).toHaveTextContent('磁盘不可写')
    expect(screen.getByPlaceholderText('标题')).toHaveValue('写回归测试')
    expect(screen.getByPlaceholderText('详细信息')).toHaveValue('保留失败输入')

    fireEvent.click(screen.getByRole('button', { name: '保存' }))
    await waitFor(() => expect(screen.getByPlaceholderText('标题')).toHaveValue(''))
    expect(screen.getByPlaceholderText('详细信息')).toHaveValue('')
    expect(screen.queryByRole('alert')).not.toBeInTheDocument()
    expect(onSave).toHaveBeenCalledTimes(2)
  })

  it('ignores repeated Enter and Escape while awaiting the write', async () => {
    const { onSave, onOpenChange } = setup()
    let finish: () => void = () => { throw new Error('save did not start') }
    onSave.mockImplementation(() => new Promise<void>((resolve) => { finish = resolve }))
    const input = screen.getByPlaceholderText('标题')
    fireEvent.keyDown(input, { key: 'Enter' })
    fireEvent.keyDown(input, { key: 'Enter' })
    fireEvent.keyDown(input, { key: 'Escape' })

    expect(onSave).toHaveBeenCalledOnce()
    expect(onOpenChange).not.toHaveBeenCalled()
    expect(input).toHaveValue('写回归测试')
    expect(input).toBeDisabled()
    await act(async () => { finish() })
    expect(input).toHaveValue('')
    expect(input).not.toBeDisabled()
  })
})
