import { useCallback, useEffect, useRef, useState } from 'react'
import { Check, ChevronRight, Globe, Palette } from 'lucide-react'
import { Popover, PopoverAnchor, PopoverContent, PopoverTrigger } from '@/components/ui/popover'
import { SlidersIcon } from '@/components/ui/SlidersIcon'
import { useProfileStore } from '@/stores/profileStore'
import { useAppSettingsStore } from '@/stores/settingsStore'
import { useUIStore } from '@/stores/uiStore'
import { fireAndForget } from '@/lib/fireAndForget'
import { useT } from '@/i18n/useT'
import { LANGUAGE_LABELS, LANGUAGE_ORDER } from '@/i18n/types'
import type { AppLanguage } from '@/i18n/types'
import type { AppTheme } from '@/domain/settings'

type AccountMenuFlyout = 'appearance' | 'language' | null

/** 鼠标从设置按钮移到浮卡之间留出经过间隙的时间。 */
const SIDEBAR_CARD_CLOSE_DELAY = 120

interface AccountMenuProps {
  variant: 'bar' | 'sidebar'
}

function getAvatarFallback(name: string): string {
  const trimmed = name.trim()
  return trimmed ? trimmed.charAt(0).toUpperCase() : '🐱'
}

function AvatarBlock({
  avatar,
  name,
  size,
}: {
  avatar: string
  name: string
  size: number
}) {
  const content = avatar || getAvatarFallback(name)
  return (
    <span
      className="inline-flex items-center justify-center rounded-lg bg-surface-sunken text-text-primary select-none"
      style={{ width: size, height: size, fontSize: Math.round(size * 0.5) }}
    >
      {content}
    </span>
  )
}

export function AccountMenu({ variant }: AccountMenuProps) {
  const [open, setOpen] = useState(false)
  const [activeFlyout, setActiveFlyout] = useState<AccountMenuFlyout>(null)
  const closeTimerRef = useRef<number | null>(null)

  const profile = useProfileStore((s) => s.profile)
  const theme = useAppSettingsStore((s) => s.settings.theme ?? 'light')
  const language = useAppSettingsStore((s) => s.settings.language)
  const setTheme = useAppSettingsStore((s) => s.setTheme)
  const setLanguage = useAppSettingsStore((s) => s.setLanguage)
  const openSettings = useUIStore((s) => s.openSettings)

  const t = useT()
  const { name, avatar } = profile

  const themeOptions: Array<{ id: AppTheme; label: string }> = [
    { id: 'auto', label: t('settings.auto') },
    { id: 'light', label: t('settings.light') },
    { id: 'dark', label: t('settings.dark') },
  ]

  const clearCloseTimer = useCallback(() => {
    if (closeTimerRef.current !== null) {
      window.clearTimeout(closeTimerRef.current)
      closeTimerRef.current = null
    }
  }, [])

  useEffect(() => clearCloseTimer, [clearCloseTimer])

  const closeSidebarCard = useCallback(() => {
    clearCloseTimer()
    setOpen(false)
    setActiveFlyout(null)
  }, [clearCloseTimer])

  const openSidebarCard = useCallback(() => {
    clearCloseTimer()
    setOpen(true)
  }, [clearCloseTimer])

  const scheduleCloseSidebarCard = useCallback(() => {
    clearCloseTimer()
    closeTimerRef.current = window.setTimeout(() => {
      closeTimerRef.current = null
      setOpen(false)
      setActiveFlyout(null)
    }, SIDEBAR_CARD_CLOSE_DELAY)
  }, [clearCloseTimer])

  const handleOpenChange = useCallback((nextOpen: boolean) => {
    clearCloseTimer()
    setOpen(nextOpen)
    if (!nextOpen) setActiveFlyout(null)
  }, [clearCloseTimer])

  const handleOpenSettings = useCallback(() => {
    // 不指定页签：openSettings 会复位到第一个选项卡（关于）。
    // 曾经这里传 'interface'，于是「从账户菜单打开设置」永远停在界面页，
    // 用户报的「打开设置没从第一项开始」就是它。
    void openSettings()
    closeSidebarCard()
  }, [openSettings, closeSidebarCard])

  const handleSwitchTheme = useCallback(
    (nextTheme: AppTheme) => {
      fireAndForget(setTheme(nextTheme), 'set theme')
    },
    [setTheme],
  )

  const handleSwitchLanguage = useCallback(
    (nextLanguage: AppLanguage) => {
      fireAndForget(setLanguage(nextLanguage), 'set language')
    },
    [setLanguage],
  )

  return (
    <Popover open={open} onOpenChange={handleOpenChange}>
      {variant === 'sidebar' ? (
        <PopoverAnchor asChild>
          <div
            data-testid="sidebar-settings-trigger-zone"
            className="flex w-fit"
            onMouseEnter={openSidebarCard}
            onMouseLeave={scheduleCloseSidebarCard}
          >
            <button
              type="button"
              aria-label={t('nav.settings')}
              aria-expanded={open}
              onClick={handleOpenSettings}
              className="flex h-9 shrink-0 cursor-pointer items-center gap-2 rounded-lg border-none bg-transparent px-2 text-sm font-sans text-text-secondary transition-colors hover:bg-surface-hover hover:text-text-primary"
              style={open ? { opacity: 0 } : undefined}
            >
              <SlidersIcon />
              <span aria-hidden={open || undefined}>
                {t('nav.settings')}
              </span>
            </button>
          </div>
        </PopoverAnchor>
      ) : (
        <PopoverTrigger asChild>
          <button
            type="button"
            className="w-8 h-8 flex items-center justify-center rounded-lg text-text-tertiary hover:text-text-primary hover:bg-surface-hover transition-colors duration-150 cursor-pointer border-none bg-transparent"
            aria-label={t('account.account')}
          >
            <AvatarBlock avatar={avatar} name={name} size={28} />
          </button>
        </PopoverTrigger>
      )}

      <PopoverContent
        side={variant === 'sidebar' ? 'top' : 'bottom'}
        align={variant === 'sidebar' ? 'start' : 'end'}
        className="w-[248px] p-1.5 overflow-visible"
        data-testid={variant === 'sidebar' ? 'sidebar-settings-card' : undefined}
        onOpenAutoFocus={variant === 'sidebar' ? (event) => event.preventDefault() : undefined}
        onMouseEnter={variant === 'sidebar' ? clearCloseTimer : undefined}
        onMouseLeave={variant === 'sidebar' ? scheduleCloseSidebarCard : undefined}
      >
        <div className="relative">
          {variant === 'bar' && (
            <button
              type="button"
              onClick={handleOpenSettings}
              onMouseEnter={() => setActiveFlyout(null)}
              className="w-full flex items-center gap-2.5 px-3 py-2 rounded-lg text-sm text-text-secondary hover:text-text-primary hover:bg-surface-hover transition-colors duration-150 cursor-pointer border-none bg-transparent"
            >
              <SlidersIcon size={16} strokeWidth={1.75} className="text-text-tertiary shrink-0" />
              <span>{t('nav.settings')}</span>
              <span className="ml-auto text-xs text-text-tertiary">Ctrl ,</span>
            </button>
          )}

          <div
            className="relative"
            onMouseEnter={() => setActiveFlyout('appearance')}
            onFocus={() => setActiveFlyout('appearance')}
          >
            <button
              type="button"
              onClick={() => setActiveFlyout('appearance')}
              className="w-full flex items-center gap-2.5 px-3 py-2 rounded-lg text-sm text-text-secondary hover:text-text-primary hover:bg-surface-hover transition-colors duration-150 cursor-pointer border-none bg-transparent"
            >
              <Palette size={16} strokeWidth={1.75} className="text-text-tertiary shrink-0" />
              <span>{t('settings.appearance')}</span>
              <ChevronRight size={14} className="ml-auto text-text-tertiary shrink-0" />
            </button>

            {activeFlyout === 'appearance' && (
              <div className="absolute left-[calc(100%+8px)] before:absolute before:inset-y-0 before:-left-2 before:w-2 top-0 z-[60] w-[168px] rounded-xl border border-border-subtle bg-surface-raised p-1.5 shadow-lg">
                {themeOptions.map((option) => (
                  <button
                    key={option.id}
                    type="button"
                    onClick={() => handleSwitchTheme(option.id)}
                    className="w-full flex items-center gap-2.5 px-3 py-2 rounded-lg text-sm text-text-secondary hover:text-text-primary hover:bg-surface-hover transition-colors duration-150 cursor-pointer border-none bg-transparent"
                  >
                    <span>{option.label}</span>
                    {theme === option.id && (
                      <Check size={15} className="ml-auto text-accent shrink-0" />
                    )}
                  </button>
                ))}
              </div>
            )}
          </div>

          <div
            className="relative"
            onMouseEnter={() => setActiveFlyout('language')}
            onFocus={() => setActiveFlyout('language')}
          >
            <button
              type="button"
              onClick={() => setActiveFlyout('language')}
              className="w-full flex items-center gap-2.5 px-3 py-2 rounded-lg text-sm text-text-secondary hover:text-text-primary hover:bg-surface-hover transition-colors duration-150 cursor-pointer border-none bg-transparent"
            >
              <Globe size={16} strokeWidth={1.75} className="text-text-tertiary shrink-0" />
              <span>{t('settings.language')}</span>
              <ChevronRight size={14} className="ml-auto text-text-tertiary shrink-0" />
            </button>

            {activeFlyout === 'language' && (
              <div className="absolute bottom-0 left-[calc(100%+8px)] before:absolute before:inset-y-0 before:-left-2 before:w-2 z-[60] w-[188px] rounded-xl border border-border-subtle bg-surface-raised p-1.5 shadow-lg">
                {LANGUAGE_ORDER.map((lang) => (
                  <button
                    key={lang}
                    type="button"
                    onClick={() => handleSwitchLanguage(lang)}
                    className="w-full flex items-center gap-2.5 px-3 py-2 rounded-lg text-sm text-text-secondary hover:text-text-primary hover:bg-surface-hover transition-colors duration-150 cursor-pointer border-none bg-transparent"
                  >
                    <span>{LANGUAGE_LABELS[lang]}</span>
                    {language === lang && (
                      <Check size={15} className="ml-auto text-accent shrink-0" />
                    )}
                  </button>
                ))}
              </div>
            )}
          </div>
        </div>
      </PopoverContent>
    </Popover>
  )
}
