import { readAiRecord, withAiRecordLock, writeAiRecord } from '@/data/aiStorage'
import { completeAi, normalizeAiBaseUrl } from './client'

export { getKeyStatus, isAiAvailable, listModels, saveKey } from './client'

export interface AiConfig {
  baseUrl: string
  model: string
  provider: string
  autoSummary: boolean
  summaryTime: string
  learnPreferences: boolean
  includeNotes?: boolean
  summaryInstructions?: string
  showSummaryTime?: boolean
  autoSummarySince?: number
}

export const DEFAULT_AI_CONFIG: Readonly<AiConfig> = {
  baseUrl: 'https://api.deepseek.com',
  model: 'deepseek-chat',
  provider: 'deepseek',
  autoSummary: false,
  summaryTime: '22:30',
  learnPreferences: true,
}

const configRecord = 'config'
const timePattern = /^(?:[01]\d|2[0-3]):[0-5]\d$/

export async function loadAiConfig(): Promise<AiConfig> {
  const value = await readAiRecord(configRecord)
  if (value === null) return { ...DEFAULT_AI_CONFIG }
  if (typeof value !== 'object' || !value) throw new Error('AI_STORAGE_READ')
  const fields = value as Partial<AiConfig>
  return {
    baseUrl: typeof fields.baseUrl === 'string' ? fields.baseUrl : DEFAULT_AI_CONFIG.baseUrl,
    model: typeof fields.model === 'string' ? fields.model : DEFAULT_AI_CONFIG.model,
    provider: typeof fields.provider === 'string' ? fields.provider : DEFAULT_AI_CONFIG.provider,
    autoSummary: fields.autoSummary === true,
    summaryTime: typeof fields.summaryTime === 'string' && timePattern.test(fields.summaryTime)
      ? fields.summaryTime : DEFAULT_AI_CONFIG.summaryTime,
    learnPreferences: typeof fields.learnPreferences === 'boolean'
      ? fields.learnPreferences : DEFAULT_AI_CONFIG.learnPreferences,
    includeNotes: fields.includeNotes === true,
    summaryInstructions: typeof fields.summaryInstructions === 'string' ? fields.summaryInstructions : undefined,
    showSummaryTime: fields.showSummaryTime === true,
    autoSummarySince: typeof fields.autoSummarySince === 'number' && Number.isFinite(fields.autoSummarySince)
      ? fields.autoSummarySince : undefined,
  }
}

export async function saveAiConfig(config: AiConfig): Promise<AiConfig> {
  if (!timePattern.test(config.summaryTime)) throw new Error('AI_INVALID_TIME')
  const value: AiConfig = {
    baseUrl: config.baseUrl.trim() ? normalizeAiBaseUrl(config.baseUrl) : '',
    model: config.model.trim(),
    provider: config.provider.trim() || DEFAULT_AI_CONFIG.provider,
    autoSummary: config.autoSummary,
    summaryTime: config.summaryTime,
    learnPreferences: config.learnPreferences,
    includeNotes: config.includeNotes === true,
    summaryInstructions: config.summaryInstructions?.trim(),
    showSummaryTime: config.showSummaryTime === true,
  }
  if (value.autoSummary && (!value.baseUrl || !value.model)) throw new Error('AI_NOT_CONFIGURED')
  return withAiRecordLock(configRecord, async () => {
    const previous = await loadAiConfig()
    if (value.autoSummary) value.autoSummarySince = previous.autoSummarySince ?? Date.now()
    await writeAiRecord(configRecord, value)
    return value
  })
}

export async function testConnection(config: AiConfig): Promise<void> {
  const response = await completeAi(config, [{ role: 'user', content: 'Reply with OK only.' }])
  if (typeof response !== 'string' || !response.trim()) throw new Error('AI_EMPTY_RESPONSE')
}
