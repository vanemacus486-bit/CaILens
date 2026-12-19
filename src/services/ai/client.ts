import { invoke } from '@tauri-apps/api/core'
import { isTauri } from '@/data/tauriFs'

export interface AiMessage {
  role: 'system' | 'user' | 'assistant'
  content: string
}

export function isAiAvailable(): boolean {
  return isTauri()
}

const nativeErrors = new Set([
  'invalid_url', 'invalid_key', 'required_key', 'unauthenticated', 'model', 'network',
  'rate_limited', 'invalid_response', 'unavailable',
])

export function normalizeAiBaseUrl(value: string): string {
  const input = value.trim()
  let url: URL
  try {
    if (!/^[a-z]+:\/\/[^/?#\\]+/i.test(input) || /[\\?#]/.test(input) ||
        input.split('/')[2].includes('@') || Array.from(input).some((char) => char.charCodeAt(0) < 32 || char.charCodeAt(0) === 127)) {
      throw new Error('invalid_url')
    }
    url = new URL(input)
  } catch {
    throw new Error('invalid_url')
  }
  const loopback = url.hostname === 'localhost' || /^127(?:\.\d{1,3}){3}$/.test(url.hostname) ||
    url.hostname === '[::1]' || /^\[::ffff:7f[\da-f]{2}:[\da-f]{1,4}\]$/.test(url.hostname)
  if (!(url.protocol === 'https:' || url.protocol === 'http:' && loopback) || url.port === '0') {
    throw new Error('invalid_url')
  }
  return url.href.replace(/\/+$/, '')
}

async function call<T>(command: string, args: Record<string, unknown>): Promise<T> {
  if (!isAiAvailable()) throw new Error('AI_UNAVAILABLE')
  try {
    return await invoke<T>(command, args)
  } catch (error) {
    const code = typeof error === 'string' ? error : error instanceof Error ? error.message : ''
    // eslint-disable-next-line preserve-caught-error -- A rejected invoke can contain sensitive platform details.
    throw new Error(nativeErrors.has(code) ? code : 'AI_REQUEST_FAILED')
  }
}

export function getKeyStatus(baseUrl: string): Promise<boolean> {
  return call('ai_get_key_status', { baseUrl: normalizeAiBaseUrl(baseUrl) })
}

export function saveKey(baseUrl: string, key: string): Promise<void> {
  return call('ai_set_key', { baseUrl: normalizeAiBaseUrl(baseUrl), key: key.trim() })
}

export function listModels(baseUrl: string): Promise<string[]> {
  return call('ai_list_models', { baseUrl: normalizeAiBaseUrl(baseUrl) })
}

export async function completeAi(
  config: { baseUrl: string; model: string },
  messages: AiMessage[],
): Promise<string> {
  const model = config.model.trim()
  if (!model) throw new Error('AI_INVALID_MODEL')
  return call('ai_complete', { baseUrl: normalizeAiBaseUrl(config.baseUrl), model, messages })
}
