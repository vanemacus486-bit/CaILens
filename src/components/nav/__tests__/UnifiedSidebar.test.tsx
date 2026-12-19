import { afterEach, describe, expect, it } from 'vitest'
import { cleanup, render, screen } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import { UnifiedSidebar } from '../UnifiedSidebar'
import { useProfileStore } from '@/stores/profileStore'
import { useUIStore } from '@/stores/uiStore'

const originalProfileState = useProfileStore.getState()
const originalUIState = useUIStore.getState()

afterEach(() => {
  cleanup()
  useProfileStore.setState({ profile: originalProfileState.profile })
  useUIStore.setState({ openSettings: originalUIState.openSettings })
})

describe('UnifiedSidebar footer', () => {
  it('keeps only the settings entry and no account avatar in the expanded sidebar footer', () => {
    useProfileStore.setState({
      profile: { ...originalProfileState.profile, name: '测试用户', avatar: '🐱' },
    })
    const { container } = render(
      <MemoryRouter initialEntries={['/week']}>
        <UnifiedSidebar />
      </MemoryRouter>,
    )

    const footer = container.querySelector('.week-ledger-footer')
    expect(footer).not.toBeNull()
    expect(footer!.querySelectorAll('button')).toHaveLength(1)
    expect(screen.getByRole('button', { name: '设置' })).toBeInTheDocument()
    expect(screen.queryByText('测试用户')).not.toBeInTheDocument()
    expect(screen.queryByText('🐱')).not.toBeInTheDocument()
  })
})
