import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { CalendarEvent } from '@/domain/event'
import { formatISODate, getDayEnd, getDayStart } from '@/domain/time'
import {
  generateDailySummary, getScheduledSummaryDate, loadDailySummary, loadDailySummaryEdits, loadDailySummaryOriginal,
  loadLearnedSummaryStyle, regenerateDailySummary, saveDailySummary, saveDailySummaryEdits, startDailySummaryScheduler,
} from '../dailySummary'
import { DEFAULT_AI_CONFIG, loadAiConfig, saveAiConfig, saveKey } from '../settings'
import { normalizeAiBaseUrl } from '../client'

const runtime = vi.hoisted(() => ({
  invoke: vi.fn(), getEvents: vi.fn(), ensureComplete: vi.fn(), getDoneTodos: vi.fn(), getOutfits: vi.fn(),
  storagePath: null as string | null, files: new Map<string, string>(),
}))

vi.mock('@tauri-apps/api/core', () => ({ invoke: runtime.invoke }))
vi.mock('@/data/adapterFactory', () => ({
  getAdapterSync: () => ({ storagePath: runtime.storagePath, events: { ensureComplete: runtime.ensureComplete } }),
}))
vi.mock('@/data/tauriFs', () => ({
  isTauri: () => true,
  createDirAll: () => Promise.resolve(),
  readTextFile: async (path: string) => {
    const content = runtime.files.get(path)
    if (content === undefined) throw 'FS_READ: missing file (os error 2)'
    return content
  },
  writeTextFile: async (path: string, content: string) => { runtime.files.set(path, content) },
}))
vi.mock('@/data/getRepositories', () => ({
  getEventRepo: () => ({ getByTimeRange: runtime.getEvents }),
  getCategoryRepo: () => ({ getAll: async () => [{ id: 'stone', name: '生活' }] }),
  getSettingsRepo: () => ({ get: async () => ({ language: 'zh' }) }),
  getTodoRepo: () => ({ queryByStatus: runtime.getDoneTodos }),
  getDailyContextRepo: () => ({ getOutfitsByDateRange: runtime.getOutfits }),
}))

const today = new Date(2026, 11, 16, 23)
const date = formatISODate(today)
const midnight = getDayStart(today)
const dayEnd = getDayEnd(today)

function event(id: string, startTime: number, endTime: number, overrides: Partial<CalendarEvent> = {}): CalendarEvent {
  return { id, startTime, endTime, title: id, color: 'stone', categoryId: 'stone', createdAt: 1, updatedAt: 1, ...overrides }
}

function response(refs = [1, 2], outputDate = date) {
  return JSON.stringify({ date: outputDate, summary: '就寝和起床', sections: [{ title: '生活', items: [{ text: '大概零点起床', refs }] }] })
}

beforeEach(() => {
  localStorage.clear()
  runtime.files.clear()
  runtime.storagePath = null
  runtime.invoke.mockReset().mockImplementation(async (name: string) => name === 'ai_complete' ? response() : undefined)
  runtime.ensureComplete.mockReset()
  runtime.getDoneTodos.mockReset().mockResolvedValue([])
  runtime.getOutfits.mockReset().mockResolvedValue([])
  runtime.getEvents.mockReset().mockResolvedValue([
    event('private-event-id-1', midnight - 3_600_000, midnight + 600_000, { description: 'private notes', location: 'private address' }),
    event('private-event-id-2', midnight, midnight, { dayRecall: { kind: 'wake', estimated: true } }),
    event('outside', dayEnd, dayEnd),
    event('deleted', midnight, midnight, { deletedAt: 5 }),
  ])
})

describe('daily summary', () => {
  it('queries persisted sources, clips spans, keeps estimated points and deduplicates concurrent generation', async () => {
    const [draft, second] = await Promise.all([generateDailySummary(date), generateDailySummary(date)])
    expect(second).toEqual(draft)
    expect(await loadDailySummary(date)).toEqual(draft)
    expect(await generateDailySummary(date)).toEqual(draft)
    expect(runtime.ensureComplete).toHaveBeenCalled()
    expect(runtime.getEvents).toHaveBeenCalledWith(midnight, dayEnd)
    expect(draft.sources).toMatchObject([
      { id: 'private-event-id-1', originalStartTime: midnight - 3_600_000, startTime: midnight, kind: 'span' },
      { id: 'private-event-id-2', startTime: midnight, endTime: midnight, estimated: true, kind: 'point' },
    ])
    expect(runtime.invoke).toHaveBeenCalledTimes(1)
    const payload = runtime.invoke.mock.calls[0][1].messages[1].content as string
    expect(payload).not.toContain('private notes')
    expect(payload).not.toContain('private address')
    expect(JSON.parse(payload).records).toMatchObject([{ ref: 1, category: '生活', crossesStart: true }, { ref: 2, estimated: true }])
  })

  it.each([[1], [1, 1, 2], [1, 2, 3]])('checks exact model coverage for %j', async (...refs) => {
    runtime.invoke.mockResolvedValue(response(refs))
    await expect(generateDailySummary(date)).rejects.toThrow('AI_INVALID_COVERAGE')
    expect(await loadDailySummary(date)).toBeNull()
  })

  it('includes completed todos and avoids calling the model for an empty date', async () => {
    runtime.getEvents.mockResolvedValue([])
    await expect(generateDailySummary(date)).rejects.toThrow('AI_NO_RECORDS')
    expect(runtime.invoke).not.toHaveBeenCalled()
    runtime.getDoneTodos.mockResolvedValue([
      { id: 'done', title: '已完成', completedAt: midnight },
      { id: 'outside', title: '次日完成', completedAt: dayEnd },
      { id: 'deleted', title: '已删除', completedAt: midnight, deletedAt: 1 },
    ])
    runtime.invoke.mockResolvedValue(response([1]))
    const draft = await generateDailySummary(date)
    expect(runtime.getDoneTodos).toHaveBeenCalledWith('done')
    expect(draft.sources).toMatchObject([{ id: 'todo:done', sourceType: 'todo', startTime: midnight, endTime: midnight }])
  })

  it('includes a dated outfit without inventing a time or sending its private note by default', async () => {
    runtime.getEvents.mockResolvedValue([])
    runtime.getOutfits.mockResolvedValue([{ id: 'clothes', items: [{ label: '黑色卫衣' }], note: 'private note' }])
    runtime.invoke.mockResolvedValue(response([1]))
    const draft = await generateDailySummary(date)
    expect(runtime.getOutfits).toHaveBeenCalledWith(date, date)
    expect(draft.sources).toMatchObject([{ id: 'outfit:clothes', kind: 'day', title: '黑色卫衣' }])
    const payload = JSON.parse(runtime.invoke.mock.calls[0][1].messages[1].content)
    expect(payload.records).toEqual([{ ref: 1, kind: 'day', sourceType: 'outfit', title: '黑色卫衣', recordType: 'outfit' }])
  })

  it('rejects the wrong date and preserves a saved draft on invalid regeneration', async () => {
    const original = await generateDailySummary(date)
    const saved = await saveDailySummary({ ...original, summary: '我的整理', sections: [] })
    runtime.invoke.mockResolvedValue(response([1, 2], '2026-12-17'))
    await expect(regenerateDailySummary(date)).rejects.toThrow('AI_INVALID_SUMMARY')
    expect(await loadDailySummary(date)).toEqual(saved)
    expect(await loadDailySummaryOriginal(date)).toEqual(original)
  })

  it('isolates regenerated previews and rejects saves based on an older revision', async () => {
    const original = await generateDailySummary(date)
    const preview = await regenerateDailySummary(date)
    expect(preview.revision).not.toBe(original.revision)
    expect(await loadDailySummary(date)).toEqual(original)
    const saved = await saveDailySummary({ ...original, summary: '手动保存' })
    await expect(saveDailySummary(preview)).rejects.toThrow('AI_DRAFT_CONFLICT')
    expect(await loadDailySummary(date)).toEqual(saved)
  })

  it('learns from committed edits only, and persists user edits independently of source events', async () => {
    const original = await generateDailySummary(date)
    const edited = structuredClone(original)
    edited.sections[0].items[0].text = '醒了'
    await saveDailySummaryEdits(edited)
    expect(await loadDailySummaryEdits(date)).toEqual(edited)
    expect(await loadLearnedSummaryStyle(today)).toEqual({})
    await saveDailySummary(edited)
    expect(await loadDailySummaryEdits(date)).toBeNull()
    expect(await loadLearnedSummaryStyle(today)).toEqual({ length: 'shorter' })
    expect(await loadDailySummaryOriginal(date)).toEqual(original)
  })

  it('learns the overview length and keeps the order of existing categories', async () => {
    runtime.invoke.mockResolvedValue(JSON.stringify({ date, summary: '今天记录了睡觉和起床的时间', sections: [
      { title: '睡眠', items: [{ text: '睡觉', refs: [1] }] },
      { title: '生活', items: [{ text: '起床', refs: [2] }] },
    ] }))
    const original = await generateDailySummary(date)
    await saveDailySummary({ ...original, summary: '起床', sections: [...original.sections].reverse() })
    expect(await loadLearnedSummaryStyle(today)).toEqual({ length: 'shorter', categoryOrder: ['生活', '睡眠'] })
  })

  it('reports when records change while the model is generating', async () => {
    runtime.getEvents.mockResolvedValueOnce([event('a', midnight, midnight), event('b', midnight, midnight)])
      .mockResolvedValueOnce([event('a', midnight, midnight), event('c', midnight, midnight)])
    await expect(generateDailySummary(date)).rejects.toThrow('AI_SOURCES_CHANGED')
    expect(await loadDailySummary(date)).toBeNull()
  })

  it('writes only non-secret config and drafts inside the selected storage root', async () => {
    runtime.storagePath = 'C:/CaILens-data/'
    const config = { ...DEFAULT_AI_CONFIG, apiKey: 'test-secret' }
    await saveAiConfig(config)
    await saveKey(config.baseUrl, 'test-secret')
    const draft = await generateDailySummary(date)
    expect(await loadAiConfig()).toMatchObject({ provider: 'deepseek', model: 'deepseek-chat' })
    expect(await loadDailySummary(date)).toEqual(draft)
    expect([...runtime.files.keys()]).toEqual(['C:/CaILens-data/ai/config.json', `C:/CaILens-data/ai/summary-${date}.json`])
    expect(Array.from(runtime.files.values()).join()).not.toContain('test-secret')
    expect(runtime.invoke).toHaveBeenCalledWith('ai_set_key', { baseUrl: config.baseUrl, key: 'test-secret' })
  })

  it('rechecks the latest scheduled date and attempts a failed auto request only once across scheduler mounts', async () => {
    vi.useFakeTimers()
    vi.setSystemTime(today)
    try {
      expect(getScheduledSummaryDate(new Date(2026, 11, 17, 9), { ...DEFAULT_AI_CONFIG, autoSummary: true })).toBe(date)
      await saveAiConfig({ ...DEFAULT_AI_CONFIG, autoSummary: true })
      runtime.invoke.mockRejectedValue('network')
      const onError = vi.fn()
      const stop = startDailySummaryScheduler({ onError })
      await vi.advanceTimersByTimeAsync(120_000)
      stop()
      const stopAgain = startDailySummaryScheduler({ onError })
      await vi.advanceTimersByTimeAsync(120_000)
      stopAgain()
      expect(runtime.invoke).toHaveBeenCalledTimes(1)
      expect(onError).toHaveBeenCalledTimes(1)
      expect(onError.mock.calls[0][0].message).toBe('network')
      expect(await loadDailySummary(date)).toBeNull()
      runtime.invoke.mockResolvedValue(response())
      expect(await generateDailySummary(date)).toMatchObject({ date })
      expect(runtime.invoke).toHaveBeenCalledTimes(2)
    } finally {
      vi.useRealTimers()
    }
  })

  it('rejects embedded credentials and non-loopback HTTP', () => {
    expect(() => normalizeAiBaseUrl('https://name:secret@example.com/v1')).toThrow('invalid_url')
    expect(() => normalizeAiBaseUrl('http://127.example.com')).toThrow('invalid_url')
    expect(normalizeAiBaseUrl(' http://127.0.0.1:11434/v1/ ')).toBe('http://127.0.0.1:11434/v1')
  })
})
