import { useEffect, useMemo, useRef, useState, type KeyboardEvent } from 'react'
import { StickyNote } from 'lucide-react'
import { Popover, PopoverAnchor, PopoverContent } from '@/components/ui/popover'
import { EVENT_NOTE_MAX_LENGTH, normalizeEventNote } from '@/domain/eventNote'
import type { CalendarEvent } from '@/domain/event'
import { useT } from '@/i18n/useT'

interface EventNotePopoverProps {
  event:    CalendarEvent
  anchorEl: HTMLElement
  /** 传 undefined 表示清空注释 */
  onSave:   (note: string | undefined) => void
  onClose:  () => void
}

/**
 * 事件块右键「注释」后弹出的轻量输入框。
 *
 * 注释存在 `event.description` 上，因此块内说明、详情卡和导入描述共用一份文本。
 * Enter 保存、Shift+Enter 换行、Esc 取消；输入法组词中的 Enter 不会误保存。
 */
export function EventNotePopover({ event, anchorEl, onSave, onClose }: EventNotePopoverProps) {
  const t = useT()
  const [value, setValue] = useState(event.description ?? '')
  const textareaRef = useRef<HTMLTextAreaElement>(null)
  const virtualRef = useMemo(() => ({ current: anchorEl }), [anchorEl])
  const length = Array.from(value).length
  // 关闭/保存只生效一次：Escape 关闭后焦点回收到事件块，Radix 会再补发一次
  // focus-outside，不加闸门 onClose 会被重复调用。
  const settledRef = useRef(false)

  const close = () => {
    if (settledRef.current) return
    settledRef.current = true
    onClose()
  }

  const save = () => {
    if (settledRef.current) return
    settledRef.current = true
    onSave(normalizeEventNote(value))
  }

  // 右键菜单关闭时会把焦点还给事件块，若晚于弹层的自动聚焦，用户打字就落到块上。
  // 挂载后再抢一次焦点，确保输入框真正可用。
  useEffect(() => {
    const id = window.setTimeout(() => {
      const el = textareaRef.current
      if (!el || document.activeElement === el) return
      el.focus()
      el.select()
    }, 0)
    return () => window.clearTimeout(id)
  }, [])

  const handleKeyDown = (e: KeyboardEvent<HTMLTextAreaElement>) => {
    if (e.key === 'Enter' && !e.shiftKey) {
      // 中文/日文输入法选词回车：只确认候选，不保存
      if (e.nativeEvent.isComposing) return
      e.preventDefault()
      save()
    }
  }

  return (
    <Popover open>
      <PopoverAnchor virtualRef={virtualRef} />
      <PopoverContent
        side="right"
        align="start"
        className="w-72 p-0 overflow-hidden"
        onOpenAutoFocus={(e) => {
          e.preventDefault()
          textareaRef.current?.focus()
          textareaRef.current?.select()
        }}
        onCloseAutoFocus={(e) => {
          e.preventDefault()
          anchorEl.focus({ preventScroll: true })
        }}
        onEscapeKeyDown={close}
        onInteractOutside={close}
      >
        <form
          onSubmit={(e) => {
            e.preventDefault()
            save()
          }}
          className="flex flex-col gap-2 p-3"
        >
          <div className="flex items-center gap-1.5">
            <StickyNote size={12} strokeWidth={1.8} style={{ color: 'var(--ink-3)' }} />
            <span className="text-xs font-medium" style={{ color: 'var(--ink-2)', fontFamily: 'var(--font-ui)' }}>
              {t('eventBlock.noteLabel')}
            </span>
            <span className="ml-auto text-2xs tabular-nums" style={{ color: 'var(--ink-3)', fontFamily: 'var(--font-mono)' }}>
              {length > 0 ? `${length}/${EVENT_NOTE_MAX_LENGTH}` : ''}
            </span>
          </div>

          <textarea
            ref={textareaRef}
            aria-label={t('eventBlock.noteLabel')}
            value={value}
            maxLength={EVENT_NOTE_MAX_LENGTH}
            rows={3}
            placeholder={t('eventBlock.notePlaceholder')}
            onChange={(e) => setValue(e.target.value)}
            onKeyDown={handleKeyDown}
            className="w-full resize-none rounded-md px-2 py-1.5 text-sm leading-relaxed outline-none focus:ring-1"
            style={{
              border: '1px solid var(--line)',
              backgroundColor: 'var(--surface-sunken)',
              color: 'var(--ink)',
              fontFamily: 'var(--font-ui)',
            }}
          />

          <div className="flex items-center justify-between gap-2">
            <span className="text-2xs whitespace-nowrap" style={{ color: 'var(--ink-3)', fontFamily: 'var(--font-ui)' }}>
              {t('eventBlock.noteHint')}
            </span>
            <div className="flex items-center gap-1.5 flex-shrink-0">
              <button
                type="button"
                onClick={close}
                className="rounded-md px-2 py-1 text-xs cursor-pointer transition-colors hover:bg-surface-hover"
                style={{ color: 'var(--ink-2)', fontFamily: 'var(--font-ui)' }}
              >
                {t('common.cancel')}
              </button>
              <button
                type="submit"
                className="rounded-md px-2.5 py-1 text-xs font-medium cursor-pointer transition-colors"
                style={{ backgroundColor: 'var(--accent-solid)', color: 'var(--accent-contrast)', fontFamily: 'var(--font-ui)' }}
              >
                {t('common.save')}
              </button>
            </div>
          </div>
        </form>
      </PopoverContent>
    </Popover>
  )
}