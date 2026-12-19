import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import * as summary from '@/services/ai/dailySummary'
import * as ai from '@/services/ai/settings'
import { SettingsAi } from '../SettingsAi'

vi.mock('@/services/ai/settings', async (importOriginal) => ({
  ...await importOriginal<typeof ai>(),
  getKeyStatus: vi.fn(),
  isAiAvailable: vi.fn(),
  listModels: vi.fn(),
  loadAiConfig: vi.fn(),
  saveAiConfig: vi.fn(),
  saveKey: vi.fn(),
  testConnection: vi.fn(),
}))

vi.mock('@/services/ai/dailySummary', () => ({
  loadLearnedSummaryStyle: vi.fn(),
  resetLearnedSummaryStyle: vi.fn(),
}))

beforeEach(() => {
  vi.resetAllMocks()
  vi.mocked(summary.loadLearnedSummaryStyle).mockResolvedValue({})
  vi.mocked(ai.isAiAvailable).mockReturnValue(true)
  vi.mocked(ai.loadAiConfig).mockResolvedValue({ ...ai.DEFAULT_AI_CONFIG })
  vi.mocked(ai.getKeyStatus).mockResolvedValue(true)
  vi.mocked(ai.saveAiConfig).mockImplementation(async (value) => value)
})

afterEach(cleanup)

function button(name: string) {
  return screen.getByRole('button', { name })
}

async function renderReady() {
  render(<SettingsAi />)
  await screen.findByText('当前端点已配置密钥。')
}

describe('AI 功能设置', () => {
  it('浏览器显示可用范围，且不会尝试读取桌面凭据', () => {
    vi.mocked(ai.isAiAvailable).mockReturnValue(false)
    render(<SettingsAi />)
    expect(screen.getByText('模型连接与今日整理可在桌面应用中使用。')).toBeInTheDocument()
    expect(button('测试连接')).toBeDisabled()
    expect(ai.loadAiConfig).not.toHaveBeenCalled()
    expect(ai.getKeyStatus).not.toHaveBeenCalled()
  })

  it('切换地址后清空待保存密钥与拉取结果，使用新地址检查并保存密钥', async () => {
    const user = userEvent.setup()
    const newEndpoint = 'https://model.example.test/v1'
    vi.mocked(ai.getKeyStatus).mockImplementation(async (endpoint) => endpoint === ai.DEFAULT_AI_CONFIG.baseUrl)
    vi.mocked(ai.listModels).mockResolvedValue(['remote-model'])
    await renderReady()
    await user.click(button('拉取模型'))
    await screen.findByRole('option', { name: 'remote-model' })

    await user.click(screen.getByLabelText('API Key'))
    await user.paste('draft-old-key')
    await user.click(button('展开'))
    fireEvent.change(screen.getByLabelText('Base URL'), { target: { value: `${newEndpoint}/` } })
    expect(screen.getByLabelText('API Key')).toHaveValue('')
    expect(screen.queryByRole('option', { name: 'remote-model' })).not.toBeInTheDocument()
    await screen.findByText('当前端点未配置密钥。')
    expect(ai.getKeyStatus).toHaveBeenLastCalledWith(newEndpoint)
    expect(button('测试连接')).toBeDisabled()

    await user.click(screen.getByLabelText('API Key'))
    await user.paste('new-key')
    vi.mocked(ai.getKeyStatus).mockResolvedValueOnce(true)
    await user.click(button('保存密钥'))
    expect(ai.saveKey).toHaveBeenCalledExactlyOnceWith(newEndpoint, 'new-key')
    await screen.findByText('当前端点已配置密钥。')
    expect(screen.getByLabelText('API Key')).toHaveValue('')
  })

  it('拉取失败后仍能手填模型，并用当前连接草稿测试', async () => {
    const user = userEvent.setup()
    vi.mocked(ai.listModels).mockRejectedValue(new Error('network'))
    await renderReady()
    await user.selectOptions(screen.getByRole('combobox', { name: '选择模型' }), 'deepseek-reasoner')
    const model = screen.getByRole('textbox', { name: '模型' })
    expect(model).toHaveValue('deepseek-reasoner')
    await user.click(button('拉取模型'))
    expect(await screen.findByRole('alert')).toHaveTextContent('网络连接失败或请求超时。')
    expect(screen.getByRole('alert')).toHaveTextContent('也可手动填写模型 ID。')
    fireEvent.change(model, { target: { value: ' manual-model ' } })
    await user.click(button('测试连接'))
    expect(ai.testConnection).toHaveBeenCalledWith(expect.objectContaining({
      baseUrl: ai.DEFAULT_AI_CONFIG.baseUrl,
      model: 'manual-model',
    }))
    expect(await screen.findByText('连接成功。')).toBeInTheDocument()
    expect(ai.saveAiConfig).not.toHaveBeenCalled()
  })

  it.each([
    ['openai', 'https://api.openai.com/v1', 'gpt-4o-mini'],
    ['siliconflow', 'https://api.siliconflow.cn/v1', ''],
    ['openrouter', 'https://openrouter.ai/api/v1', ''],
  ])('预设 %s 使用对应地址和模型默认值', async (provider, baseUrl, model) => {
    const user = userEvent.setup()
    await renderReady()
    await user.selectOptions(screen.getByRole('combobox', { name: '模型服务商' }), provider)
    expect(screen.queryByLabelText('Base URL')).not.toBeInTheDocument()
    expect(screen.getByRole('textbox', { name: '模型' })).toHaveValue(model)
    await waitFor(() => expect(ai.getKeyStatus).toHaveBeenLastCalledWith(baseUrl))
    expect(button('测试连接').hasAttribute('disabled')).toBe(!model)
    await user.click(button('保存设置'))
    expect(ai.saveAiConfig).toHaveBeenCalledWith(expect.objectContaining({ provider, baseUrl, model }))
  })

  it.each([
    ['unauthenticated', '检查 API Key 和访问权限'],
    ['model', '核对模型 ID'],
    ['rate_limited', '检查额度和余额'],
  ])('测试连接说明 %s 的处理方式，改模型后清除结果', async (code, action) => {
    const user = userEvent.setup()
    vi.mocked(ai.testConnection).mockRejectedValueOnce(new Error(code))
    await renderReady()
    await user.click(button('测试连接'))
    expect(await screen.findByRole('alert')).toHaveTextContent(action)
    expect(button('测试连接')).toBeEnabled()
    fireEvent.change(screen.getByRole('textbox', { name: '模型' }), { target: { value: 'next-model' } })
    expect(screen.queryByRole('alert')).not.toBeInTheDocument()
  })

  it('整理偏好默认折叠，保存三个配置字段并可单独清除学习结果', async () => {
    const user = userEvent.setup()
    vi.mocked(summary.loadLearnedSummaryStyle).mockResolvedValue({ length: 'shorter', grouping: 'combine' })
    vi.mocked(summary.resetLearnedSummaryStyle).mockRejectedValueOnce(new Error('AI_STORAGE_WRITE'))
    await renderReady()
    const disclosure = button('展开整理偏好')
    expect(disclosure).toHaveAttribute('aria-expanded', 'false')
    expect(screen.queryByLabelText('额外表达要求')).not.toBeInTheDocument()
    expect(summary.loadLearnedSummaryStyle).not.toHaveBeenCalled()

    await user.click(disclosure)
    expect(await screen.findByText('篇幅更简短')).toBeInTheDocument()
    expect(screen.getByText('倾向合并相近条目')).toBeInTheDocument()
    const notes = screen.getByRole('switch', { name: '包含事件备注' })
    const specificTime = screen.getByRole('switch', { name: '在整理中显示具体时间' })
    expect(notes).not.toBeChecked()
    expect(specificTime).not.toBeChecked()
    await user.click(notes)
    await user.click(specificTime)
    await user.type(screen.getByLabelText('额外表达要求'), '写得简短些')

    await user.click(button('清除已学习偏好'))
    await user.click(button('确认'))
    expect(await screen.findByRole('alert')).toHaveTextContent('无法清除已学习的偏好。请重试。')
    expect(screen.getByText('篇幅更简短')).toBeInTheDocument()
    await user.click(button('清除已学习偏好'))
    await user.click(button('确认'))
    expect(await screen.findByText('暂无可参考的编辑偏好。')).toBeInTheDocument()
    expect(summary.resetLearnedSummaryStyle).toHaveBeenCalledTimes(2)
    expect(ai.saveAiConfig).not.toHaveBeenCalled()
    await user.click(button('保存设置'))
    expect(ai.saveAiConfig).toHaveBeenCalledWith(expect.objectContaining({
      includeNotes: true, showSummaryTime: true, summaryInstructions: '写得简短些',
    }))
  })

  it('本机兼容端点允许在无密钥时拉取模型和测试连接', async () => {
    const user = userEvent.setup()
    const endpoint = 'http://127.0.0.1:11434/v1'
    vi.mocked(ai.loadAiConfig).mockResolvedValue({
      ...ai.DEFAULT_AI_CONFIG, provider: 'custom', baseUrl: endpoint, model: 'local-model',
    })
    vi.mocked(ai.getKeyStatus).mockResolvedValue(false)
    vi.mocked(ai.listModels).mockResolvedValue(['local-model'])
    render(<SettingsAi />)
    await screen.findByText('本机接口可留空密钥。')
    await user.click(button('拉取模型'))
    await screen.findByRole('option', { name: 'local-model' })
    expect(ai.listModels).toHaveBeenCalledExactlyOnceWith(endpoint)
    await user.click(button('测试连接'))
    expect(await screen.findByText('连接成功。')).toBeInTheDocument()
  })

  it('设置读取失败提供可用的重试按钮', async () => {
    const user = userEvent.setup()
    vi.mocked(ai.loadAiConfig).mockRejectedValueOnce(new Error('AI_STORAGE_READ'))
    render(<SettingsAi />)
    expect(await screen.findByRole('alert')).toHaveTextContent('无法读取 AI 设置。')
    await user.click(button('重新检查'))
    expect(await screen.findByText('当前端点已配置密钥。')).toBeInTheDocument()
    expect(screen.queryByRole('alert')).not.toBeInTheDocument()
  })

  it('保存整理时间与编辑偏好，配置写入失败后保留草稿供重试', async () => {
    const user = userEvent.setup()
    vi.mocked(ai.loadAiConfig).mockResolvedValue({ ...ai.DEFAULT_AI_CONFIG, learnPreferences: false })
    vi.mocked(ai.saveAiConfig).mockRejectedValueOnce(new Error('AI_STORAGE_WRITE'))
    await renderReady()
    const time = screen.getByLabelText('整理时间')
    expect(time).toBeDisabled()
    await user.click(screen.getByRole('switch', { name: '自动整理' }))
    fireEvent.change(time, { target: { value: '21:30' } })
    await user.click(screen.getByRole('switch', { name: '参考编辑偏好' }))
    await user.click(button('保存设置'))
    expect(await screen.findByRole('alert')).toHaveTextContent('无法保存设置。请重试。')
    expect(time).toHaveValue('21:30')
    await user.click(button('保存设置'))
    expect(await screen.findByText('设置已保存。')).toBeInTheDocument()
    await waitFor(() => expect(button('保存设置')).toBeDisabled())
    expect(ai.saveAiConfig).toHaveBeenLastCalledWith({
      ...ai.DEFAULT_AI_CONFIG,
      autoSummary: true,
      summaryTime: '21:30',
      learnPreferences: true,
    })
  })
})
