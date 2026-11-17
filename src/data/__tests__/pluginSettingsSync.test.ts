import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { AppSettings } from '@/domain/settings'
import { DEFAULT_SETTINGS } from '@/domain/settings'

const disk = vi.hoisted(() => ({ read: vi.fn(), write: vi.fn() }))
vi.mock('../tauriFs', async (original) => ({
  ...await original<typeof import('../tauriFs')>(),
  readTextFile: disk.read,
  writeTextFile: disk.write,
}))

import { FileSystemAdapter } from '../adapters/FileSystemAdapter'
import { SettingsRepository } from '../settingsRepository'
import { initRepositories } from '../getRepositories'
import { useAppSettingsStore } from '@/stores/settingsStore'
import { _resetRegistry, registerPlugins, collectDomains, collectRoutes, collectDomainViews } from '@/plugins/registry'

const envelope = (settings: AppSettings) => JSON.stringify({ type: 'settings', schemaVersion: 1, data: settings })

beforeEach(() => {
  vi.resetAllMocks()
  disk.write.mockResolvedValue(undefined)
})

describe('desktop plugin settings across independent window caches', () => {
  it('broadcast refresh reads the saved file before querying the main-window repository', async () => {
    const main = new FileSystemAdapter()
    const settingsWindow = new FileSystemAdapter()
    main.setRootPath('/data')
    settingsWindow.setRootPath('/data')
    const before = { ...DEFAULT_SETTINGS, enabledPlugins: { planning: true, review: true } }
    const after = { ...before, enabledPlugins: { planning: false, review: true } }
    await main.settings.put(before)
    await settingsWindow.settings.put(before)
    disk.write.mockImplementation(async (_path: string, content: string) => { disk.read.mockResolvedValue(content) })
    await new SettingsRepository(settingsWindow).update({ enabledPlugins: after.enabledPlugins })
    const repo = new SettingsRepository(main)
    expect((await repo.get()).enabledPlugins?.planning).toBe(true)
    await repo.refresh()
    expect(disk.read).toHaveBeenCalledWith('/data/settings.json')
    expect((await repo.get()).enabledPlugins).toEqual(after.enabledPlugins)
  })

  it('refreshing the real store removes domains, routes and child views without restart, then restores them', async () => {
    localStorage.clear()
    _resetRegistry()
    registerPlugins([
      { id: 'owner', name: 'Review', description: '', version: '1', defaultEnabled: true,
        domain: { id: 'review', label: '复盘', path: '/stats', to: '/stats', icon: 'Package', shortcutOrder: 3 },
        routes: [{ path: '/stats', component: async () => ({ default: () => null }) }] },
      { id: 'child', name: 'Sleep', description: '', version: '1', defaultEnabled: true,
        domainViews: [{ domainId: 'review', id: 'sleep', label: '睡眠', icon: 'Moon', order: 1, component: async () => ({ default: () => null }) }] },
    ])
    try {
      const adapter = new FileSystemAdapter()
      adapter.setRootPath('/data')
      await adapter.settings.put(DEFAULT_SETTINGS)
      initRepositories(adapter)
      await useAppSettingsStore.getState().loadSettings()
      expect(collectDomains(useAppSettingsStore.getState().settings.enabledPlugins)).toHaveLength(1)
      disk.read.mockResolvedValue(envelope({ ...DEFAULT_SETTINGS, enabledPlugins: { owner: false } }))
      await useAppSettingsStore.getState().loadSettings(true)
      let overrides = useAppSettingsStore.getState().settings.enabledPlugins
      expect(collectDomains(overrides)).toEqual([])
      expect(collectRoutes(overrides)).toEqual([])
      expect(collectDomainViews('review', overrides)).toEqual([])
      disk.read.mockResolvedValue(envelope({ ...DEFAULT_SETTINGS, enabledPlugins: { owner: true, child: false } }))
      await useAppSettingsStore.getState().loadSettings(true)
      overrides = useAppSettingsStore.getState().settings.enabledPlugins
      expect(collectDomains(overrides)).toHaveLength(1)
      expect(collectRoutes(overrides)).toHaveLength(1)
      expect(collectDomainViews('review', overrides)).toEqual([])
      await useAppSettingsStore.getState().setPluginEnabled('child', true)
      expect(collectDomainViews('review', useAppSettingsStore.getState().settings.enabledPlugins)).toHaveLength(1)
    } finally {
      _resetRegistry()
      localStorage.clear()
    }
  })

  it('failed disk writes do not poison the adapter cache with an unsaved toggle', async () => {
    const adapter = new FileSystemAdapter()
    adapter.setRootPath('/data')
    await adapter.settings.put({ ...DEFAULT_SETTINGS, enabledPlugins: { planning: true } })
    disk.write.mockRejectedValueOnce(new Error('disk full'))
    const repo = new SettingsRepository(adapter)
    await expect(repo.update({ enabledPlugins: { planning: false } })).rejects.toThrow('disk full')
    expect((await repo.get()).enabledPlugins?.planning).toBe(true)
  })

  it('refresh failures surface and preserve the last valid snapshot', async () => {
    const adapter = new FileSystemAdapter()
    adapter.setRootPath('/data')
    await adapter.settings.put(DEFAULT_SETTINGS)
    const repo = new SettingsRepository(adapter)
    disk.read.mockResolvedValue(envelope({ ...DEFAULT_SETTINGS, enabledPlugins: { review: false } }))
    await repo.refresh()
    disk.read.mockResolvedValue('{broken json')
    await expect(repo.refresh()).rejects.toThrow()
    expect((await repo.get()).enabledPlugins?.review).toBe(false)
  })
})
