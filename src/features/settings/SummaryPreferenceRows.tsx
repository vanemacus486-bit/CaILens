import { useEffect, useState } from 'react'
import {
  AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent, AlertDialogDescription, AlertDialogTitle,
} from '@/components/ui/alert-dialog'
import type { DailySummaryStyle } from '@/domain/dailySummary'
import { useT } from '@/i18n/useT'
import { loadLearnedSummaryStyle, resetLearnedSummaryStyle } from '@/services/ai/dailySummary'
import type { AiConfig } from '@/services/ai/settings'
import { SettingsButton, SettingsNotice, SettingsRow, SettingsToggle } from './ui'

export function SummaryPreferenceRows({ config, onChange }: {
  config: AiConfig
  onChange: (patch: Partial<AiConfig>) => void
}) {
  const t = useT()
  const [open, setOpen] = useState(false)
  const [learned, setLearned] = useState<DailySummaryStyle | 'loading' | 'failed'>('loading')
  const [loadAttempt, setLoadAttempt] = useState(0)
  const [confirmReset, setConfirmReset] = useState(false)
  const [resetStatus, setResetStatus] = useState<'saving' | 'saved' | 'failed'>()

  useEffect(() => {
    if (!open) return
    let active = true
    void loadLearnedSummaryStyle().then(
      (style) => { if (active) setLearned(style) },
      () => { if (active) setLearned('failed') },
    )
    return () => { active = false }
  }, [open, loadAttempt])

  async function resetStyle() {
    if (resetStatus === 'saving') return
    setResetStatus('saving')
    try {
      await resetLearnedSummaryStyle()
      setLearned({})
      setResetStatus('saved')
    } catch {
      setResetStatus('failed')
    }
  }

  return (
    <SettingsRow
      anchor="ai-summary-preferences"
      title={t('settings.ai.summaryPreferences')}
      footer={open && (
        <div id="ai-summary-preference-fields" className="divide-y divide-border-subtle rounded-lg border border-border-subtle">
          <SettingsRow title={t('settings.ai.includeNotes')} description={t('settings.ai.includeNotes.hint')}>
            <SettingsToggle label={t('settings.ai.includeNotes')} checked={config.includeNotes === true} onChange={(includeNotes) => onChange({ includeNotes })} />
          </SettingsRow>
          <SettingsRow title={t('settings.ai.showSummaryTime')}>
            <SettingsToggle label={t('settings.ai.showSummaryTime')} checked={config.showSummaryTime === true} onChange={(showSummaryTime) => onChange({ showSummaryTime })} />
          </SettingsRow>
          <SettingsRow title={<label htmlFor="ai-summary-instructions">{t('settings.ai.summaryInstructions')}</label>} layout="stacked">
            <textarea
              id="ai-summary-instructions"
              className="min-h-16 w-full resize-y rounded-lg border border-border-subtle bg-surface-base px-3 py-2 font-sans text-xs text-text-primary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent/30 disabled:opacity-50"
              value={config.summaryInstructions ?? ''}
              onChange={(event) => onChange({ summaryInstructions: event.currentTarget.value })}
            />
          </SettingsRow>
          <SettingsRow
            title={t('settings.ai.learnedStyle')}
            description={learned === 'loading' ? t('settings.ai.learnedStyle.loading') : undefined}
            footer={(
              <>
                {learned === 'failed' && <SettingsNotice tone="danger">{t('settings.ai.learnedStyle.loadFailed')}</SettingsNotice>}
                {typeof learned === 'object' && (
                  <div className="space-y-1 text-xs text-text-secondary" role="status">
                    {learned.length && <p>{t(`settings.ai.learnedStyle.${learned.length}`)}</p>}
                    {learned.grouping && <p>{t(`settings.ai.learnedStyle.${learned.grouping}`)}</p>}
                    {Boolean(learned.categoryOrder?.length) && <p>{learned.categoryOrder?.join(' → ')}</p>}
                    {!learned.length && !learned.grouping && !learned.categoryOrder?.length && <p>{t('settings.ai.learnedStyle.empty')}</p>}
                  </div>
                )}
                {resetStatus === 'saved' && <SettingsNotice className="mt-2">{t('settings.ai.learnedStyle.cleared')}</SettingsNotice>}
                {resetStatus === 'failed' && <SettingsNotice className="mt-2" tone="danger">{t('settings.ai.learnedStyle.clearFailed')}</SettingsNotice>}
              </>
            )}
          >
            {learned === 'failed' ? (
              <SettingsButton size="md" onClick={() => {
                setLearned('loading')
                setLoadAttempt((attempt) => attempt + 1)
              }}>{t('settings.advanced.retry')}</SettingsButton>
            ) : (
              <SettingsButton size="md" disabled={learned === 'loading' || resetStatus === 'saving'} onClick={() => setConfirmReset(true)}>
                {t(resetStatus === 'saving' ? 'settings.ai.learnedStyle.clearing' : 'settings.ai.learnedStyle.clear')}
              </SettingsButton>
            )}
          </SettingsRow>
          <AlertDialog open={confirmReset} onOpenChange={setConfirmReset}>
            <AlertDialogContent>
              <AlertDialogTitle>{t('settings.ai.learnedStyle.clear')}</AlertDialogTitle>
              <AlertDialogDescription className="mt-2">{t('settings.ai.learnedStyle.confirmClear')}</AlertDialogDescription>
              <div className="mt-4 flex justify-end gap-2">
                <AlertDialogCancel>{t('common.cancel')}</AlertDialogCancel>
                <AlertDialogAction onClick={() => void resetStyle()}>{t('common.confirm')}</AlertDialogAction>
              </div>
            </AlertDialogContent>
          </AlertDialog>
        </div>
      )}
    >
      <SettingsButton
        size="md"
        aria-expanded={open}
        aria-controls={open ? 'ai-summary-preference-fields' : undefined}
        disabled={resetStatus === 'saving'}
        onClick={() => {
          setLearned('loading')
          setResetStatus(undefined)
          setOpen(!open)
        }}
      >
        {t(open ? 'settings.ai.summaryPreferences.hide' : 'settings.ai.summaryPreferences.show')}
      </SettingsButton>
    </SettingsRow>
  )
}
