import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { AccountMenu } from '../AccountMenu'
import { useAppSettingsStore } from '@/stores/settingsStore'
import { useProfileStore } from '@/stores/profileStore'
import { useUIStore } from '@/stores/uiStore'

const originalSettingsState = useAppSettingsStore.getState()
const originalProfileState = useProfileStore.getState()
const originalUIState = useUIStore.getState()

let openSettings: ReturnType<typeof vi.fn<typeof originalUIState.openSettings>>
let setTheme: ReturnType<typeof vi.fn<typeof originalSettingsState.setTheme>>
let setLanguage: ReturnType<typeof vi.fn<typeof originalSettingsState.setLanguage>>

beforeEach(() => {
  openSettings = vi.fn<typeof originalUIState.openSettings>(async () => {})
  setTheme = vi.fn<typeof originalSettingsState.setTheme>(async () => {})
  setLanguage = vi.fn<typeof originalSettingsState.setLanguage>(async () => {})
  useUIStore.setState({ openSettings })
  useAppSettingsStore.setState({
    settings: { ...originalSettingsState.settings, language: 'zh', theme: 'light' },
    setTheme,
    setLanguage,
  })
  useProfileStore.setState({
    profile: { ...originalProfileState.profile, name: '测试用户', avatar: '🐱' },
  })
})

afterEach(() => {
  cleanup()
  useUIStore.setState({
    openSettings: originalUIState.openSettings,
  })
  useAppSettingsStore.setState({
    settings: originalSettingsState.settings,
    setTheme: originalSettingsState.setTheme,
    setLanguage: originalSettingsState.setLanguage,
  })
  useProfileStore.setState({
    profile: originalProfileState.profile,
  })
})

function hoverSidebarSettings() {
  render(<AccountMenu variant="sidebar" />)
  const trigger = screen.getByRole('button', { name: '设置' })
  const zone = screen.getByTestId('sidebar-settings-trigger-zone')
  fireEvent.mouseEnter(zone)
  return { trigger, zone }
}

describe('AccountMenu sidebar settings trigger', () => {
  it('shows only settings, no avatar or profile name, and opens settings on click', () => {
    render(<AccountMenu variant="sidebar" />)

    const trigger = screen.getByRole('button', { name: '设置' })
    expect(screen.queryByText('测试用户')).not.toBeInTheDocument()
    expect(screen.queryByText('🐱')).not.toBeInTheDocument()

    fireEvent.click(trigger)
    expect(openSettings).toHaveBeenCalledTimes(1)
    expect(openSettings).toHaveBeenCalledWith()
  })

  it('hovering settings opens the appearance/language card and hides the settings label', () => {
    const { trigger } = hoverSidebarSettings()
    const card = screen.getByTestId('sidebar-settings-card')

    expect(card).toBeInTheDocument()
    expect(screen.getByRole('button', { name: '外观' })).toBeInTheDocument()
    expect(screen.getByRole('button', { name: '语言' })).toBeInTheDocument()
    expect(trigger).toHaveAttribute('aria-expanded', 'true')

    // 浮卡里没有重复的设置行
    expect(screen.getAllByRole('button', { name: '设置' })).toHaveLength(1)
    expect(screen.getByText('设置')).not.toBeVisible()
  })

  it('keeps the card open while moving into it, then closes and restores the label on leave', async () => {
    const { trigger } = hoverSidebarSettings()
    const card = screen.getByTestId('sidebar-settings-card')

    fireEvent.mouseLeave(screen.getByTestId('sidebar-settings-trigger-zone'))
    fireEvent.mouseEnter(card)
    await act(async () => { await new Promise((resolve) => setTimeout(resolve, 180)) })
    expect(screen.getByRole('button', { name: '外观' })).toBeInTheDocument()
    expect(screen.getByText('设置')).not.toBeVisible()

    fireEvent.mouseLeave(card)
    await waitFor(() => {
      expect(screen.queryByTestId('sidebar-settings-card')).not.toBeInTheDocument()
    })
    expect(trigger).toHaveAttribute('aria-expanded', 'false')
    expect(screen.getByText('设置')).toBeVisible()
  })

  it('keeps appearance and language operations working in the hover card', () => {
    hoverSidebarSettings()

    const appearance = screen.getByRole('button', { name: '外观' })
    fireEvent.mouseEnter(appearance.parentElement!)
    fireEvent.click(screen.getByRole('button', { name: '深色' }))
    expect(setTheme).toHaveBeenCalledWith('dark')

    const language = screen.getByRole('button', { name: '语言' })
    fireEvent.mouseEnter(language.parentElement!)
    fireEvent.click(screen.getByRole('button', { name: 'English' }))
    expect(setLanguage).toHaveBeenCalledWith('en')
  })

  it('clicking settings while the card is open closes the card and opens settings', () => {
    const { trigger } = hoverSidebarSettings()
    expect(screen.getByTestId('sidebar-settings-card')).toBeInTheDocument()

    fireEvent.click(trigger)
    expect(openSettings).toHaveBeenCalledTimes(1)
    expect(screen.queryByTestId('sidebar-settings-card')).not.toBeInTheDocument()
    expect(screen.getByText('设置')).toBeVisible()
  })
})

describe('AccountMenu bar variant', () => {
  it('keeps the account avatar entry and its settings row in the popover', async () => {
    render(<AccountMenu variant="bar" />)

    const trigger = screen.getByRole('button', { name: '账户' })
    expect(trigger).toBeInTheDocument()
    fireEvent.click(trigger)

    expect(await screen.findByRole('button', { name: /设置/ })).toBeInTheDocument()
  })
})
