import { create } from 'zustand'
import { getSettingsRepo } from '@/data/getRepositories'
import type { AppSettings, AppLanguage, AppTheme, UiFont, VisualStyle, FontScale, DefaultView } from '@/domain/settings'
import type { HygieneActivityDef } from '@/domain/hygieneActivity'
import type { HabitPlan } from '@/domain/habitPlan'
import type { DayMark } from '@/domain/dayMark'
import type { EventColor } from '@/domain/event'
import { makePhase, startOfLocalDay } from '@/domain/habitPlan'
import { DEFAULT_SETTINGS, DEPRECATED_VISUAL_STYLES, resolveTheme } from '@/domain/settings'
import type { ShortcutAction, ShortcutString } from '@/domain/shortcuts'
import { broadcastWrite } from '@/lib/crossWindowSync'

const THEME_KEY  = 'cailens-theme'
const FONT_KEY   = 'cailens-font'
const STYLE_KEY  = 'cailens-style'
const SCALE_KEY  = 'cailens-scale'
const DEFAULT_VIEW_KEY = 'cailens-default-view'

function applyTheme(theme: AppTheme) {
  const dark = resolveTheme(theme, window.matchMedia('(prefers-color-scheme: dark)').matches)
  document.documentElement.classList.toggle('dark', dark === 'dark')
}

function applyFont(font: UiFont) {
  document.documentElement.setAttribute('data-font', font)
}

const VALID_VISUAL_STYLES: VisualStyle[] = ['graphite']

function isValidVisualStyle(value: string): value is VisualStyle {
  return VALID_VISUAL_STYLES.includes(value as VisualStyle)
}

function applyVisualStyle(style: VisualStyle) {
  document.documentElement.setAttribute('data-style', style)
}

function applyFontScale(scale: FontScale) {
  document.documentElement.setAttribute('data-scale', scale)
}

// ── 通用 localStorage ↔ DB 协调 ────────────────────────────

interface SettingSlot<T> {
  storageKey: string
  dbField: 'theme' | 'uiFont' | 'visualStyle' | 'fontScale'
  fallback: T
  apply: (value: T) => void
}

async function reconcileSlot<T>(
  settings: AppSettings,
  slot: SettingSlot<T>,
): Promise<{ settings: AppSettings; value: T }> {
  const stored = localStorage.getItem(slot.storageKey) as T | null
  const dbValue = settings[slot.dbField] as T | undefined
  const dbMissing = dbValue == null

  if (dbMissing || (stored != null && dbValue !== stored)) {
    const value = (stored ?? slot.fallback) as T
    settings = await getSettingsRepo().update({ [slot.dbField]: value } as Partial<AppSettings>)
    return { settings, value }
  }

  return { settings, value: dbValue as T }
}

// ── 系统颜色主题监听（auto 模式下跟随系统） ────────────────
let latestTheme: AppTheme = 'light'
let mqlListenerRegistered = false

// ── Store ───────────────────────────────────────────────────

interface AppSettingsState {
  settings: AppSettings
  isLoaded: boolean
  loadSettings: (refresh?: boolean) => Promise<void>
  setLanguage: (lang: AppLanguage) => Promise<void>
  setTheme: (theme: AppTheme) => Promise<void>
  setVisualStyle: (style: VisualStyle) => Promise<void>
  setFontScale: (scale: FontScale) => Promise<void>
  setShortcut: (action: ShortcutAction, binding: ShortcutString | null) => Promise<void>
  resetAllShortcuts: () => Promise<void>
  setUiFont: (font: UiFont) => Promise<void>
  setHygieneActivities: (activities: HygieneActivityDef[]) => Promise<void>
  createHabitPlan: (title: string) => Promise<HabitPlan>
  updateHabitPlan: (plan: HabitPlan) => Promise<void>
  deleteHabitPlan: (id: string) => Promise<void>
  addDayMark: (date: number, label: string, color?: EventColor | null) => Promise<DayMark>
  updateDayMark: (mark: DayMark) => Promise<void>
  deleteDayMark: (id: string) => Promise<void>
  setDefaultView: (view: DefaultView) => Promise<void>
  /** 开关插件；enabled=true 时写入显式覆盖，false 时也写 false（不回落默认值） */
  setPluginEnabled: (pluginId: string, enabled: boolean) => Promise<void>
  /** 开关启动时自动检查更新 */
  setAutoUpdateCheck: (enabled: boolean) => Promise<void>
  /** 固定到某个版本（回退后调用）；传 null 解除固定 */
  setPinnedVersion: (version: string | null) => Promise<void>
}

export const useAppSettingsStore = create<AppSettingsState>()((set) => {
  /**
   * 写盘成功后的统一出口：更新本窗口 store + 通知其他窗口重读。
   *
   * 独立设置窗口和主窗口是两个 WebView，store 不共享。少了广播，
   * 在设置里改主题/语言/插件开关，主窗口要重启才看得到。
   */
  const commit = (next: AppSettings) => {
    set({ settings: next })
    broadcastWrite('settings')
  }

  return {
  settings: DEFAULT_SETTINGS,
  isLoaded: false,

  loadSettings: async (refresh = false) => {
    if (refresh) await getSettingsRepo().refresh()
    let settings = await getSettingsRepo().get()

    const themeResult = await reconcileSlot(settings, {
      storageKey: THEME_KEY,
      dbField: 'theme',
      fallback: window.matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' as AppTheme : 'light' as AppTheme,
      apply: applyTheme,
    })
    settings = themeResult.settings

    const fontResult = await reconcileSlot(settings, {
      storageKey: FONT_KEY,
      dbField: 'uiFont',
      fallback: 'default' as UiFont,
      apply: applyFont,
    })
    settings = fontResult.settings

    const styleResult = await reconcileSlot(settings, {
      storageKey: STYLE_KEY,
      dbField: 'visualStyle',
      fallback: 'graphite' as VisualStyle,
      apply: applyVisualStyle,
    })
    settings = styleResult.settings

    const scaleResult = await reconcileSlot(settings, {
      storageKey: SCALE_KEY,
      dbField: 'fontScale',
      fallback: 'default' as FontScale,
      apply: applyFontScale,
    })
    settings = scaleResult.settings

    const theme = themeResult.value
    const font = fontResult.value
    let style = styleResult.value
    const scale = scaleResult.value

    // 回退已废弃的视觉风格：任何非 graphite 的历史值（nocturne/carbon/tide/indigo）→ graphite
    if (!isValidVisualStyle(style)) {
      style = DEPRECATED_VISUAL_STYLES[style as string] ?? 'graphite'
      settings = await getSettingsRepo().update({ visualStyle: style })
    }

    localStorage.setItem(THEME_KEY, theme)
    localStorage.setItem(FONT_KEY, font)
    localStorage.setItem(STYLE_KEY, style)
    localStorage.setItem(SCALE_KEY, scale)

    latestTheme = theme

    if (!mqlListenerRegistered) {
      mqlListenerRegistered = true
      window.matchMedia('(prefers-color-scheme: dark)').addEventListener('change', () => {
        if (latestTheme === 'auto') applyTheme('auto')
      })
    }

    set({ settings: { ...settings, theme, uiFont: font, visualStyle: style, fontScale: scale }, isLoaded: true })
  },

  setLanguage: async (lang) => {
    const settings = await getSettingsRepo().update({ language: lang })
    commit(settings)
  },

  setTheme: async (theme) => {
    latestTheme = theme
    const settings = await getSettingsRepo().update({ theme })
    localStorage.setItem(THEME_KEY, theme)
    applyTheme(theme)
    commit(settings)
  },

  setVisualStyle: async (style) => {
    const settings = await getSettingsRepo().update({ visualStyle: style })
    localStorage.setItem(STYLE_KEY, style)
    applyVisualStyle(style)
    commit(settings)
  },

  setFontScale: async (scale) => {
    const settings = await getSettingsRepo().update({ fontScale: scale })
    localStorage.setItem(SCALE_KEY, scale)
    applyFontScale(scale)
    commit(settings)
  },

  setShortcut: async (action, binding) => {
    const current = await getSettingsRepo().get()
    const shortcuts = { ...(current.shortcuts ?? {}) }
    if (binding === null) {
      delete shortcuts[action]
    } else {
      shortcuts[action] = binding
    }
    const updated = await getSettingsRepo().update({
      shortcuts: Object.keys(shortcuts).length > 0 ? shortcuts : undefined,
    })
    commit(updated)
  },

  resetAllShortcuts: async () => {
    const updated = await getSettingsRepo().update({ shortcuts: undefined })
    commit(updated)
  },

  setUiFont: async (font) => {
    const settings = await getSettingsRepo().update({ uiFont: font })
    localStorage.setItem(FONT_KEY, font)
    applyFont(font)
    commit(settings)
  },

  setHygieneActivities: async (activities) => {
    const settings = await getSettingsRepo().update({ hygieneActivities: activities })
    commit(settings)
  },

  createHabitPlan: async (title) => {
    const now = Date.now()
    const plan: HabitPlan = {
      id: crypto.randomUUID(),
      title: title.trim() || '新习惯计划',
      status: 'active',
      startDate: startOfLocalDay(now),
      phaseLengthDays: 14,
      streams: [],
      phases: [
        makePhase(crypto.randomUUID(), '宽松'),
        makePhase(crypto.randomUUID(), '收紧'),
        makePhase(crypto.randomUUID(), '目标'),
      ],
      createdAt: now,
      updatedAt: now,
    }
    const current = (await getSettingsRepo().get()).habitPlans ?? []
    const settings = await getSettingsRepo().update({ habitPlans: [...current, plan] })
    commit(settings)
    return plan
  },

  updateHabitPlan: async (plan) => {
    const current = (await getSettingsRepo().get()).habitPlans ?? []
    const next = current.map((p) => (p.id === plan.id ? { ...plan, updatedAt: Date.now() } : p))
    const settings = await getSettingsRepo().update({ habitPlans: next })
    commit(settings)
  },

  deleteHabitPlan: async (id) => {
    const current = (await getSettingsRepo().get()).habitPlans ?? []
    const settings = await getSettingsRepo().update({ habitPlans: current.filter((p) => p.id !== id) })
    commit(settings)
  },

  addDayMark: async (date, label, color) => {
    const now = Date.now()
    const mark: DayMark = {
      id: crypto.randomUUID(),
      date,
      label: label.trim(),
      color: color ?? null,
      createdAt: now,
      updatedAt: now,
    }
    const current = (await getSettingsRepo().get()).dayMarks ?? []
    const settings = await getSettingsRepo().update({ dayMarks: [...current, mark] })
    commit(settings)
    return mark
  },

  updateDayMark: async (mark) => {
    const current = (await getSettingsRepo().get()).dayMarks ?? []
    const next = current.map((m) => (m.id === mark.id ? { ...mark, updatedAt: Date.now() } : m))
    const settings = await getSettingsRepo().update({ dayMarks: next })
    commit(settings)
  },

  setDefaultView: async (view) => {
    const settings = await getSettingsRepo().update({ defaultView: view })
    localStorage.setItem(DEFAULT_VIEW_KEY, view)
    commit(settings)
  },

  setPluginEnabled: async (pluginId, enabled) => {
    const current = (await getSettingsRepo().get()).enabledPlugins ?? {}
    const settings = await getSettingsRepo().update({
      enabledPlugins: { ...current, [pluginId]: enabled },
    })
    commit(settings)
  },

  setAutoUpdateCheck: async (enabled) => {
    const settings = await getSettingsRepo().update({ autoUpdateCheck: enabled })
    commit(settings)
  },

  setPinnedVersion: async (version) => {
    const settings = await getSettingsRepo().update({ pinnedVersion: version ?? undefined })
    commit(settings)
  },

  deleteDayMark: async (id) => {
    const current = (await getSettingsRepo().get()).dayMarks ?? []
    const settings = await getSettingsRepo().update({ dayMarks: current.filter((m) => m.id !== id) })
    commit(settings)
  },

  }
})
