/**
 * # 事件注释（纯函数）
 *
 * 右键事件块加的「简短注释」存进 `CalendarEvent.description`，
 * 这样周视图块、详情卡和导入数据本来就有的描述字段共用同一份文本，
 * 不需要新增存储字段或数据库迁移。
 */

/** 注释上限（按码点计）。与输入框的 maxLength 保持一致。 */
export const EVENT_NOTE_MAX_LENGTH = 200

/**
 * 归一化用户输入的注释：
 * - 去掉首尾空白
 * - 只剩空白时返回 undefined —— 调用方据此清除注释
 * - 按码点截断到上限，避免把代理对（emoji）截成半个字符
 */
export function normalizeEventNote(raw: string): string | undefined {
  const trimmed = raw.trim()
  if (trimmed.length === 0) return undefined
  const codePoints = Array.from(trimmed)
  if (codePoints.length <= EVENT_NOTE_MAX_LENGTH) return trimmed
  return codePoints.slice(0, EVENT_NOTE_MAX_LENGTH).join('')
}
