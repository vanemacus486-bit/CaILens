import { afterEach, describe, expect, it } from 'vitest'
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { MemoryRouter, useLocation } from 'react-router-dom'
import { useStatsDateNavigation } from '../useStatsDateNavigation'
import { _resetRegistry, registerPlugin } from '@/plugins/registry'
import { useAppSettingsStore } from '@/stores/settingsStore'
import { reviewTrendPlugin } from '@/plugins/review-trend'

const settings = useAppSettingsStore.getState().settings
function Probe() {
  const open = useStatsDateNavigation()
  const location = useLocation()
  return <><button onClick={() => open(new Date(2026, 10, 23))}>回查</button>
    <output>{location.pathname}{location.search}</output></>
}
afterEach(() => { cleanup(); _resetRegistry(); useAppSettingsStore.setState({ settings }) })

describe('stats date destination availability', () => {
  it.each([true, false])('uses actual route availability with trend enabled=%s', (enabled) => {
    registerPlugin(reviewTrendPlugin)
    useAppSettingsStore.setState({ settings: { ...settings, enabledPlugins: { 'review-trend': enabled } } })
    render(<MemoryRouter><Probe /></MemoryRouter>)
    fireEvent.click(screen.getByRole('button', { name: '回查' }))
    expect(screen.getByRole('status')).toHaveTextContent(enabled
      ? '/stats/log?date=2026-11-23'
      : '/week?date=2026-11-23&week=2026-11-23&view=week')
    expect(screen.getByRole('status').textContent).not.toContain('openEvent')
  })
  it('falls back when no log route has been registered', () => {
    render(<MemoryRouter><Probe /></MemoryRouter>)
    fireEvent.click(screen.getByRole('button', { name: '回查' }))
    expect(screen.getByRole('status')).toHaveTextContent('/week?date=2026-11-23&week=2026-11-23&view=week')
  })
})
