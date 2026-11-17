import { useEffect, useState } from 'react'
import { relaunchApp } from '@/lib/appUpdate'
import { useDesktopSettingsStore } from '@/stores/desktopSettingsStore'
import { isTauriDesktop } from '@/lib/platform'
import { useT } from '@/i18n/useT'
import { SettingsButton, SettingsRow, SettingsSection, SettingsToggle } from './ui'

/** Native machine preferences, kept here rather than in portable user settings. */
export function SettingsAdvanced() {
  const t = useT()
  const desktop = isTauriDesktop()
  const [restarting, setRestarting] = useState(false)
  const [restartError, setRestartError] = useState('')
  const restart = async () => {
    setRestarting(true)
    setRestartError('')
    try {
      await relaunchApp()
    } catch (error) {
      setRestartError(error instanceof Error ? error.message : String(error))
    } finally {
      setRestarting(false)
    }
  }
  const { cli, hardware, cliError, hardwareError, cliBusy, hardwareBusy, load, toggleCli, toggleHardware } = useDesktopSettingsStore()

  useEffect(() => {
    if (!desktop) return
    void load()
    // Re-check after another window changes a machine preference.
    const refresh = () => void load()
    window.addEventListener('focus', refresh)
    return () => window.removeEventListener('focus', refresh)
  }, [desktop, load])

  return (
    <SettingsSection title={t('settings.advanced.title')} description={t(desktop ? 'settings.advanced.description' : 'settings.advanced.desktopOnly')}>
      <div>
        <SettingsRow
          anchor="about-cli"
          title={t('settings.advanced.cli')}
          description={t('settings.advanced.cliHint')}
        >
          <SettingsToggle
            checked={cli ? cli.enabled || cli.installed : false}
            disabled={!desktop || cliBusy || !cli?.supported || (!cli.installed && !cli.canEnable)}
            onChange={(enabled) => void toggleCli(enabled)}
            label={t('settings.advanced.cli')}
          />
        </SettingsRow>
        {desktop && cli && (
          <div className="px-4 pb-3 font-sans text-xs leading-relaxed text-text-tertiary">
            {!cli.supported ? t('settings.advanced.windowsOnly') : (
              <>
                {cli.enabled ? (
                  <>
                    <p>{t('settings.advanced.cliReady')}</p>
                    <code className="select-text break-all">cailens help</code>
                    {cli.commandPath && <p className="mt-1 select-text break-all">{cli.commandPath}</p>}
                  </>
                ) : !cli.nodeAvailable ? <p>{t('settings.advanced.nodeRequired')}</p>
                  : !cli.resourcesAvailable ? <p>{t('settings.advanced.cliResourcesMissing')}</p>
                    : null}
                {cli.reason && <p className="mt-1 select-text break-words">{cli.reason}</p>}
                {cli.restartTerminal && <p className="mt-1">{t('settings.advanced.terminalRestart')}</p>}
              </>
            )}
          </div>
        )}
        {cliError && (
          <div role="alert" className="px-4 pb-3 font-sans text-xs text-color-text-danger">
            <p className="break-words">{t('settings.advanced.failed')} {cliError}</p>
            <SettingsButton disabled={cliBusy} onClick={() => void load()}>{t('settings.advanced.retry')}</SettingsButton>
          </div>
        )}
      </div>
      <div>
        <SettingsRow
          anchor="about-hardware-acceleration"
          title={t('settings.advanced.hardware')}
          description={t('settings.advanced.hardwareHint')}
        >
          <SettingsToggle
            checked={hardware?.enabled ?? true}
            disabled={!desktop || hardwareBusy || !hardware?.supported}
            onChange={(enabled) => void toggleHardware(enabled)}
            label={t('settings.advanced.hardware')}
          />
        </SettingsRow>
        {desktop && hardware && (
          <p role="status" className="px-4 pb-3 font-sans text-xs leading-relaxed text-text-tertiary">
            {!hardware.supported ? t('settings.advanced.windowsOnly')
              : hardware.restartRequired ? t('settings.advanced.restartRequired')
                : t('settings.advanced.hardwareRestartHint')}
          </p>
        )}
        {desktop && hardware?.supported && hardware.restartRequired && (
          <div className="px-4 pb-3">
            <SettingsButton disabled={restarting || hardwareBusy} onClick={() => void restart()}>
              {t('settings.advanced.restartNow')}
            </SettingsButton>
            {restartError && <p role="alert" className="mt-2 text-xs text-color-text-danger">{t('settings.advanced.failed')} {restartError}</p>}
          </div>
        )}
        {hardwareError && (
          <div role="alert" className="px-4 pb-3 font-sans text-xs text-color-text-danger">
            <p className="break-words">{t('settings.advanced.failed')} {hardwareError}</p>
            <SettingsButton disabled={hardwareBusy} onClick={() => void load()}>{t('settings.advanced.retry')}</SettingsButton>
          </div>
        )}
      </div>
    </SettingsSection>
  )
}
