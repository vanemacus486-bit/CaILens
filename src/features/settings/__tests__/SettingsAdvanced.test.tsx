import { beforeEach, describe, expect, it, vi } from 'vitest'
import { cleanup, render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { SettingsAdvanced } from '../SettingsAdvanced'
import { useDesktopSettingsStore } from '@/stores/desktopSettingsStore'
import * as native from '@/data/desktopSettings'
import { isTauriDesktop } from '@/lib/platform'

vi.mock('@/data/desktopSettings', () => ({
  getCliStatus: vi.fn(), getHardwareAcceleration: vi.fn(),
  setCliEnabled: vi.fn(), setHardwareAcceleration: vi.fn(),
}))
vi.mock('@/lib/platform', () => ({ isTauriDesktop: vi.fn() }))
vi.mock('@/lib/appUpdate', () => ({ relaunchApp: vi.fn() }))
import { relaunchApp } from '@/lib/appUpdate'

const cli: native.CliStatus = {
  supported: true, enabled: false, installed: false, canEnable: true,
  nodeAvailable: true, resourcesAvailable: true, restartTerminal: false,
}

beforeEach(() => {
  cleanup()
  vi.resetAllMocks()
  useDesktopSettingsStore.setState({
    cli: null, hardware: null, cliError: null, hardwareError: null,
    cliBusy: false, hardwareBusy: false,
  })
  vi.mocked(isTauriDesktop).mockReturnValue(true)
  vi.mocked(native.getCliStatus).mockResolvedValue(cli)
  vi.mocked(native.getHardwareAcceleration).mockResolvedValue({ supported: true, enabled: true, restartRequired: false })
})

describe('关于页高级设置', () => {
  it('网页显示适用范围且禁用原生开关，不调用桌面命令', () => {
    vi.mocked(isTauriDesktop).mockReturnValue(false)
    render(<SettingsAdvanced />)
    expect(screen.getByRole('switch', { name: '开启命令行' })).toBeDisabled()
    expect(screen.getByRole('switch', { name: '硬件加速' })).toBeDisabled()
    expect(screen.getByText(/仅适用于 Windows 桌面应用/)).toBeInTheDocument()
    expect(native.getCliStatus).not.toHaveBeenCalled()
  })

  it('开启命令行后显示真实状态与终端用法', async () => {
    vi.mocked(native.setCliEnabled).mockResolvedValue({ ...cli, enabled: true, installed: true, restartTerminal: true, commandPath: 'C:\\CLI\\cailens.cmd' })
    render(<SettingsAdvanced />)
    const toggle = screen.getByRole('switch', { name: '开启命令行' })
    await waitFor(() => expect(toggle).toBeEnabled())
    await userEvent.click(toggle)
    expect(native.setCliEnabled).toHaveBeenCalledWith(true)
    await waitFor(() => expect(toggle).toHaveAttribute('aria-checked', 'true'))
    expect(screen.getByText('cailens help')).toBeInTheDocument()
  })

  it('硬件加速保存后显示重启提示，恢复原值后清除待重启状态', async () => {
    vi.mocked(native.setHardwareAcceleration)
      .mockResolvedValueOnce({ supported: true, enabled: false, restartRequired: true })
      .mockResolvedValueOnce({ supported: true, enabled: true, restartRequired: false })
    render(<SettingsAdvanced />)
    const toggle = screen.getByRole('switch', { name: '硬件加速' })
    await waitFor(() => expect(toggle).toBeEnabled())
    await userEvent.click(toggle)
    await screen.findByText('已保存，完全退出并重新打开 CaILens 后生效。')
    expect(toggle).toHaveAttribute('aria-checked', 'false')
    await userEvent.click(toggle)
    await waitFor(() => expect(toggle).toHaveAttribute('aria-checked', 'true'))
    expect(screen.queryByText('已保存，完全退出并重新打开 CaILens 后生效。')).not.toBeInTheDocument()
  })

  it('待重启时调用原生重启入口，失败后显示错误且可以重试', async () => {
    vi.mocked(native.getHardwareAcceleration).mockResolvedValue({ supported: true, enabled: false, restartRequired: true })
    vi.mocked(relaunchApp).mockRejectedValueOnce(new Error('restart denied')).mockResolvedValueOnce(undefined)
    render(<SettingsAdvanced />)
    const button = await screen.findByRole('button', { name: '立即重启' })
    await userEvent.click(button)
    expect(relaunchApp).toHaveBeenCalledTimes(1)
    expect(await screen.findByRole('alert')).toHaveTextContent('restart denied')
    await userEvent.click(button)
    expect(relaunchApp).toHaveBeenCalledTimes(2)
    expect(screen.queryByRole('alert')).not.toBeInTheDocument()
  })

  it('一项读取失败时另一项仍可用，并提供重试', async () => {
    vi.mocked(native.getCliStatus).mockRejectedValue(new Error('CLI_REGISTRY: read failed'))
    render(<SettingsAdvanced />)
    expect(await screen.findByRole('alert')).toHaveTextContent('CLI_REGISTRY')
    expect(screen.getByRole('switch', { name: '开启命令行' })).toBeDisabled()
    await waitFor(() => expect(screen.getByRole('switch', { name: '硬件加速' })).toBeEnabled())
    vi.mocked(native.getCliStatus).mockResolvedValue(cli)
    await userEvent.click(screen.getByRole('button', { name: '重新检查' }))
    await waitFor(() => expect(screen.queryByRole('alert')).not.toBeInTheDocument())
  })

  it('已注册但运行时失效的命令行仍能关闭并撤销注册', async () => {
    vi.mocked(native.getCliStatus).mockResolvedValue({ ...cli, installed: true, canEnable: false, nodeAvailable: false, reason: 'CLI_NODE: missing' })
    vi.mocked(native.setCliEnabled).mockResolvedValue({ ...cli, canEnable: false, nodeAvailable: false })
    render(<SettingsAdvanced />)
    const toggle = screen.getByRole('switch', { name: '开启命令行' })
    await waitFor(() => expect(toggle).toBeEnabled())
    expect(toggle).toHaveAttribute('aria-checked', 'true')
    await userEvent.click(toggle)
    expect(native.setCliEnabled).toHaveBeenCalledWith(false)
    await waitFor(() => expect(toggle).toHaveAttribute('aria-checked', 'false'))
  })

  it('写入失败保留实际开关状态并呈现错误', async () => {
    vi.mocked(native.setHardwareAcceleration).mockRejectedValue(new Error('disk full'))
    render(<SettingsAdvanced />)
    const toggle = screen.getByRole('switch', { name: '硬件加速' })
    await waitFor(() => expect(toggle).toBeEnabled())
    await userEvent.click(toggle)
    expect(await screen.findByRole('alert')).toHaveTextContent('disk full')
    expect(toggle).toHaveAttribute('aria-checked', 'true')
  })
})
