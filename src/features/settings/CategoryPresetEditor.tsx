import { useState } from 'react'
import { useCategoryStore } from '@/stores/categoryStore'
import { CATEGORY_COLOR_OPTIONS, CATEGORY_NAME_MAX_LENGTH, DEFAULT_CATEGORY_PRESET_ID } from '@/domain/category'
import type { Category, CategoryColor } from '@/domain/category'
import { AlertDialog, AlertDialogContent, AlertDialogTitle, AlertDialogDescription, AlertDialogAction, AlertDialogCancel } from '@/components/ui/alert-dialog'

const control = 'rounded-lg border border-border-subtle bg-surface-sunken px-3 py-2 text-xs text-text-primary disabled:opacity-40'

function CategoryConfirmation({ open, onClose, description, onConfirm }: { open: boolean; onClose: () => void; description: string; onConfirm: () => void }) {
  return <AlertDialog open={open} onOpenChange={(value) => { if (!value) onClose() }}>
    <AlertDialogContent>
      <AlertDialogTitle>确认分类更改</AlertDialogTitle>
      <AlertDialogDescription className="mt-2">{description}</AlertDialogDescription>
      <div className="mt-4 flex justify-end gap-2">
        <AlertDialogCancel>取消</AlertDialogCancel>
        <AlertDialogAction onClick={onConfirm}>确认</AlertDialogAction>
      </div>
    </AlertDialogContent>
  </AlertDialog>
}

export function CategoryColorPicker({ value, onChange, disabled = false }: { value: CategoryColor; onChange: (color: CategoryColor) => void; disabled?: boolean }) {
  return <div className="flex flex-wrap items-center gap-1.5">
    {CATEGORY_COLOR_OPTIONS.map((color, index) => <button key={color} type="button" disabled={disabled}
      aria-label={`颜色 ${index + 1}`} aria-pressed={value === color} title={color}
      className={`h-5 w-5 rounded-full border-2 ${value === color ? 'border-text-primary' : 'border-transparent'} disabled:opacity-40`}
      style={{ backgroundColor: color.startsWith('#') ? color : `var(--category-palette-${color}-fill, var(--event-${color}-fill))` }} onClick={() => onChange(color)} />)}
    <label className="inline-flex items-center gap-1 text-xs text-text-secondary">自选
      <input type="color" aria-label="自定义颜色" disabled={disabled} value={value.startsWith('#') ? value : '#8464a0'} onChange={(e) => onChange(e.target.value as CategoryColor)} className="h-6 w-8 cursor-pointer" />
    </label>
  </div>
}

export function CategoryPresetEditor() {
  const store = useCategoryStore()
  const [presetId, setPresetId] = useState(store.selectedPresetId ?? DEFAULT_CATEGORY_PRESET_ID)
  const [presetName, setPresetName] = useState('')
  const [name, setName] = useState('')
  const [color, setColor] = useState<CategoryColor>('#8464a0')
  const [busy, setBusy] = useState(false)
  const [message, setMessage] = useState('')
  const [confirmation, setConfirmation] = useState<'apply' | 'delete' | null>(null)
  const run = async (action: () => Promise<void>, success: string) => {
    if (busy) return
    setBusy(true); setMessage('')
    try { await action(); setMessage(success) }
    catch (e) { setMessage(e instanceof Error ? e.message : String(e)) }
    finally { setBusy(false) }
  }
  return <div className="space-y-4 border-b border-border-subtle px-5 py-4">
    <div className="space-y-2">
      <p className="text-sm text-text-primary">分类预设</p>
      <p className="text-xs text-text-tertiary">默认六色是初始方案。可调整分类、名称和颜色，再保存为新预设。切换方案不会删除历史记录。</p>
      <div className="flex flex-wrap gap-2">
        <select aria-label="分类预设" className={control} disabled={busy} value={presetId} onChange={(e) => setPresetId(e.target.value)}>
          {(store.presets ?? []).map((p) => <option key={p.id} value={p.id}>{p.name}（{p.categories.length} 类）</option>)}
        </select>
        <button className={control} disabled={busy} onClick={() => setConfirmation('apply')}>应用预设</button>
        <button className={control} disabled={busy || presetId === DEFAULT_CATEGORY_PRESET_ID} onClick={() => setConfirmation('delete')}>删除预设</button>
      </div>
      <form className="flex flex-wrap gap-2" onSubmit={(e) => { e.preventDefault(); void run(async () => { await store.savePreset(presetName); setPresetName('') }, '已保存为新预设') }}>
        <input className={control} aria-label="预设名称" placeholder="新预设名称" maxLength={CATEGORY_NAME_MAX_LENGTH} value={presetName} disabled={busy} onChange={(e) => setPresetName(e.target.value)} />
        <button className={control} disabled={busy || !presetName.trim()}>保存当前方案</button>
      </form>
    </div>
    <form className="space-y-2" onSubmit={(e) => { e.preventDefault(); void run(async () => { await store.addCategory(name, color); setName('') }, '已添加分类') }}>
      <p className="text-sm text-text-primary">添加分类</p>
      <CategoryColorPicker value={color} onChange={setColor} disabled={busy} />
      <div className="flex flex-wrap gap-2">
        <input className={control} aria-label="新分类名称" placeholder="分类名称" maxLength={CATEGORY_NAME_MAX_LENGTH} value={name} disabled={busy} onChange={(e) => setName(e.target.value)} />
        <button className={control} disabled={busy || !name.trim()}>添加分类</button>
      </div>
    </form>
    <CategoryConfirmation open={confirmation !== null} onClose={() => setConfirmation(null)}
      description={confirmation === 'apply' ? '当前分类配置会被替换，历史记录保留。建议先将当前方案保存为预设。' : '删除此预设？当前分类和历史记录不会删除。'}
      onConfirm={() => {
        const action = confirmation
        setConfirmation(null)
        if (action === 'apply') void run(() => store.applyPreset(presetId), '已应用预设')
        if (action === 'delete') void run(async () => { await store.deletePreset(presetId); setPresetId(DEFAULT_CATEGORY_PRESET_ID) }, '已删除预设')
      }} />
    {(message || store.error) && <p role="status" className="text-xs text-text-secondary">{message || store.error}</p>}
  </div>
}

export function CategoryAppearanceEditor({ category }: { category: Category }) {
  const update = useCategoryStore((s) => s.updateCategory)
  const remove = useCategoryStore((s) => s.removeCategory)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [confirmDelete, setConfirmDelete] = useState(false)
  const run = async (action: () => Promise<void>) => {
    if (busy) return
    setBusy(true); setError('')
    try { await action() } catch (e) { setError(e instanceof Error ? e.message : String(e)) } finally { setBusy(false) }
  }
  const protectedCategory = category.id === 'sand' || category.id === 'stone'
  return <div className="space-y-2 border-b border-border-subtle px-5 pb-4">
    <CategoryColorPicker value={category.color} disabled={busy} onChange={(color) => { void run(() => update(category.id, { color })) }} />
    <button className={control} disabled={busy || protectedCategory} title={protectedCategory ? '饮食、卫生和睡眠依赖此分类，可改名和改色' : undefined} onClick={() => setConfirmDelete(true)}>删除分类</button>
    {protectedCategory && <span className="ml-2 text-xs text-text-tertiary">内置记录依赖此分类，可改名和改色</span>}
    <CategoryConfirmation open={confirmDelete} onClose={() => setConfirmDelete(false)}
      description={`删除「${category.name}」？历史记录保留，此分类不再用于新记录。`}
      onConfirm={() => { setConfirmDelete(false); void run(() => remove(category.id)) }} />
    {error && <p role="alert" className="text-xs text-text-secondary">{error}</p>}
  </div>
}
