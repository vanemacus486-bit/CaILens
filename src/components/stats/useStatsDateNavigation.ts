import { useCallback } from 'react'
import { useNavigate } from 'react-router-dom'
import { collectRoutes } from '@/plugins/registry'
import { useAppSettingsStore } from '@/stores/settingsStore'
import { STATS_LOG_PATH, statsDateTarget } from '@/features/action/statsNavigation'

export function useStatsDateNavigation() {
  const navigate = useNavigate()
  const overrides = useAppSettingsStore((s) => s.settings.enabledPlugins)
  return useCallback((date: Date) => {
    const logAvailable = collectRoutes(overrides ?? {}).some((group) =>
      group.routes.some((route) => route.path === STATS_LOG_PATH),
    )
    void navigate(statsDateTarget(date, logAvailable))
  }, [navigate, overrides])
}
