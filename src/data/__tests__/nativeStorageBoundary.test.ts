import { beforeEach, describe, expect, it, vi } from 'vitest'

const native = vi.hoisted(() => ({ invoke: vi.fn(), listen: vi.fn() }))
vi.mock('@tauri-apps/api/core', () => ({ invoke: native.invoke }))
vi.mock('@tauri-apps/api/event', () => ({ listen: native.listen }))

import { FileSystemAdapter } from '../adapters/FileSystemAdapter'
import { exportTextFile, getStorageRoot, onFsScanSkipped, selectStorageRoot } from '../tauriFs'
import { saveTextFile } from '@/lib/nativeShare'

beforeEach(() => {
  vi.clearAllMocks()
  Object.defineProperty(window, '__TAURI_INTERNALS__', { configurable: true, value: {} })
  native.listen.mockResolvedValue(() => {})
  native.invoke.mockImplementation(async (command: string) => {
    if (command === 'get_storage_root') return 'D:/chosen 数据'
    if (command === 'select_storage_root') return 'E:/native choice'
    if (command === 'read_text_file') throw new Error('ENOENT')
    if (command === 'read_dir_with_content') return []
    if (command === 'read_event_files_in_range') return []
    if (command === 'list_dir_files') return []
    if (command === 'read_files') return []
    if (command === 'export_text_file') return true
  })
  localStorage.clear()
})

describe('native storage boundary compatibility', () => {
  it('restores arbitrary roots from the native command, ignoring frontend stored paths', async () => {
    localStorage.setItem('storagePath', 'C:/untrusted')
    localStorage.setItem('cailens-config', JSON.stringify({ storagePath: 'C:/untrusted' }))
    const adapter = new FileSystemAdapter()
    await adapter.initialize()
    expect(adapter.storagePath).toBe('D:/chosen 数据')
    expect(adapter.initialized).toBe(true)
    expect(native.invoke).toHaveBeenCalledWith('get_storage_root')
    expect(native.invoke.mock.calls.filter(([cmd]) => cmd === 'read_text_file').every(([, args]) =>
      args.path.startsWith('D:/chosen 数据/') && !args.path.endsWith('cailens-config.json'),
    )).toBe(true)
  })

  it('startup reads only the prewarmed current-week event range across New Year', async () => {
    vi.useFakeTimers({ toFake: ['Date'] })
    try {
      // 2027-01-31 是周日:所属周从 2027-01-25(周一)开始 → 候选窗口 [2027-01-24, 2027-02-01)
      vi.setSystemTime(new Date(2027, 0, 31, 12))
      const adapter = new FileSystemAdapter()
      await adapter.initialize()
      await adapter.loadRemainingEvents()
      await adapter.fullScan()
      const rangeScans = native.invoke.mock.calls.filter(([cmd]) => cmd === 'read_event_files_in_range')
      expect(rangeScans).toEqual([
        ['read_event_files_in_range', { path: 'D:/chosen 数据/events', from: '2027-01-24', to: '2027-02-01', startup: true }],
      ])
      // 首屏不再整月读取事件
      const dirScans = native.invoke.mock.calls.filter(([cmd]) => cmd === 'read_dir_with_content')
      expect(dirScans.filter(([, args]) => args.startup)).toEqual([])
      expect(dirScans.some(([, args]) => args.path === 'D:/chosen 数据/events')).toBe(false)
    } finally {
      vi.useRealTimers()
    }
  })

  it('keeps fresh installs unconfigured without authorizing a localStorage path', async () => {
    native.invoke.mockResolvedValue(null)
    localStorage.setItem('storagePath', 'C:/Windows')
    const adapter = new FileSystemAdapter()
    await adapter.initialize()
    expect(adapter.storagePath).toBeNull()
    expect(native.invoke.mock.calls).toEqual([['get_storage_root']])
  })

  it('does not fall back to a JS supplied path when the backend rejects restoration', async () => {
    native.invoke.mockRejectedValue(new Error('FS_LINK'))
    const adapter = new FileSystemAdapter()
    await expect(adapter.initialize()).rejects.toThrow('FS_LINK')
    expect(adapter.storagePath).toBeNull()
  })

  it('selects roots with no path argument and treats cancellation as no change', async () => {
    expect(await selectStorageRoot()).toBe('E:/native choice')
    expect(native.invoke).toHaveBeenLastCalledWith('select_storage_root')
    native.invoke.mockResolvedValue(null)
    expect(await selectStorageRoot()).toBeNull()
    expect(await getStorageRoot()).toBeNull()
  })

  it('cannot persist frontend-only roots into the trusted config', async () => {
    const adapter = new FileSystemAdapter()
    adapter.setRootPath('C:/frontend-only')
    await adapter.persistConfig()
    expect(adapter.storagePath).toBe('D:/chosen 数据')
    expect(native.invoke.mock.calls).toEqual([['get_storage_root']])
  })

  it.each(['//server/share/data', 'C:/', '/'])('preserves root path syntax: %s', async (root) => {
    native.invoke.mockImplementation(async (command: string) => {
      if (command === 'get_storage_root') return root
      if (command === 'read_dir_with_content') return []
      if (command === 'read_event_files_in_range') return []
      if (command === 'read_text_file') throw new Error('ENOENT')
    })
    const adapter = new FileSystemAdapter()
    await adapter.initialize()
    expect(adapter.storagePath).toBe(root)
    const args = native.invoke.mock.calls.find(([command]) => command === 'read_text_file')?.[1]
    expect(args.path).toBe(`${root.replace(/\/$/, '')}/categories.json`)
  })

  it('makes skipped linked entries observable through the typed event wrapper', async () => {
    const callback = vi.fn()
    await onFsScanSkipped(callback)
    const handler = native.listen.mock.calls.find(([event]) => event === 'fs-scan-skipped')?.[1]
    handler({ payload: { path: 'D:/data/link', reason: 'link or reparse point' } })
    expect(callback).toHaveBeenCalledWith({ path: 'D:/data/link', reason: 'link or reparse point' })
  })

  it.each([
    ['data.json', 'application/json'], ['data.csv', 'text/csv;charset=utf-8'],
    ['calendar.ics', 'text/calendar'], ['backup.cailens', 'text/plain'],
  ])('exports %s through a one-shot backend dialog, with no arbitrary path grant', async (filename, mime) => {
    await saveTextFile('保留数据', filename, mime)
    expect(native.invoke.mock.calls).toEqual([['export_text_file', { content: '保留数据', filename }]])
  })

  it('returns cleanly on export cancellation and propagates write errors', async () => {
    native.invoke.mockResolvedValue(false)
    expect(await exportTextFile('{}', 'data.json')).toBe(false)
    await expect(saveTextFile('{}', 'data.json', 'application/json')).resolves.toBeUndefined()
    native.invoke.mockRejectedValue(new Error('FS_WRITE'))
    await expect(saveTextFile('{}', 'data.json', 'application/json')).rejects.toThrow('FS_WRITE')
  })
})
