import { act, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { DayLocationPickerDialog } from '../DayLocationPickerDialog'
import { useLocationStore } from '@/stores/locationStore'
import { useAppSettingsStore } from '@/stores/settingsStore'

const originalLocationState = useLocationStore.getState()
const originalSettingsState = useAppSettingsStore.getState()

function setup() {
  const setDayLocation = vi.fn<typeof originalLocationState.setDayLocation>()
  const onClose = vi.fn()
  useLocationStore.setState({ savedCities: [], setDayLocation })
  useAppSettingsStore.setState({
    settings: { ...originalSettingsState.settings, language: 'zh' },
  })
  render(<DayLocationPickerDialog date={1000} onClose={onClose} />)
  const input = screen.getByRole('textbox')
  fireEvent.change(input, { target: { value: '杭州' } })
  return { setDayLocation, onClose, input }
}

beforeEach(() => {
  useLocationStore.setState(originalLocationState)
})

afterEach(() => {
  act(() => {
    useLocationStore.setState(originalLocationState)
    useAppSettingsStore.setState(originalSettingsState)
  })
})

describe('DayLocationPickerDialog persistence', () => {
  it('keeps input and shows the rejection, then permits retry', async () => {
    const { setDayLocation, onClose, input } = setup()
    setDayLocation.mockRejectedValueOnce(new Error('磁盘已满')).mockResolvedValueOnce(undefined)

    fireEvent.keyDown(input, { key: 'Enter' })
    expect(await screen.findByRole('alert')).toHaveTextContent('磁盘已满')
    expect(onClose).not.toHaveBeenCalled()
    expect(input).toHaveValue('杭州')

    fireEvent.keyDown(input, { key: 'Enter' })
    await waitFor(() => expect(onClose).toHaveBeenCalledOnce())
    expect(setDayLocation).toHaveBeenCalledTimes(2)
    expect(setDayLocation).toHaveBeenLastCalledWith(1000, '杭州')
  })

  it('serializes repeated Enter presses until persistence finishes', async () => {
    const { setDayLocation, onClose, input } = setup()
    let finish: () => void = () => { throw new Error('save was not started') }
    setDayLocation.mockImplementation(() => new Promise<void>((resolve) => { finish = resolve }))

    fireEvent.keyDown(input, { key: 'Enter' })
    fireEvent.keyDown(input, { key: 'Enter' })
    expect(setDayLocation).toHaveBeenCalledOnce()
    expect(onClose).not.toHaveBeenCalled()

    await act(async () => { finish() })
    expect(onClose).toHaveBeenCalledOnce()
  })
})
