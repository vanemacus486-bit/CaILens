import { useEffect, useState } from 'react'
import { useT } from '@/i18n/useT'
import { normalizeAiBaseUrl } from '@/services/ai/client'
import {
  DEFAULT_AI_CONFIG,
  getKeyStatus,
  isAiAvailable,
  listModels,
  loadAiConfig,
  saveAiConfig,
  saveKey,
  testConnection,
  type AiConfig,
} from '@/services/ai/settings'
import { SummaryPreferenceRows } from './SummaryPreferenceRows'
import { SettingsButton, SettingsHeader, SettingsNotice, SettingsRow, SettingsSection, SettingsSelect, SettingsToggle } from './ui'

const PROVIDERS = [
  { id: 'deepseek', baseUrl: DEFAULT_AI_CONFIG.baseUrl, model: DEFAULT_AI_CONFIG.model },
  { id: 'openai', baseUrl: 'https://api.openai.com/v1', model: 'gpt-4o-mini' },
  { id: 'siliconflow', baseUrl: 'https://api.siliconflow.cn/v1', model: '' },
  { id: 'openrouter', baseUrl: 'https://openrouter.ai/api/v1', model: '' },
  { id: 'custom', baseUrl: '', model: '' },
] as const

const DEEPSEEK_MODELS = [DEFAULT_AI_CONFIG.model, 'deepseek-reasoner']
const INPUT_CLASS = 'h-8 min-w-0 rounded-lg border border-border-subtle bg-surface-base px-3 font-sans text-xs text-text-primary placeholder:text-text-tertiary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent/30 disabled:opacity-50'

type KeyStatus = 'checking' | 'configured' | 'missing' | 'failed'
type ConnectionAction = 'key' | 'models' | 'test'
type EndpointFailure = 'settings.ai.model.failed' | 'settings.ai.test.failed'

function endpointErrorKey(error: unknown, fallback: EndpointFailure) {
  const code = error instanceof Error ? error.message : error
  switch (code) {
    case 'invalid_key':
    case 'required_key':
    case 'unauthenticated':
      return 'settings.ai.error.key'
    case 'AI_INVALID_MODEL':
    case 'model':
      return 'settings.ai.error.model'
    case 'network':
      return 'settings.ai.error.network'
    case 'rate_limited':
      return 'settings.ai.error.rateLimited'
    case 'invalid_url':
    case 'invalid_response':
    case 'AI_EMPTY_RESPONSE':
      return 'settings.ai.error.endpoint'
    default:
      return fallback
  }
}

type EndpointErrorKey = ReturnType<typeof endpointErrorKey>

function readEndpoint(value: string): string {
  try {
    return normalizeAiBaseUrl(value)
  } catch {
    return ''
  }
}

function ConnectionRows({ config, endpoint, ready, onModelChange }: {
  config: AiConfig
  endpoint: string
  ready: boolean
  onModelChange: (model: string) => void
}) {
  const t = useT()
  const [key, setKey] = useState('')
  const [keyStatus, setKeyStatus] = useState<KeyStatus>('checking')
  const [keyCheck, setKeyCheck] = useState(0)
  const [models, setModels] = useState<string[]>([])
  const [busy, setBusy] = useState<ConnectionAction>()
  const [keyError, setKeyError] = useState(false)
  const [modelNotice, setModelNotice] = useState<'settings.ai.model.empty' | EndpointErrorKey>()
  const [testResult, setTestResult] = useState<'settings.ai.test.ok' | EndpointErrorKey>()
  const modelOptions = [...new Set([...(config.provider === 'deepseek' ? DEEPSEEK_MODELS : []), ...models])]
  // The native client allows loopback endpoints to run without a key.
  const hostname = endpoint ? new URL(endpoint).hostname : ''
  const loopback = hostname === 'localhost' || hostname === '[::1]' ||
    /^127\./.test(hostname) || /^\[::ffff:7f[\da-f]{2}:[\da-f]{1,4}\]$/.test(hostname)
  const keyOptional = loopback && keyStatus === 'missing'
  const canRequest = (keyStatus === 'configured' || keyOptional) && !busy && !key.trim()
  const keyStatusLabel = keyOptional ? 'local' : keyStatus

  useEffect(() => {
    if (!ready || !endpoint) return
    let active = true
    async function checkKey() {
      try {
        const configured = await getKeyStatus(endpoint)
        if (active) setKeyStatus(configured ? 'configured' : 'missing')
      } catch {
        if (active) setKeyStatus('failed')
      }
    }
    const timer = setTimeout(() => void checkKey(), 150)
    return () => {
      active = false
      clearTimeout(timer)
    }
  }, [endpoint, keyCheck, ready])

  async function storeKey() {
    const value = key.trim()
    if (!ready || busy || !endpoint || !value) return
    setBusy('key')
    setKeyError(false)
    setTestResult(undefined)
    try {
      await saveKey(endpoint, value)
      setKey('')
      setModelNotice(undefined)
      setModels([])
      refreshKeyStatus()
    } catch {
      setKeyError(true)
    } finally {
      setBusy(undefined)
    }
  }

  function refreshKeyStatus() {
    setKeyStatus('checking')
    setKeyCheck((count) => count + 1)
  }

  async function fetchModels() {
    if (!canRequest) return
    setBusy('models')
    setModelNotice(undefined)
    try {
      const nextModels = await listModels(endpoint)
      setModels(nextModels)
      if (!nextModels.length) setModelNotice('settings.ai.model.empty')
    } catch (error) {
      setModelNotice(endpointErrorKey(error, 'settings.ai.model.failed'))
    } finally {
      setBusy(undefined)
    }
  }

  async function checkConnection() {
    const model = config.model.trim()
    if (!canRequest || !model) return
    setBusy('test')
    setTestResult(undefined)
    try {
      await testConnection({ ...config, baseUrl: endpoint, model })
      setTestResult('settings.ai.test.ok')
    } catch (error) {
      setTestResult(endpointErrorKey(error, 'settings.ai.test.failed'))
    } finally {
      setBusy(undefined)
    }
  }

  return (
    <>
      <SettingsRow
        anchor="ai-key"
        title={t('settings.ai.key')}
        description={ready ? t(endpoint ? `settings.ai.key.${keyStatusLabel}` : 'settings.ai.key.enterEndpoint') : undefined}
        controlClassName="flex-wrap"
        footer={keyError && <SettingsNotice tone="danger">{t('settings.ai.key.saveFailed')}</SettingsNotice>}
      >
        <input
          aria-label={t('settings.ai.key')}
          className={`${INPUT_CLASS} w-44 max-w-full`}
          type="password"
          autoComplete="off"
          spellCheck={false}
          value={key}
          disabled={!endpoint || busy === 'key'}
          placeholder={t('settings.ai.key.placeholder')}
          onChange={(event) => setKey(event.currentTarget.value)}
        />
        <SettingsButton size="md" disabled={!endpoint || !key.trim() || Boolean(busy)} onClick={() => void storeKey()}>
          {t(busy === 'key' ? 'settings.ai.saving' : 'settings.ai.key.save')}
        </SettingsButton>
        {endpoint && keyStatus === 'failed' && (
          <SettingsButton size="md" onClick={refreshKeyStatus}>{t('settings.advanced.retry')}</SettingsButton>
        )}
      </SettingsRow>

      <SettingsRow
        anchor="ai-model"
        title={t('settings.ai.model')}
        description={t('settings.ai.model.hint')}
        layout="stacked"
        footer={modelNotice && (
          <SettingsNotice tone={modelNotice === 'settings.ai.model.empty' ? 'info' : 'warning'}>
            {t(modelNotice)}
            {modelNotice !== 'settings.ai.model.empty' && modelNotice !== 'settings.ai.model.failed' && (
              <p>{t('settings.ai.model.manualFallback')}</p>
            )}
          </SettingsNotice>
        )}
      >
        <input
          aria-label={t('settings.ai.model')}
          className={`${INPUT_CLASS} w-52 max-w-full`}
          spellCheck={false}
          autoComplete="off"
          value={config.model}
          disabled={busy === 'test'}
          onChange={(event) => {
            setTestResult(undefined)
            onModelChange(event.currentTarget.value)
          }}
        />
        {modelOptions.length > 0 && (
          <select
            aria-label={t('settings.ai.model.choose')}
            className={`${INPUT_CLASS} w-44 max-w-full`}
            value=""
            disabled={busy === 'test'}
            onChange={(event) => {
              setTestResult(undefined)
              onModelChange(event.currentTarget.value)
            }}
          >
            <option value="" disabled>{t('settings.ai.model.choose')}</option>
            {modelOptions.map((model) => <option key={model} value={model}>{model}</option>)}
          </select>
        )}
        <SettingsButton size="md" disabled={!canRequest} onClick={() => void fetchModels()}>
          {t(busy === 'models' ? 'settings.ai.model.fetching' : 'settings.ai.model.fetch')}
        </SettingsButton>
      </SettingsRow>

      <SettingsRow
        anchor="ai-test"
        title={t('settings.ai.test')}
        description={t(keyOptional ? 'settings.ai.test.localHint' : 'settings.ai.test.hint')}
        footer={testResult && (
          <SettingsNotice tone={testResult === 'settings.ai.test.ok' ? 'info' : 'danger'}>
            {t(testResult)}
          </SettingsNotice>
        )}
      >
        <SettingsButton size="md" disabled={!canRequest || !config.model.trim()} onClick={() => void checkConnection()}>
          {t(busy === 'test' ? 'settings.ai.test.testing' : 'settings.ai.test')}
        </SettingsButton>
      </SettingsRow>
    </>
  )
}

export function SettingsAi() {
  const t = useT()
  const available = isAiAvailable()
  const [saved, setSaved] = useState<AiConfig>()
  const [config, setConfig] = useState<AiConfig>(DEFAULT_AI_CONFIG)
  const [advancedOpen, setAdvancedOpen] = useState(false)
  const [loadFailed, setLoadFailed] = useState(false)
  const [loadAttempt, setLoadAttempt] = useState(0)
  const [saveStatus, setSaveStatus] = useState<'saving' | 'saved' | 'failed'>()
  const ready = available && Boolean(saved)
  const providerPreset = PROVIDERS.find(({ id }) => id === config.provider)
  const endpoint = readEndpoint(config.baseUrl)
  const model = config.model.trim()
  const invalidUrl = Boolean(config.baseUrl.trim()) && !endpoint
  const validTime = /^([01]\d|2[0-3]):[0-5]\d$/.test(config.summaryTime)
  const needsModel = config.autoSummary && !(endpoint && model)
  const canSave = ready && !invalidUrl && validTime && !needsModel
  const changed = saved && (config.provider !== saved.provider || endpoint !== readEndpoint(saved.baseUrl) || model !== saved.model ||
    config.autoSummary !== saved.autoSummary || config.summaryTime !== saved.summaryTime ||
    config.learnPreferences !== saved.learnPreferences || Boolean(config.includeNotes) !== Boolean(saved.includeNotes) ||
    Boolean(config.showSummaryTime) !== Boolean(saved.showSummaryTime) ||
    (config.summaryInstructions?.trim() ?? '') !== (saved.summaryInstructions?.trim() ?? ''))

  useEffect(() => {
    if (!available) return
    let active = true
    async function load() {
      try {
        const value = await loadAiConfig()
        if (!active) return
        setSaved(value)
        setConfig(value)
        const preset = PROVIDERS.find(({ id }) => id === value.provider)
        setAdvancedOpen(!preset || preset.id === 'custom' || readEndpoint(value.baseUrl) !== preset.baseUrl)
      } catch {
        if (active) setLoadFailed(true)
      }
    }
    void load()
    return () => { active = false }
  }, [available, loadAttempt])

  function changeConfig(patch: Partial<AiConfig>) {
    setSaveStatus(undefined)
    setConfig((current) => ({ ...current, ...patch }))
  }

  async function saveSettings() {
    if (!canSave || !changed || saveStatus === 'saving') return
    setSaveStatus('saving')
    try {
      const next = await saveAiConfig({ ...config, baseUrl: endpoint, model })
      setSaved(next)
      setConfig(next)
      setSaveStatus('saved')
    } catch {
      setSaveStatus('failed')
    }
  }

  return (
    <div className="flex flex-col gap-7">
      <SettingsHeader title={t('settings.tab.ai')} description={t('settings.tab.ai.desc')} />
      {!available && <SettingsNotice>{t('settings.ai.desktopOnly')}</SettingsNotice>}
      {available && !ready && !loadFailed && <SettingsNotice>{t('settings.ai.loading')}</SettingsNotice>}
      {loadFailed && (
        <SettingsNotice tone="danger">
          <p>{t('settings.ai.loadFailed')}</p>
          <SettingsButton
            className="mt-2"
            onClick={() => {
              setLoadFailed(false)
              setLoadAttempt((attempt) => attempt + 1)
            }}
          >
            {t('settings.advanced.retry')}
          </SettingsButton>
        </SettingsNotice>
      )}

      <fieldset disabled={!ready || saveStatus === 'saving'} className="flex min-w-0 flex-col gap-7">
        <SettingsSection title={t('settings.ai.connection')}>
          <SettingsRow anchor="ai-provider" title={t('settings.ai.provider')}>
            <SettingsSelect
              label={t('settings.ai.provider')}
              value={providerPreset?.id ?? 'custom'}
              items={PROVIDERS.map(({ id }) => ({ id, label: t(`settings.ai.provider.${id}`) }))}
              onChange={(provider) => {
                const preset = PROVIDERS.find(({ id }) => id === provider)
                if (!preset) return
                changeConfig({ provider, baseUrl: preset.baseUrl, model: preset.model })
                setAdvancedOpen(provider === 'custom')
              }}
            />
          </SettingsRow>

          <SettingsRow
            anchor="ai-base-url"
            title={t('settings.ai.advanced')}
            description={t('settings.ai.advanced.hint')}
            footer={advancedOpen && (
              <div className="flex max-w-sm flex-col gap-1.5 text-xs text-text-secondary" id="ai-base-url-field">
                <label htmlFor="ai-base-url-input">{t('settings.ai.baseUrl')}</label>
                <input
                  id="ai-base-url-input"
                  className={`${INPUT_CLASS} w-full`}
                  value={config.baseUrl}
                  inputMode="url"
                  autoComplete="off"
                  spellCheck={false}
                  aria-invalid={invalidUrl}
                  aria-describedby={invalidUrl ? 'ai-base-url-error' : undefined}
                  onChange={(event) => changeConfig({ baseUrl: event.currentTarget.value })}
                />
                {invalidUrl && <span id="ai-base-url-error" role="alert" className="text-color-text-danger">{t('settings.ai.baseUrl.invalid')}</span>}
              </div>
            )}
          >
            <SettingsButton size="md" aria-expanded={advancedOpen} aria-controls={advancedOpen ? 'ai-base-url-field' : undefined} onClick={() => setAdvancedOpen(!advancedOpen)}>
              {t(advancedOpen ? 'settings.ai.advanced.hide' : 'settings.ai.advanced.show')}
            </SettingsButton>
          </SettingsRow>

          <ConnectionRows key={`${config.provider}:${endpoint}`} config={config} endpoint={endpoint} ready={ready} onModelChange={(model) => changeConfig({ model })} />
        </SettingsSection>

        <SettingsSection title={t('settings.ai.review')}>
          <SettingsRow anchor="ai-auto-summary" title={t('settings.ai.auto')} description={t('settings.ai.auto.hint')}>
            <SettingsToggle label={t('settings.ai.auto')} checked={config.autoSummary} onChange={(autoSummary) => changeConfig({
              autoSummary,
              ...(!autoSummary && !validTime ? { summaryTime: saved?.summaryTime ?? DEFAULT_AI_CONFIG.summaryTime } : {}),
            })} />
          </SettingsRow>
          <SettingsRow anchor="ai-summary-time" title={t('settings.ai.time')} description={t('settings.ai.time.hint')}>
            <input
              aria-label={t('settings.ai.time')}
              className={`${INPUT_CLASS} w-auto`}
              type="time"
              value={config.summaryTime}
              disabled={!config.autoSummary}
              aria-invalid={config.autoSummary && !validTime}
              onChange={(event) => changeConfig({ summaryTime: event.currentTarget.value })}
            />
          </SettingsRow>
          <SettingsRow anchor="ai-preferences" title={t('settings.ai.preferences')} description={t('settings.ai.preferences.hint')}>
            <SettingsToggle label={t('settings.ai.preferences')} checked={config.learnPreferences} onChange={(learnPreferences) => changeConfig({ learnPreferences })} />
          </SettingsRow>
          <SummaryPreferenceRows config={config} onChange={changeConfig} />
        </SettingsSection>

        <div className="flex flex-wrap items-center justify-end gap-2">
          {needsModel && <span role="status" className="text-xs text-text-secondary">{t('settings.ai.auto.needsModel')}</span>}
          {!validTime && <span role="status" className="text-xs text-text-secondary">{t('settings.ai.time.invalid')}</span>}
          {saveStatus === 'failed' && <span role="alert" className="text-xs text-color-text-danger">{t('settings.ai.saveFailed')}</span>}
          {saveStatus === 'saved' && <span role="status" className="text-xs text-text-secondary">{t('settings.ai.saved')}</span>}
          <SettingsButton size="md" variant="primary" disabled={!changed || !canSave} onClick={() => void saveSettings()}>
            {t(saveStatus === 'saving' ? 'settings.ai.saving' : 'settings.ai.save')}
          </SettingsButton>
        </div>
      </fieldset>
    </div>
  )
}
