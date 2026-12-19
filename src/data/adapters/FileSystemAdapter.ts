import type { CalendarEvent } from '@/domain/event'
import type { Category, CategoryId } from '@/domain/category'
import type { AppSettings } from '@/domain/settings'
import type { WeeklyEstimate } from '@/domain/estimate'
import { DEFAULT_PROFILE, type Profile } from '@/domain/profile'
import type { Project } from '@/domain/project'
import type { InspirationLog } from '@/domain/inspiration'
import type { DailyOutfit } from '@/domain/dailyContext'
import type { Todo, TodoList } from '@/domain/todo'
import type { ChroniclePhase, ChronicleTask } from '@/domain/chronicle'
import type { StorageAdapter, StorageTable, QueryOptions, HygieneLogRecord } from './StorageAdapter'
import {
  isTauri,
  getStorageRoot,
  readDirWithContent,
  listDirFiles,
  readFiles,
  readEventFilesInRange,
  readTextFile,
  writeTextFile,
  deleteFile as tauriDeleteFile,
  createDirAll,
  watchDir,
  stopWatching as stopTauriWatching,
  onFsChange,
  isWithinSelfWriteWindow,
  getSelfWriteSeq,
  type FileEntry,
  type FileEntryWithContent,
} from '../tauriFs'
import { formatISODate, getWeekStart } from '@/domain/time'

/** 多读前一晚的文件，覆盖跨夜事件。更早开始的重叠事件由后台补齐。 */
const WEEK_LOOKBACK_DAYS = 1

/** 文件变更去抖窗口:把一次原子写产生的多个 create/modify/remove 事件合并成一次扫描。 */
const FS_WATCH_DEBOUNCE_MS = 250

const CURRENT_SCHEMA_VERSION = 1

function joinPath(...parts: string[]): string {
  const unc = /^[\\/]{2}[^\\/]/.test(parts[0] ?? '')
  const joined = parts.filter(Boolean).join('/').replace(/[\\/]+/g, '/').replace(/\/$/, '')
  if (unc) return `/${joined}`
  if (/^[A-Za-z]:$/.test(joined)) return `${joined}/`
  return joined || (parts[0]?.startsWith('/') ? '/' : '')
}

function pad2(n: number): string {
  return String(n).padStart(2, '0')
}

function getEventDateParts(startTime: number): { year: string; month: string; day: string } {
  const d = new Date(startTime)
  return {
    year: String(d.getFullYear()),
    month: pad2(d.getMonth() + 1),
    day: pad2(d.getDate()),
  }
}

function getIsoWeek(ts: number): string {
  const d = new Date(ts)
  const dayNum = (d.getDay() + 6) % 7
  d.setDate(d.getDate() - dayNum + 3)
  const jan4 = new Date(d.getFullYear(), 0, 4)
  const weekNum = Math.round(((d.getTime() - jan4.getTime()) / 86400000 + jan4.getDay() + 1 - 3) / 7)
  return `${d.getFullYear()}-W${String(weekNum).padStart(2, '0')}`
}

// ── Index types ──────────────────────────────────────────────

interface EventIndexEntry {
  event: CalendarEvent
  filePath: string
}

interface MemoryIndex {
  events: Map<string, EventIndexEntry>        // event ID → entry
  eventsByStartTime: { ts: number; id: string }[]
  eventsInitialized: boolean
  categories: Map<CategoryId, Category>
  settings: AppSettings | null
  profile: Profile | null
  estimates: Map<string, WeeklyEstimate>      // estimate ID → estimate
  estimatesByWeek: Map<number, string[]>      // weekStart → estimate IDs

  projects: Map<string, Project>
  inspirations: Map<string, InspirationLog>
  outfitLogs: Map<string, DailyOutfit>
  hygieneLogs: Map<string, HygieneLogRecord>
  todos: Map<string, Todo>
  todoLists: Map<string, TodoList>
  chroniclePhases: Map<string, ChroniclePhase>
  chronicleTasks: Map<string, ChronicleTask>
}

function binarySearchLeft(arr: { ts: number }[], value: number): number {
  let lo = 0; let hi = arr.length
  while (lo < hi) {
    const mid = (lo + hi) >>> 1
    if (arr[mid].ts < value) lo = mid + 1
    else hi = mid
  }
  return lo
}

// ── Events table ─────────────────────────────────────────────

class EventsFsTable implements StorageTable<CalendarEvent> {
  private index: MemoryIndex
  private rootPath: string
  private completion: Promise<void> | undefined
  /** 已经载入内存事件索引的文件路径(后台补全用来跳过已读文件)。 */
  private loadedFiles = new Set<string>()
  private candidateReads = new Map<string, Promise<void>>()
  /** 后台分批补全正在进行时,ensureComplete 等它收尾,避免重复全量扫。 */
  private stagedCompletion: Promise<void> | undefined
  /** 权威重载的代数:分批读取期间索引若被替换,旧批次不得合并或标完成。 */
  private generation = 0
  /** 已确认从磁盘硬删除的事件 ID，避免并发扫描的旧快照把它们复活。 */
  private deletedIds = new Set<string>()

  constructor(index: MemoryIndex, rootPath: string) {
    this.index = index
    this.rootPath = rootPath
  }

  async readRangeCandidates(start: number, end: number): Promise<void> {
    if (this.index.eventsInitialized) return
    const firstDay = new Date(start)
    firstDay.setDate(firstDay.getDate() - WEEK_LOOKBACK_DAYS)
    const from = formatISODate(firstDay)
    const to = formatISODate(new Date(end))
    const key = `${from}/${to}`
    const pending = this.candidateReads.get(key)
    if (pending) return pending

    const generation = this.generation
    const read = readEventFilesInRange(joinPath(this.rootPath, 'events'), from, to)
      .then((entries) => {
        if (!this.index.eventsInitialized && this.generation === generation) {
          this.mergeEntries(entries)
          this.rebuildStartTimeIndex()
        }
      })
      .catch((error: unknown) => {
        this.candidateReads.delete(key)
        throw error
      })
    this.candidateReads.set(key, read)
    return read
  }

  async ensureComplete(): Promise<void> {
    if (!this.rootPath) throw new Error('尚未配置事件存储目录')
    if (this.index.eventsInitialized) return
    if (this.stagedCompletion) {
      try {
        await this.stagedCompletion
        if (this.index.eventsInitialized) return
      } catch {
        // 分批读取中途失败 → 落到下面的一次性全量读;全量读失败也会向上抛出。
      }
    }
    this.completion ??= readDirWithContent(joinPath(this.rootPath, 'events'))
      .then(async (entries) => {
        if (!this.index.eventsInitialized) await this.mergeFromScan(entries)
      })
      .finally(() => { this.completion = undefined })
    await this.completion
  }

  /**
   * 后台分阶段补全历史事件:按「月目录」把剩余历史拆成若干批,每批只读该批
   * 未载入的文件(读取走 readOne/Batch),批与批之间让出事件循环。
   *
   * 全量完成后才把 eventsInitialized 置 true —— 分批过程中若有人调
   * ensureComplete,会等 here 的同一个 promise,不会并发再扫一遍。
   */
  async loadInStages(
    listPaths: () => Promise<FileEntry[]>,
    readPaths: (paths: string[]) => Promise<FileEntryWithContent[]>,
    onStage?: (progress: { loaded: number; total: number }) => void,
    yieldBetween: () => Promise<void> = () => new Promise<void>((r) => setTimeout(r, 0)),
  ): Promise<void> {
    if (!this.rootPath) return
    if (this.index.eventsInitialized) return
    if (this.stagedCompletion) { await this.stagedCompletion; return }
    const generation = this.generation
    const ensureCurrent = () => {
      if (this.generation === generation) return
      if (this.index.eventsInitialized) return
      throw new Error('Event index changed during staged load; retry from a full scan')
    }
    const stages = (async () => {
      const files = await listPaths()
      ensureCurrent()
      if (this.index.eventsInitialized) return
      // 按月归档:路径形如 .../events/YYYY/MM/name.json;最近月份先读(先可回看最近几周)
      const byMonth = new Map<string, string[]>()
      for (const f of files) {
        if (!f.path.endsWith('.json')) continue
        if (this.loadedFiles.has(f.path)) continue
        const parts = f.path.split('/')
        const key = parts.length >= 2 ? parts.slice(-3, -1).join('/') : ''
        const list = byMonth.get(key)
        if (list) list.push(f.path)
        else byMonth.set(key, [f.path])
      }
      const pending = [...byMonth.entries()].sort((a, b) => b[0].localeCompare(a[0])).flatMap(([, paths]) => paths)
      const total = files.length
      let loaded = total - pending.length
      const batchSize = 140
      onStage?.({ loaded, total })
      for (let offset = 0; offset < pending.length; offset += batchSize) {
        const batch = pending.slice(offset, offset + batchSize)
        ensureCurrent()
        if (this.index.eventsInitialized) return
        const entries = await readPaths(batch)
        ensureCurrent()
        if (this.index.eventsInitialized) return
        const returned = new Set(entries.map((entry) => entry.path))
        if (batch.some((path) => !returned.has(path))) {
          throw new Error('Event file list changed during staged load; retry from a full scan')
        }
        this.mergeEntries(entries)
        // 每批重建排序索引(几千条排序 ~ 1ms):加载中间翻周也能看到已读数据
        this.rebuildStartTimeIndex()
        loaded += batch.length
        onStage?.({ loaded, total })
        await yieldBetween()
      }
      ensureCurrent()
      if (this.index.eventsInitialized) return
      this.index.eventsInitialized = true
    })()
    this.stagedCompletion = stages
    try {
      await stages
    } finally {
      if (this.stagedCompletion === stages) this.stagedCompletion = undefined
    }
  }

  /** 把一批文件内容合入内存索引；已存在的事件不覆盖（保留首屏刚编辑过的新值）。 */
  private mergeEntries(entries: FileEntryWithContent[]): void {
    for (const entry of entries) {
      this.loadedFiles.add(entry.path)
      if (!entry.path.endsWith('.json')) continue
      try {
        const parsed = JSON.parse(entry.content)
        if (parsed.type === 'event' && parsed.data) {
          const event = parsed.data as CalendarEvent
          if (this.deletedIds.has(event.id)) continue
          if (!this.index.events.has(event.id)) {
            this.index.events.set(event.id, { event, filePath: entry.path })
          }
        }
      } catch {
        // skip unparseable files
      }
    }
  }

  async get(id: string): Promise<CalendarEvent | undefined> {
    return this.index.events.get(id)?.event
  }

  async getAll(): Promise<CalendarEvent[]> {
    return Array.from(this.index.events.values()).map((e) => e.event)
  }

  async put(event: CalendarEvent): Promise<void> {
    try {
      await this.writeOne(event)
    } finally {
      this.rebuildStartTimeIndex()
    }
  }

  /**
   * 写单条事件到磁盘并更新内存映射，但**不**重建 startTime 排序索引。
   * 供 put（单条）与 bulkPut（批量）复用：批量时只在最后统一重建一次索引，
   * 避免 N 条写入触发 N 次 O(n log n) 重排 —— 这是 ICS 导入 / 批量改时段·
   * 改分类·改标题时卡顿的根源（原 bulkPut 逐条 put，每条都重排全量索引）。
   */
  private async writeOne(event: CalendarEvent): Promise<void> {
    const existing = this.index.events.get(event.id)
    const { year, month, day } = getEventDateParts(event.startTime)
    const dir = joinPath(this.rootPath, 'events', year, month)
    // Keep the allocated path even when the write succeeds before rejecting.
    // Independent writers use UUID names; event IDs never become file paths.
    const filePath = existing?.filePath || joinPath(dir, `${year}-${month}-${day}-${crypto.randomUUID()}.json`)
    const content = JSON.stringify({ schemaVersion: CURRENT_SCHEMA_VERSION, type: 'event', data: event }, null, 2)
    if (!existing?.filePath) await createDirAll(dir)
    this.index.events.set(event.id, { event, filePath })
    this.deletedIds.delete(event.id)
    // 已写入内存的事件,后台补全时不必再从盘上读它
    this.loadedFiles.add(filePath)
    try {
      await writeTextFile(filePath, content)
    } catch (error) {
      try {
        const entries = await readDirWithContent(filePath.slice(0, filePath.lastIndexOf('/')))
        const persisted = entries.find((entry) => joinPath(entry.path) === filePath)
        if (persisted) {
          const parsed = JSON.parse(persisted.content)
          if (parsed.type !== 'event' || parsed.data?.id !== event.id) {
            throw new Error(`Unexpected event file: ${filePath}`, { cause: error })
          }
          this.index.events.set(event.id, { event: parsed.data, filePath })
        } else {
          this.index.events.delete(event.id)
        }
      } catch (verificationError) {
        // Retain the path for compensation; the caller must treat state as uncertain.
        this.rebuildStartTimeIndex()
        throw new Error(`Event write failed; disk state could not be verified for ${event.id}: ${String(error)}`, {
          cause: verificationError,
        })
      }
      this.rebuildStartTimeIndex()
      throw error
    }
  }

  async update(id: string, changes: Partial<CalendarEvent>): Promise<void> {
    const existing = this.index.events.get(id)
    if (!existing) throw new Error(`Event not found: ${id}`)
    const updated = { ...existing.event, ...changes, id: existing.event.id, createdAt: existing.event.createdAt }
    await this.put(updated)
  }

  async delete(id: string): Promise<void> {
    const existing = this.index.events.get(id)
    if (existing) {
      try {
        await tauriDeleteFile(existing.filePath)
      } catch (error) {
        // Only a successful scan confirming absence permits an ignored rejection.
        // Read errors and permissions errors are not evidence of absence.
        let remains: boolean
        try {
          const entries = await readDirWithContent(existing.filePath.slice(0, existing.filePath.lastIndexOf('/')))
          const persisted = entries.find((entry) => joinPath(entry.path) === existing.filePath)
          remains = persisted !== undefined
          if (persisted) {
            const parsed = JSON.parse(persisted.content)
            if (parsed.type !== 'event' || parsed.data?.id !== id) {
              throw new Error(`Unexpected event file: ${existing.filePath}`)
            }
            this.index.events.set(id, { event: parsed.data, filePath: existing.filePath })
            this.rebuildStartTimeIndex()
          }
        } catch (verificationError) {
          throw new Error(`Event deletion failed for ${id}; file may remain on disk`, {
            cause: new AggregateError([error, verificationError]),
          })
        }
        if (remains) throw error
      }
      this.index.events.delete(id)
      this.loadedFiles.delete(existing.filePath)
      this.deletedIds.add(id)
      this.rebuildStartTimeIndex()
    }
  }

  async bulkGet(ids: string[]): Promise<(CalendarEvent | undefined)[]> {
    return ids.map((id) => this.index.events.get(id)?.event)
  }

  async bulkPut(items: CalendarEvent[]): Promise<void> {
    for (const item of items) await this.writeOne(item)
    this.rebuildStartTimeIndex()
  }

  async query(opts: QueryOptions<CalendarEvent>): Promise<CalendarEvent[]> {
    let results: CalendarEvent[]

    if (opts.where?.key === 'startTime' && opts.where.op === 'below') {
      const threshold = opts.where.value as number
      const idx = binarySearchLeft(this.index.eventsByStartTime, threshold)
      results = this.index.eventsByStartTime.slice(0, idx).map((e) => this.index.events.get(e.id)!.event)
      if (opts.filter) {
        results = results.filter(opts.filter)
      }
    } else if (opts.where?.key === 'startTime' && opts.where.op === 'between') {
      const [lo, hi] = opts.where.value as [number, number]
      const loIdx = binarySearchLeft(this.index.eventsByStartTime, lo)
      const hiIdx = binarySearchLeft(this.index.eventsByStartTime, hi)
      results = this.index.eventsByStartTime.slice(loIdx, hiIdx).map((e) => this.index.events.get(e.id)!.event)
      if (opts.filter) {
        results = results.filter(opts.filter)
      }
    } else if (opts.where?.key === 'endTime' && opts.where.op === 'above') {
      const threshold = opts.where.value as number
      results = Array.from(this.index.events.values())
        .map((e) => e.event)
        .filter((event) => event.endTime > threshold)
      if (opts.filter) {
        results = results.filter(opts.filter)
      }
    } else if (opts.filter) {
      results = Array.from(this.index.events.values())
        .map((e) => e.event)
        .filter(opts.filter)
    } else {
      results = Array.from(this.index.events.values()).map((e) => e.event)
    }

    if (opts.orderBy === 'endTime' && opts.orderDir === 'desc') {
      results.sort((a, b) => b.endTime - a.endTime)
    }

    if (opts.orderBy === 'startTime' && opts.orderDir === 'desc') {
      results.sort((a, b) => b.startTime - a.startTime)
    }

    if (opts.limit !== undefined) {
      results = results.slice(0, opts.limit)
    }

    return results
  }

  async transaction<R>(_mode: 'rw', fn: () => Promise<R>): Promise<R> {
    return fn()
  }

  private rebuildStartTimeIndex(): void {
    this.index.eventsByStartTime = Array.from(this.index.events.entries())
      .map(([id, entry]) => ({ ts: entry.event.startTime, id }))
      .sort((a, b) => a.ts - b.ts)
  }

  async loadFromScan(entries: FileEntryWithContent[], markInitialized = true): Promise<void> {
    // 权威重载:清空后按磁盘上现存的事件文件重建,删除的事件不会复活
    this.generation++
    this.candidateReads.clear()
    this.index.events.clear()
    this.loadedFiles.clear()
    this.deletedIds.clear()
    for (const entry of entries) {
      if (!entry.path.endsWith('.json')) continue
      this.loadedFiles.add(entry.path)
      try {
        const parsed = JSON.parse(entry.content)
        if (parsed.type === 'event' && parsed.data) {
          const event = parsed.data as CalendarEvent
          this.index.events.set(event.id, { event, filePath: entry.path })
        }
      } catch {
        // skip unparseable files
      }
    }
    this.rebuildStartTimeIndex()
    // markInitialized=false 表示这是「部分加载」(只含最近事件),全量补全后再置 true
    this.index.eventsInitialized = markInitialized
  }

  /**
   * 合并加载:不清空现有内存(保留首屏已加载的最近事件 + 用户启动后新建的事件),
   * 只补充磁盘上尚未在内存中的历史事件。用于启动后台补全 loadRemainingEvents()。
   */
  async mergeFromScan(entries: FileEntryWithContent[]): Promise<void> {
    this.mergeEntries(entries)
    this.rebuildStartTimeIndex()
    this.index.eventsInitialized = true
  }
}

// ── Categories table (single file) ───────────────────────────

class CategoriesFsTable implements StorageTable<Category> {
  private index: MemoryIndex
  private filePath: string
  private loaded = false

  constructor(index: MemoryIndex, rootPath: string) {
    this.index = index
    this.filePath = joinPath(rootPath, 'categories.json')
  }

  private ensureLoaded(): void {
    if (!this.loaded) throw new Error('Categories not loaded. Call initialize() first.')
  }

  async refresh(): Promise<void> {
    const parsed: { type?: string; data?: Category[] } = JSON.parse(await readTextFile(this.filePath))
    if (parsed.type !== 'categories' || !Array.isArray(parsed.data)) throw new Error('Invalid categories.json')
    this.index.categories.clear()
    for (const category of parsed.data) this.index.categories.set(category.id, category)
    this.loaded = true
  }

  async get(id: string): Promise<Category | undefined> {
    this.ensureLoaded()
    return this.index.categories.get(id as CategoryId)
  }

  async getAll(): Promise<Category[]> {
    this.ensureLoaded()
    return Array.from(this.index.categories.values())
  }

  async put(item: Category): Promise<void> {
    this.ensureLoaded()
    this.index.categories.set(item.id, item)
    await this.flush()
  }

  async update(id: string, changes: Partial<Category>): Promise<void> {
    this.ensureLoaded()
    const existing = this.index.categories.get(id as CategoryId)
    if (!existing) throw new Error(`Category not found: ${id}`)
    const updated = { ...existing, ...changes, id: existing.id }
    this.index.categories.set(updated.id, updated)
    await this.flush()
  }

  // eslint-disable-next-line @typescript-eslint/no-unused-vars
  async delete(_id: string): Promise<void> {
    // Categories cannot be deleted (fixed set of 6)
  }

  async bulkGet(ids: string[]): Promise<(Category | undefined)[]> {
    this.ensureLoaded()
    return ids.map((id) => this.index.categories.get(id as CategoryId))
  }

  async bulkPut(items: Category[]): Promise<void> {
    this.ensureLoaded()
    for (const item of items) {
      this.index.categories.set(item.id, item)
    }
    await this.flush()
  }

  async query(opts: QueryOptions<Category>): Promise<Category[]> {
    this.ensureLoaded()
    let results = Array.from(this.index.categories.values())
    if (opts.filter) results = results.filter(opts.filter)
    return results
  }

  async transaction<R>(_mode: 'rw', fn: () => Promise<R>): Promise<R> {
    return fn()
  }

  private async flush(): Promise<void> {
    const data = Array.from(this.index.categories.values())
    const content = JSON.stringify({ schemaVersion: CURRENT_SCHEMA_VERSION, type: 'categories', data }, null, 2)
    await writeTextFile(this.filePath, content)
  }

  async loadFromScan(entries: FileEntryWithContent[]): Promise<void> {
    const catFile = entries.find((e) => e.path.endsWith('categories.json'))
    if (catFile) {
      try {
        const parsed = JSON.parse(catFile.content)
        if (parsed.type === 'categories' && Array.isArray(parsed.data)) {
          for (const cat of parsed.data as Category[]) {
            this.index.categories.set(cat.id, cat)
          }
          this.loaded = true
          return
        }
      } catch { /* fall through to seed */ }
    }
    // If categories don't exist, the migration code in db.ts handles seeding
    // But for file-system mode, the store will call loadCategories which triggers
    // the category store init. The categories are manually created in SettingsPage.
    this.loaded = true
  }
}

// ── Settings table (single file) ─────────────────────────────

class SettingsFsTable implements StorageTable<AppSettings> {
  private index: MemoryIndex
  private filePath: string
  private loaded = false

  constructor(index: MemoryIndex, rootPath: string) {
    this.index = index
    this.filePath = joinPath(rootPath, 'settings.json')
  }

  async refresh(): Promise<void> {
    const parsed: { type?: string; data?: AppSettings } = JSON.parse(await readTextFile(this.filePath))
    if (parsed.type !== 'settings' || parsed.data?.id !== 'default') {
      throw new Error('Invalid settings.json')
    }
    this.index.settings = parsed.data
    this.loaded = true
  }

  // eslint-disable-next-line @typescript-eslint/no-unused-vars
  async get(_id: string): Promise<AppSettings | undefined> {
    if (!this.loaded) return undefined
    return this.index.settings ?? undefined
  }

  async getAll(): Promise<AppSettings[]> {
    const s = await this.get('default')
    return s ? [s] : []
  }

  async put(item: AppSettings): Promise<void> {
    const content = JSON.stringify({ schemaVersion: CURRENT_SCHEMA_VERSION, type: 'settings', data: item }, null, 2)
    await writeTextFile(this.filePath, content)
    this.index.settings = item
    this.loaded = true
  }

  async update(_id: string, changes: Partial<AppSettings>): Promise<void> {
    const current = this.index.settings ?? { id: 'default' as const } as AppSettings
    const updated = { ...current, ...changes } as AppSettings
    await this.put(updated)
  }

  // eslint-disable-next-line @typescript-eslint/no-unused-vars
  async delete(_id: string): Promise<void> {
    // Settings cannot be deleted
  }

  async bulkGet(ids: string[]): Promise<(AppSettings | undefined)[]> {
    const s = await this.get('default')
    return ids.map(() => s)
  }

  async bulkPut(items: AppSettings[]): Promise<void> {
    for (const item of items) await this.put(item)
  }

  // eslint-disable-next-line @typescript-eslint/no-unused-vars
  async query(_opts: QueryOptions<AppSettings>): Promise<AppSettings[]> {
    return this.getAll()
  }

  async transaction<R>(_mode: 'rw', fn: () => Promise<R>): Promise<R> {
    return fn()
  }

  async loadFromScan(entries: FileEntryWithContent[]): Promise<void> {
    const sFile = entries.find((e) => e.path.endsWith('settings.json'))
    if (sFile) {
      try {
        const parsed = JSON.parse(sFile.content)
        if (parsed.type === 'settings' && parsed.data) {
          this.index.settings = parsed.data as AppSettings
        }
      } catch { /* ignore */ }
    }
    this.loaded = true
  }
}

// ── Estimates table (grouped by week) ────────────────────────

class EstimatesFsTable implements StorageTable<WeeklyEstimate> {
  private index: MemoryIndex
  private estimatesDir: string

  constructor(index: MemoryIndex, rootPath: string) {
    this.index = index
    this.estimatesDir = joinPath(rootPath, 'estimates')
  }

  async get(id: string): Promise<WeeklyEstimate | undefined> {
    return this.index.estimates.get(id)
  }

  async getAll(): Promise<WeeklyEstimate[]> {
    return Array.from(this.index.estimates.values())
  }

  async put(item: WeeklyEstimate): Promise<void> {
    this.index.estimates.set(item.id, item)
    this.addToWeekIndex(item)
    await this.flushWeek(item.weekStart)
  }

  async update(id: string, changes: Partial<WeeklyEstimate>): Promise<void> {
    const existing = this.index.estimates.get(id)
    if (!existing) throw new Error(`Estimate not found: ${id}`)
    const updated = { ...existing, ...changes, id: existing.id }
    await this.put(updated)
  }

  async delete(id: string): Promise<void> {
    const existing = this.index.estimates.get(id)
    if (existing) {
      this.index.estimates.delete(id)
      const set = this.index.estimatesByWeek.get(existing.weekStart)
      if (set) {
        const idx2 = set.indexOf(id)
        if (idx2 >= 0) set.splice(idx2, 1)
        if (set.length === 0) this.index.estimatesByWeek.delete(existing.weekStart)
      }
      await this.flushWeek(existing.weekStart)
    }
  }

  async bulkGet(ids: string[]): Promise<(WeeklyEstimate | undefined)[]> {
    return ids.map((id) => this.index.estimates.get(id))
  }

  async bulkPut(items: WeeklyEstimate[]): Promise<void> {
    for (const item of items) await this.put(item)
  }

  async query(opts: QueryOptions<WeeklyEstimate>): Promise<WeeklyEstimate[]> {
    let results: WeeklyEstimate[]

    if (opts.where?.key === 'weekStart' && opts.where.op === 'equals') {
      const weekStart = opts.where.value as number
      const ids = this.index.estimatesByWeek.get(weekStart) ?? []
      results = ids.map((id) => this.index.estimates.get(id)!).filter(Boolean)
    } else if (opts.where?.key === 'weekStart' && opts.where.op === 'anyOf') {
      const weekStarts = opts.where.value as number[]
      results = weekStarts.flatMap((ws) => {
        const ids = this.index.estimatesByWeek.get(ws) ?? []
        return ids.map((id) => this.index.estimates.get(id)!).filter(Boolean)
      })
    } else {
      results = Array.from(this.index.estimates.values())
    }

    if (opts.filter) results = results.filter(opts.filter)
    if (opts.limit !== undefined) results = results.slice(0, opts.limit)

    return results
  }

  async transaction<R>(_mode: 'rw', fn: () => Promise<R>): Promise<R> {
    return fn()
  }

  private addToWeekIndex(item: WeeklyEstimate): void {
    let ids = this.index.estimatesByWeek.get(item.weekStart)
    if (!ids) {
      ids = []
      this.index.estimatesByWeek.set(item.weekStart, ids)
    }
    if (!ids.includes(item.id)) {
      ids.push(item.id)
    }
  }

  private async flushWeek(weekStart: number): Promise<void> {
    const ids = this.index.estimatesByWeek.get(weekStart) ?? []
    const data = ids.map((id) => this.index.estimates.get(id)!).filter(Boolean)
    const weekKey = getIsoWeek(weekStart)
    const filePath = joinPath(this.estimatesDir, `${weekKey}.json`)
    await createDirAll(this.estimatesDir)
    const content = JSON.stringify({
      schemaVersion: CURRENT_SCHEMA_VERSION,
      type: 'estimates',
      weekStart,
      data,
    }, null, 2)
    await writeTextFile(filePath, content)
  }

  async loadFromScan(entries: FileEntryWithContent[]): Promise<void> {
    // 权威重载:清空后按磁盘上现存的周文件重建
    this.index.estimates.clear()
    this.index.estimatesByWeek.clear()
    for (const entry of entries) {
      if (!entry.path.endsWith('.json') || !entry.path.replace(/\\/g, '/').includes('/estimates/')) continue
      try {
        const parsed = JSON.parse(entry.content)
        if (parsed.type === 'estimates' && Array.isArray(parsed.data)) {
          for (const est of parsed.data as WeeklyEstimate[]) {
            this.index.estimates.set(est.id, est)
            this.addToWeekIndex(est)
          }
        }
      } catch { /* skip */ }
    }
  }
}








class ProjectsFsTable implements StorageTable<Project> {
  private index: MemoryIndex
  private filePath: string

  constructor(index: MemoryIndex, rootPath: string) {
    this.index = index
    this.filePath = joinPath(rootPath, 'projects.json')
  }

  async get(id: string): Promise<Project | undefined> {
    return this.index.projects.get(id)
  }

  async getAll(): Promise<Project[]> {
    return Array.from(this.index.projects.values())
  }

  async put(item: Project): Promise<void> {
    this.index.projects.set(item.id, item)
    await this.flush()
  }

  async update(id: string, changes: Partial<Project>): Promise<void> {
    const existing = this.index.projects.get(id)
    if (!existing) return
    await this.put({ ...existing, ...changes, id: existing.id })
  }

  async delete(id: string): Promise<void> {
    this.index.projects.delete(id)
    await this.flush()
  }

  async bulkGet(ids: string[]): Promise<(Project | undefined)[]> {
    return ids.map((id) => this.index.projects.get(id))
  }

  async bulkPut(items: Project[]): Promise<void> {
    for (const item of items) {
      this.index.projects.set(item.id, item)
    }
    await this.flush()
  }

  async query(opts: QueryOptions<Project>): Promise<Project[]> {
    let results = Array.from(this.index.projects.values())
    if (opts.where?.key === 'categoryId' && opts.where.op === 'equals') {
      const target = opts.where.value as string
      results = results.filter((p) => p.categoryId === target)
    }
    if (opts.filter) results = results.filter(opts.filter)
    if (opts.limit !== undefined) results = results.slice(0, opts.limit)
    return results
  }

  async transaction<R>(_mode: 'rw', fn: () => Promise<R>): Promise<R> {
    return fn()
  }

  private async flush(): Promise<void> {
    const data = Array.from(this.index.projects.values())
    const content = JSON.stringify({ schemaVersion: CURRENT_SCHEMA_VERSION, type: 'projects', data }, null, 2)
    await writeTextFile(this.filePath, content)
  }

  async loadFromScan(entries: FileEntryWithContent[]): Promise<void> {
    const file = entries.find((e) => e.path.endsWith('projects.json'))
    if (!file) return // 文件缺失:保留现有内存,避免误清空
    try {
      const parsed = JSON.parse(file.content)
      if (parsed.type === 'projects' && Array.isArray(parsed.data)) {
        // 权威重载:内存严格反映磁盘
        this.index.projects.clear()
        for (const item of parsed.data as Project[]) {
          this.index.projects.set(item.id, item)
        }
      }
    } catch { /* ignore */ }
  }
}

// ── Todos table (single file: todos.json) ────────────────────

class TodosFsTable implements StorageTable<Todo> {
  private index: MemoryIndex
  private filePath: string

  constructor(index: MemoryIndex, rootPath: string) {
    this.index = index
    this.filePath = joinPath(rootPath, 'todos.json')
  }

  async get(id: string): Promise<Todo | undefined> {
    return this.index.todos.get(id)
  }

  async getAll(): Promise<Todo[]> {
    return Array.from(this.index.todos.values())
  }

  async put(item: Todo): Promise<void> {
    this.index.todos.set(item.id, item)
    await this.flush()
  }

  async update(id: string, changes: Partial<Todo>): Promise<void> {
    const existing = this.index.todos.get(id)
    if (!existing) return
    await this.put({ ...existing, ...changes, id: existing.id })
  }

  async delete(id: string): Promise<void> {
    this.index.todos.delete(id)
    await this.flush()
  }

  async bulkGet(ids: string[]): Promise<(Todo | undefined)[]> {
    return ids.map((id) => this.index.todos.get(id))
  }

  async bulkPut(items: Todo[]): Promise<void> {
    for (const item of items) {
      this.index.todos.set(item.id, item)
    }
    await this.flush()
  }

  async query(opts: QueryOptions<Todo>): Promise<Todo[]> {
    let results = Array.from(this.index.todos.values())
    if (opts.filter) results = results.filter(opts.filter)
    if (opts.limit !== undefined) results = results.slice(0, opts.limit)
    return results
  }

  async transaction<R>(_mode: 'rw', fn: () => Promise<R>): Promise<R> {
    return fn()
  }

  private async flush(): Promise<void> {
    const data = Array.from(this.index.todos.values())
    const content = JSON.stringify({ schemaVersion: CURRENT_SCHEMA_VERSION, type: 'todos', data }, null, 2)
    await writeTextFile(this.filePath, content)
  }

  async loadFromScan(entries: FileEntryWithContent[]): Promise<void> {
    const file = entries.find((e) => e.path.endsWith('todos.json'))
    if (!file) return // 文件缺失:保留现有内存,避免误清空
    try {
      const parsed = JSON.parse(file.content)
      if (parsed.type === 'todos' && Array.isArray(parsed.data)) {
        // 权威重载:内存严格反映磁盘,磁盘上已删的条目不会复活
        this.index.todos.clear()
        for (const item of parsed.data as Todo[]) {
          this.index.todos.set(item.id, item)
        }
      }
    } catch { /* ignore */ }
  }
}

// ── TodoLists table (single file: todoLists.json) ──────────

class TodoListsFsTable implements StorageTable<TodoList> {
  private index: MemoryIndex
  private filePath: string

  constructor(index: MemoryIndex, rootPath: string) {
    this.index = index
    this.filePath = joinPath(rootPath, 'todoLists.json')
  }

  async get(id: string): Promise<TodoList | undefined> {
    return this.index.todoLists.get(id)
  }

  async getAll(): Promise<TodoList[]> {
    return Array.from(this.index.todoLists.values())
  }

  async put(item: TodoList): Promise<void> {
    this.index.todoLists.set(item.id, item)
    await this.flush()
  }

  async update(id: string, changes: Partial<TodoList>): Promise<void> {
    const existing = this.index.todoLists.get(id)
    if (!existing) return
    await this.put({ ...existing, ...changes, id: existing.id })
  }

  async delete(id: string): Promise<void> {
    this.index.todoLists.delete(id)
    await this.flush()
  }

  async bulkGet(ids: string[]): Promise<(TodoList | undefined)[]> {
    return ids.map((id) => this.index.todoLists.get(id))
  }

  async bulkPut(items: TodoList[]): Promise<void> {
    for (const item of items) {
      this.index.todoLists.set(item.id, item)
    }
    await this.flush()
  }

  async query(opts: QueryOptions<TodoList>): Promise<TodoList[]> {
    let results = Array.from(this.index.todoLists.values())
    if (opts.filter) results = results.filter(opts.filter)
    if (opts.limit !== undefined) results = results.slice(0, opts.limit)
    return results
  }

  async transaction<R>(_mode: 'rw', fn: () => Promise<R>): Promise<R> {
    return fn()
  }

  private async flush(): Promise<void> {
    const data = Array.from(this.index.todoLists.values())
    const content = JSON.stringify({ schemaVersion: CURRENT_SCHEMA_VERSION, type: 'todoLists', data }, null, 2)
    await writeTextFile(this.filePath, content)
  }

  async loadFromScan(entries: FileEntryWithContent[]): Promise<void> {
    const file = entries.find((e) => e.path.endsWith('todoLists.json'))
    if (!file) return
    try {
      const parsed = JSON.parse(file.content)
      if (parsed.type === 'todoLists' && Array.isArray(parsed.data)) {
        this.index.todoLists.clear()
        for (const item of parsed.data as TodoList[]) {
          this.index.todoLists.set(item.id, item)
        }
      }
    } catch { /* ignore */ }
  }
}

// ── Goals table (single file: goals.json) ───────────────────



/**
 * 简化的内存表（无文件持久化），用于 SOP、灵感等次要实体。
 * 后续可改为文件持久化模式。
 */
class GenericFsTable<T extends { id: string }> implements StorageTable<T> {
  private map: Map<string, T>
  constructor(index: MemoryIndex, key: string) {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    this.map = (index as any)[key] as Map<string, T>
  }
  async get(id: string) { return this.map.get(id) }
  async getAll() { return Array.from(this.map.values()) }
  async put(item: T) { this.map.set(item.id, item) }
  async update(id: string, changes: Partial<T>) {
    const existing = this.map.get(id)
    if (existing) this.map.set(id, { ...existing, ...changes, id: existing.id })
  }
  async delete(id: string) { this.map.delete(id) }
  async bulkGet(ids: string[]) { return ids.map((id) => this.map.get(id)) }
  async bulkPut(items: T[]) { for (const item of items) this.map.set(item.id, item) }
  async query(opts: QueryOptions<T>) {
    let results = Array.from(this.map.values())
    if (opts.filter) results = results.filter(opts.filter)
    if (opts.limit !== undefined) results = results.slice(0, opts.limit)
    return results
  }
  async transaction<R>(_mode: 'rw', fn: () => Promise<R>) { return fn() }
}

// ── Profile table (single file: profile.json) ─────────────

class ProfileFsTable implements StorageTable<Profile> {
  private index: MemoryIndex
  private filePath: string

  constructor(index: MemoryIndex, rootPath: string) {
    this.index = index
    this.filePath = joinPath(rootPath, 'profile.json')
  }

  // eslint-disable-next-line @typescript-eslint/no-unused-vars
  async get(_id: string): Promise<Profile | undefined> {
    return this.index.profile ?? undefined
  }

  async getAll(): Promise<Profile[]> {
    const p = await this.get('default')
    return p ? [p] : []
  }

  async put(item: Profile): Promise<void> {
    this.index.profile = item
    const content = JSON.stringify({ schemaVersion: CURRENT_SCHEMA_VERSION, type: 'profile', data: item }, null, 2)
    await writeTextFile(this.filePath, content)
  }

  async update(_id: string, changes: Partial<Profile>): Promise<void> {
    const current = this.index.profile ?? { ...DEFAULT_PROFILE }
    const updated = { ...current, ...changes } as Profile
    await this.put(updated)
  }

  // eslint-disable-next-line @typescript-eslint/no-unused-vars
  async delete(_id: string): Promise<void> {
    // Profile cannot be deleted
  }

  async bulkGet(ids: string[]): Promise<(Profile | undefined)[]> {
    const p = await this.get('default')
    return ids.map(() => p)
  }

  async bulkPut(items: Profile[]): Promise<void> {
    for (const item of items) await this.put(item)
  }

  // eslint-disable-next-line @typescript-eslint/no-unused-vars
  async query(_opts: QueryOptions<Profile>): Promise<Profile[]> {
    return this.getAll()
  }

  async transaction<R>(_mode: 'rw', fn: () => Promise<R>): Promise<R> {
    return fn()
  }

  async loadFromScan(entries: FileEntryWithContent[]): Promise<void> {
    const file = entries.find((e) => e.path.endsWith('profile.json'))
    if (file) {
      try {
        const parsed = JSON.parse(file.content)
        if (parsed.type === 'profile' && parsed.data) {
          this.index.profile = parsed.data as Profile
        }
      } catch { /* ignore */ }
    }
  }
}

// ── FileSystemAdapter ────────────────────────────────────────

export class FileSystemAdapter implements StorageAdapter {
  events: StorageAdapter['events']
  categories: StorageTable<Category>
  settings: StorageTable<AppSettings>
  weeklyEstimates: StorageTable<WeeklyEstimate>
  profile: StorageTable<Profile>

  projects: StorageTable<Project>
  inspirations: StorageTable<InspirationLog>
  outfitLogs: StorageTable<DailyOutfit>
  hygieneLogs: StorageTable<HygieneLogRecord>
  todos: StorageTable<Todo>
  todoLists: StorageTable<TodoList>
  chroniclePhases: StorageTable<ChroniclePhase>
  chronicleTasks: StorageTable<ChronicleTask>

  private index: MemoryIndex = {
    events: new Map(),
    eventsByStartTime: [],
    eventsInitialized: false,
    categories: new Map(),
    settings: null,
    profile: null,
    estimates: new Map(),
    estimatesByWeek: new Map(),

    projects: new Map(),
    inspirations: new Map(),
    outfitLogs: new Map(),
    hygieneLogs: new Map(),
    todos: new Map(),
    todoLists: new Map(),
    chroniclePhases: new Map(),
    chronicleTasks: new Map(),
  }

  private rootPath: string | null = null
  private _initialized = false
  private unlistenFs: (() => void) | null = null

  // 文件监听扫描的去抖 + 串行化状态
  private scanTimer: ReturnType<typeof setTimeout> | null = null
  private scanning = false
  private rescanQueued = false

  constructor() {
    this.events = new EventsFsTable(this.index, '')
    this.categories = new CategoriesFsTable(this.index, '')
    this.settings = new SettingsFsTable(this.index, '')
    this.weeklyEstimates = new EstimatesFsTable(this.index, '')
    this.profile = new ProfileFsTable(this.index, '')

    this.projects = new ProjectsFsTable(this.index, '')
    this.inspirations = new GenericFsTable(this.index, 'inspirations')
    this.outfitLogs = new GenericFsTable(this.index, 'outfitLogs')
    this.hygieneLogs = new GenericFsTable(this.index, 'hygieneLogs')
    this.todos = new TodosFsTable(this.index, '')
    this.todoLists = new TodoListsFsTable(this.index, '')
    this.chroniclePhases = new GenericFsTable(this.index, 'chroniclePhases')
    this.chronicleTasks = new GenericFsTable(this.index, 'chronicleTasks')
  }

  get initialized(): boolean {
    return this._initialized
  }

  get storagePath(): string | null {
    return this.rootPath
  }

  setRootPath(path: string): void {
    this.rootPath = joinPath(path)
    // Re-create tables with the updated root path
    this.events = new EventsFsTable(this.index, this.rootPath)
    this.categories = new CategoriesFsTable(this.index, this.rootPath)
    this.settings = new SettingsFsTable(this.index, this.rootPath)
    this.weeklyEstimates = new EstimatesFsTable(this.index, this.rootPath)
    this.profile = new ProfileFsTable(this.index, this.rootPath)

    this.projects = new ProjectsFsTable(this.index, this.rootPath)
    this.inspirations = new GenericFsTable(this.index, 'inspirations')
    this.outfitLogs = new GenericFsTable(this.index, 'outfitLogs')
    this.hygieneLogs = new GenericFsTable(this.index, 'hygieneLogs')
    this.todos = new TodosFsTable(this.index, this.rootPath)
    this.todoLists = new TodoListsFsTable(this.index, this.rootPath)
    this.chroniclePhases = new GenericFsTable(this.index, 'chroniclePhases')
    this.chronicleTasks = new GenericFsTable(this.index, 'chronicleTasks')
  }

  async initialize(): Promise<void> {
    if (!isTauri()) {
      throw new Error('FileSystemAdapter requires Tauri environment')
    }

    // Only Rust's fixed config / native picker can establish filesystem authority.
    const root = await getStorageRoot()
    if (root) this.setRootPath(root)

    if (this.rootPath) {
      // 启动只加载首屏必需(单文件表 + 最近事件),其余历史事件由
      // loadRemainingEvents() 在后台补全 —— 大幅缩短启动阻塞时间。
      await this.quickScanInitial()
    }

    this._initialized = true
  }

  async fullScan(): Promise<void> {
    if (!this.rootPath) return
    const entries = await readDirWithContent(this.rootPath)
    await this.applyScanEntries(entries)
  }

  /**
   * 启动首屏加载:单文件表(都很小) + 「当周」事件窗口。
   *
   * 「当周」窗口包含前一个周日，覆盖跨夜事件，截至下周一（不含）。
   * 按事件文件名的日期前缀只读这段(见 Rust `read_event_files_in_range`),不再扫
   * 整月目录。其余历史事件交给 loadRemainingEvents() 在后台分批补全。
   */
  async quickScanInitial(): Promise<void> {
    if (!this.rootPath) return
    const root = this.rootPath
    const weekStart = getWeekStart(new Date(), 1)
    const weekFrom = formatISODate(new Date(weekStart.getFullYear(), weekStart.getMonth(), weekStart.getDate() - WEEK_LOOKBACK_DAYS))
    const weekTo = formatISODate(new Date(weekStart.getFullYear(), weekStart.getMonth(), weekStart.getDate() + 7))

    // 三组独立读盘(单文件表 / estimates / 当周事件)并发发起——async 命令在
    // Rust 阻塞线程池上真正并行,启动等待缩短为最慢一路;读完再按原顺序应用。
    const SINGLE_FILES = ['categories.json', 'settings.json', 'profile.json', 'todos.json', 'todoLists.json', 'goals.json', 'projects.json']
    const [singleEntries, estEntries, week] = await Promise.all([
      Promise.all(SINGLE_FILES.map(async (name): Promise<FileEntryWithContent | null> => {
        try {
          const content = await readTextFile(joinPath(root, name))
          return { path: joinPath(root, name), modified: 0, content }
        } catch { return null /* 文件可能尚不存在(新库) */ }
      })),
      readDirWithContent(joinPath(root, 'estimates')).catch(() => [] as FileEntryWithContent[] /* 目录可能不存在 */),
      readEventFilesInRange(joinPath(root, 'events'), weekFrom, weekTo, true),
    ])
    const metaEntries: FileEntryWithContent[] = [
      ...singleEntries.filter((e): e is FileEntryWithContent => e !== null),
      ...estEntries,
    ]

    await (this.categories as CategoriesFsTable).loadFromScan(metaEntries)
    await (this.settings as SettingsFsTable).loadFromScan(metaEntries)
    await (this.profile as ProfileFsTable).loadFromScan(metaEntries)
    await (this.weeklyEstimates as EstimatesFsTable).loadFromScan(metaEntries)
    await (this.projects as ProjectsFsTable).loadFromScan(metaEntries)
    await (this.todos as TodosFsTable).loadFromScan(metaEntries)
    await (this.todoLists as TodoListsFsTable).loadFromScan(metaEntries)

    // 当周事件,以「部分加载」标记(markInitialized=false);其余历史随后台批补全
    await (this.events as EventsFsTable).loadFromScan(week, false)
  }

  /**
   * 后台补全:列出全部事件文件路径(无内容),按月份分批读取并合入内存索引,
   * 批间让出事件循环 —— 补全期间界面点击保持响应。完成后通过 onReady
   * 回调通知上层静默刷新视图。由 main.tsx 在首屏渲染后调用。
   */
  async loadRemainingEvents(
    onReady?: () => void,
    onProgress?: (progress: { loaded: number; total: number }) => void,
    whenToStart?: Promise<void>,
  ): Promise<void> {
    const root = this.rootPath
    if (!root) return
    const eventsTable = this.events as EventsFsTable
    try {
      await eventsTable.loadInStages(
        async () => {
          await whenToStart
          return listDirFiles(joinPath(root, 'events'))
        },
        (paths) => readFiles(paths),
        onProgress,
      )
    } catch {
      // 分批读取失败不会标完成；退回一次性权威全量扫描，仍失败则向上抛出，不调用 onReady。
      await this.events.ensureComplete?.()
    }
    onReady?.()
  }

  /** 把一次目录扫描的内容应用到内存索引(各表 loadFromScan 已权威化:clear→重填)。 */
  private async applyScanEntries(entries: FileEntryWithContent[]): Promise<void> {
    // Load each table from the in-memory entries (no per-file IPC)
    await (this.categories as CategoriesFsTable).loadFromScan(entries)
    await (this.settings as SettingsFsTable).loadFromScan(entries)
    await (this.profile as ProfileFsTable).loadFromScan(entries)
    await (this.weeklyEstimates as EstimatesFsTable).loadFromScan(entries)
    await (this.projects as ProjectsFsTable).loadFromScan(entries)
    await (this.todos as TodosFsTable).loadFromScan(entries)
    await (this.todoLists as TodoListsFsTable).loadFromScan(entries)
    await (this.events as EventsFsTable).loadFromScan(entries)
  }

  async startWatching(onChange: () => void): Promise<void> {
    if (!this.rootPath) return
    await watchDir(this.rootPath)
    // 去抖:合并一次原子写产生的多个事件,自写窗口内延后扫描以免漏掉同时发生的外部变更。
    this.unlistenFs = await onFsChange(() => this.scheduleScan(onChange))
  }

  private scheduleScan(onChange: () => void): void {
    if (this.scanTimer) clearTimeout(this.scanTimer)
    this.scanTimer = setTimeout(() => {
      this.scanTimer = null
      void this.runScan(onChange)
    }, FS_WATCH_DEBOUNCE_MS)
  }

  private async runScan(onChange: () => void): Promise<void> {
    const rootPath = this.rootPath
    if (!rootPath) return
    // 1) 自写窗口内无法区分回声与同时发生的外部写入。保留一次延后扫描,
    // 等应用写盘稳定后再取权威快照;直接跳过会永久漏掉 CLI 的最后一次变更。
    if (isWithinSelfWriteWindow()) {
      this.scheduleScan(onChange)
      return
    }
    // 2) 串行化:正在扫描时不并发再扫,只排队一次
    if (this.scanning) { this.rescanQueued = true; return }
    this.scanning = true
    try {
      const seqBefore = getSelfWriteSeq()
      const entries = await readDirWithContent(rootPath)
      // 3) 读盘期间若发生自写,快照可能早于该写入 → 丢弃本次,稍后重扫
      if (getSelfWriteSeq() !== seqBefore || isWithinSelfWriteWindow()) {
        this.rescanQueued = true
      } else {
        await this.applyScanEntries(entries)
        onChange()
      }
    } catch { /* ignore */ } finally {
      this.scanning = false
      if (this.rescanQueued) {
        this.rescanQueued = false
        this.scheduleScan(onChange)
      }
    }
  }

  async stopWatching(): Promise<void> {
    if (this.scanTimer) {
      clearTimeout(this.scanTimer)
      this.scanTimer = null
    }
    if (this.unlistenFs) {
      this.unlistenFs()
      this.unlistenFs = null
    }
    try { await stopTauriWatching() } catch { /* ignore */ }
  }

  /** Compatibility hook: persistence belongs to the Rust native picker. */
  async persistConfig(): Promise<void> {
    const root = await getStorageRoot()
    if (root) this.setRootPath(root)
  }
}
