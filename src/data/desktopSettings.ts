import { invoke } from '@tauri-apps/api/core'

export interface HardwareAccelerationStatus {
  supported: boolean
  enabled: boolean
  restartRequired: boolean
}

export interface CliStatus {
  supported: boolean
  enabled: boolean
  installed: boolean
  canEnable: boolean
  nodeAvailable: boolean
  nodePath?: string | null
  nodeVersion?: string | null
  resourcesAvailable: boolean
  commandPath?: string | null
  reason?: string | null
  restartTerminal: boolean
}

export function getHardwareAcceleration(): Promise<HardwareAccelerationStatus> {
  return invoke('get_hardware_acceleration')
}

export function setHardwareAcceleration(enabled: boolean): Promise<HardwareAccelerationStatus> {
  return invoke('set_hardware_acceleration', { enabled })
}

export function getCliStatus(): Promise<CliStatus> {
  return invoke('cli_status')
}

export function setCliEnabled(enabled: boolean): Promise<CliStatus> {
  return invoke(enabled ? 'cli_enable' : 'cli_disable')
}
