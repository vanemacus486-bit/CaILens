import { create } from 'zustand'
import {
  getCliStatus,
  getHardwareAcceleration,
  setCliEnabled,
  setHardwareAcceleration,
} from '@/data/desktopSettings'
import type { CliStatus, HardwareAccelerationStatus } from '@/data/desktopSettings'

interface DesktopSettingsState {
  cli: CliStatus | null
  hardware: HardwareAccelerationStatus | null
  cliError: string | null
  hardwareError: string | null
  cliBusy: boolean
  hardwareBusy: boolean
  load: () => Promise<void>
  toggleCli: (enabled: boolean) => Promise<void>
  toggleHardware: (enabled: boolean) => Promise<void>
}

function message(error: unknown): string {
  return error instanceof Error ? error.message : String(error)
}

/** Machine-local native settings deliberately stay outside exported/synced app data. */
export const useDesktopSettingsStore = create<DesktopSettingsState>()((set, get) => ({
  cli: null,
  hardware: null,
  cliError: null,
  hardwareError: null,
  cliBusy: false,
  hardwareBusy: false,
  load: async () => {
    if (get().cliBusy || get().hardwareBusy) return
    set({ cliBusy: true, hardwareBusy: true, cliError: null, hardwareError: null })
    await Promise.all([
      getCliStatus().then(
        (cli) => set({ cli, cliBusy: false }),
        (error: unknown) => set({ cliError: message(error), cliBusy: false }),
      ),
      getHardwareAcceleration().then(
        (hardware) => set({ hardware, hardwareBusy: false }),
        (error: unknown) => set({ hardwareError: message(error), hardwareBusy: false }),
      ),
    ])
  },
  toggleCli: async (enabled) => {
    if (get().cliBusy) return
    set({ cliBusy: true, cliError: null })
    try {
      const cli = await setCliEnabled(enabled)
      set({ cli })
    } catch (error) {
      set({ cliError: message(error) })
      // A failed PATH update may follow a successful file write. Re-read reality.
      try { set({ cli: await getCliStatus() }) } catch (readError) {
        set({ cliError: `${message(error)}; ${message(readError)}` })
      }
    } finally {
      set({ cliBusy: false })
    }
  },
  toggleHardware: async (enabled) => {
    if (get().hardwareBusy) return
    set({ hardwareBusy: true, hardwareError: null })
    try {
      const hardware = await setHardwareAcceleration(enabled)
      set({ hardware })
    } catch (error) {
      set({ hardwareError: message(error) })
      try { set({ hardware: await getHardwareAcceleration() }) } catch (readError) {
        set({ hardwareError: `${message(error)}; ${message(readError)}` })
      }
    } finally {
      set({ hardwareBusy: false })
    }
  },
}))
