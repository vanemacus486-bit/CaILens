import { useAppSettingsStore } from '@/stores/settingsStore'
import { SettingsPlugins } from './SettingsPlugins'
import { SettingsHeader } from './ui'

/**
 * 「核心插件」页：随应用编译的内置模块开关。
 *
 * 分类不是插件，也不属于「核心」这一层，已独立成「分类」页
 * （排在「文件」之后）。这里只留插件开关。
 */
export function SettingsCorePlugins() {
  const language = useAppSettingsStore((s) => s.settings.language)
  const tl = (zh: string, en: string): string => (language === 'zh' ? zh : en)

  return (
    <div className="flex flex-col gap-7">
      <SettingsHeader
        title={tl('核心插件', 'Core plugins')}
        description={tl('内置模块的开关', 'Built-in module toggles')}
      />

      <SettingsPlugins onlyOrigin="core" />
    </div>
  )
}
