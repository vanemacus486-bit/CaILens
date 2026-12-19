import { allocateTime } from './time-shares.js'
import { loadSource } from './cli-source.js'
import { mutateEvent, mutationCommands as eventMutationCommands } from './cli-write.js'
import { mutateRecord, recordCommands, recordConfig, projectFields, listFields } from './cli-records.js'
import { todoFields } from './cli-todo.js'
import { readBatch, executeBatch } from './cli-batch.js'

const mutationCommands = [...eventMutationCommands, ...recordCommands]
const deletedOption = { deleted: 'exclude (default), include, or only' }

const writeGuard = { 'dry-run': 'true validates and previews without changing data files (default false)', 'if-updated-at': 'Require the current updatedAt timestamp; conflicts exit 5' }
const eventFields = { title: 'Event title', start: 'UTC milliseconds or ISO datetime with explicit offset', end: 'UTC milliseconds or ISO datetime with explicit offset', category: 'accent, sage, sand, sky, rose, or stone (create default stone)', project: 'Active project ID; none clears it', description: 'Description; none clears it', location: 'Location; none clears it', 'typed-data': 'JSON sleep/meal/hygiene data; none clears it' }

export class CliError extends Error {
  constructor(code, message) {
    super(message)
    this.code = code
  }
}

const common = { source: 'Data directory or .cailens / JSON snapshot; otherwise CAILENS_SOURCE or desktop config', format: 'json (default) or text' }
const page = { limit: 'Page size: 1..1000 (default 100)', offset: 'Zero-based offset (default 0)', fields: 'Comma-separated top-level fields to return' }
const filters = { query: 'Case-insensitive literal text search', category: 'Exact category ID', project: 'Exact project ID' }
const range = { from: 'Inclusive YYYY-MM-DD in local time, UTC milliseconds, or ISO datetime with offset', to: 'Exclusive YYYY-MM-DD in local time, UTC milliseconds, or ISO datetime with offset' }
export const commands = {
  help: { description: 'Discover commands and options without opening data', options: { command: 'Command name for detailed help' } },
  version: { description: 'Print installed version without opening data', options: {} },
  status: { description: 'Show source kind, snapshot age, and active record counts', options: {} },
  batch: { description: 'Preflight a JSON plan, then execute mutations sequentially (not a cross-file transaction)', options: { file: 'Required plan JSON path; - reads stdin. version:1, operations:[{command,as?,options}]', 'dry-run': writeGuard['dry-run'] } },
  tables: { description: 'List available tables and active record counts', options: {} },
  events: { description: 'List events overlapping [from,to), newest first', options: { ...range, ...filters, ...page, type: 'sleep, meal, or hygiene', deleted: 'exclude (default), include, or only' } },
  event: { description: 'Read one event by stable ID', options: { id: 'Required event ID', deleted: 'exclude (default), include, or only' } },
  'event-create': { description: 'Create one event in desktop storage; title/start/end required', options: { ...eventFields, id: 'Optional stable ID for retry-safe creation', 'dry-run': writeGuard['dry-run'] } },
  'event-update': { description: 'Update supplied fields of one active event, preserving other fields', options: { id: 'Required event ID', ...eventFields, ...writeGuard } },
  'event-delete': { description: 'Soft-delete one event by ID; use event-restore to undo', options: { id: 'Required event ID', ...writeGuard } },
  'event-restore': { description: 'Restore one soft-deleted event, preserving its ID', options: { id: 'Required event ID', ...writeGuard } },
  projects: { description: 'List projects by sort order', options: { ...filters, ...page, ...deletedOption, status: 'active or archived' } },
  project: { description: 'Read one project by stable ID', options: { id: 'Required project ID', ...deletedOption } },
  'todo-lists': { description: 'List todo lists by sort order', options: { query: filters.query, ...page, ...deletedOption } },
  'todo-list': { description: 'Read one todo list by stable ID', options: { id: 'Required list ID', ...deletedOption } },
  todo: { description: 'Read one todo by stable ID', options: { id: 'Required todo ID', ...deletedOption } },
  categories: { description: 'Read category definitions and keyword folders', options: { query: filters.query, ...page } },
  todos: { description: 'List todos by sort order', options: { ...filters, ...page, ...deletedOption, list: 'Exact list ID', priority: 'high, medium, low, or none', starred: 'true or false', archived: 'exclude, include (default), or only', status: 'todo, in_progress, or done' } },
  read: { description: 'Read one active record or a page from any available table', options: { table: 'Required table name from tables', id: 'Exact record ID (optional)', ...page } },
  search: { description: 'Search literal text across active records; settings/profile excluded unless table is explicit', options: { query: 'Required search text', table: 'Optional exact table name', ...page } },
  stats: { description: 'Split concurrent time equally before filtering and grouping', options: { ...range, ...filters, type: 'sleep, meal, or hygiene', group: 'category (default) or project' } },
  context: { description: 'Get event summary, paged recent events, and paged open todos in one call', options: { ...range, ...filters, limit: page.limit, offset: page.offset } },
}

for (const command of recordCommands) {
  const { entity, action } = recordConfig(command)
  const fields = entity === 'todo' ? todoFields : entity === 'project' ? projectFields : listFields
  commands[command] = {
    description: `${action} one ${entity} in desktop storage; ${action === 'create' ? entity === 'todo' ? 'title required' : `name${entity === 'project' ? '/category' : ''} required` : 'id required'}`,
    options: {
      id: action === 'create' ? 'Optional stable ID for retry-safe creation' : 'Required stable ID',
      ...(['create', 'update'].includes(action) ? fields : {}),
      ...(action === 'create' ? { 'dry-run': writeGuard['dry-run'] } : writeGuard),
    },
  }
}

const fail = (message) => { throw new CliError('INVALID_ARGUMENT', message) }

// 人类在终端裸敲 `cailens` 时看到的摘要。键集合必须与 commands 完全一致（有测试断言）。
const SUMMARY = {
  help: ['help [command]', '列出命令或查看单个命令参数'],
  version: ['version', '版本号'],
  status: ['status', '数据源与各表记录数'],
  batch: ['batch', '执行 JSON 批量计划（支持预演和前步 ID 引用）'],
  tables: ['tables', '可用表'],
  events: ['events', '事件列表（from/to/query/category/project/type）'],
  event: ['event', '按 ID 读取单条事件'],
  'event-create': ['event-create', '创建事件（title/start/end 必填）'],
  'event-update': ['event-update', '按 ID 修改事件'],
  'event-delete': ['event-delete', '按 ID 软删除事件（可恢复）'],
  'event-restore': ['event-restore', '按 ID 恢复已删除事件'],
  projects: ['projects', '项目列表'],
  project: ['project', '按 ID 读取项目'],
  'todo-lists': ['todo-lists', '待办清单列表'],
  'todo-list': ['todo-list', '按 ID 读取待办清单'],
  todo: ['todo', '按 ID 读取待办'],
  categories: ['categories', '分类与关键词目录'],
  todos: ['todos', '待办列表（status/query/category/project）'],
  read: ['read', '任意表读取（table 必填）'],
  search: ['search', '跨表字面搜索'],
  stats: ['stats', '时长汇总（group=category|project）'],
  context: ['context', '一次获取汇总、事件与未完成待办'],
}

for (const command of recordCommands) SUMMARY[command] = [command, commands[command].description]

/** 终端摘要：纯文本，不读取数据源。 */
export function helpSummary(version) {
  const rows = Object.values(SUMMARY)
  const width = Math.max(...rows.map(([usage]) => usage.length))
  const lines = [
    `CaILens CLI v${version} — 本地查询与时间、项目、待办管理，默认输出 JSON`,
    '',
    '用法  cailens <command> [key=value | --key value]',
    '',
    '命令',
    ...rows.map(([usage, description]) => `  ${usage.padEnd(width)}  ${description}`),
    `  ${'open'.padEnd(width)}  启动网页版`,
    '',
    '示例  cailens events from=2026-11-01 to=2026-12-01 limit=20',
    '      cailens search query=阅读',
    '      cailens stats group=project',
    '      cailens event-create title=阅读 start=2026-11-14T10:00:00+08:00 end=2026-11-14T11:00:00+08:00',
    '      cailens event-delete id=EVENT_ID dry-run=true',
    '      cailens project-create name=阅读 category=accent',
    '      cailens todo-create title=读完一章 priority=high',
    '      cailens todo-update id=TODO_ID status=done',
    '      cailens batch file=plan.json dry-run=true',
    '',
    '数据源  source=路径 / CAILENS_SOURCE / 桌面配置（自动发现）',
    '详情    cailens help <command>；文档 docs/cli.md',
  ]
  return lines.join('\n') + '\n'
}

export function parseArgs(argv) {
  const args = [...argv]
  let command = args.shift() ?? 'help'
  if (command === '--help' || command === '-h') command = 'help'
  if (command === '--version' || command === '-v') command = 'version'
  if (command === 'open' && args.length === 1 && ['--help', '-h'].includes(args[0])) return { command: 'help', options: { command: 'open' } }
  if (!Object.hasOwn(commands, command)) fail(`Unknown command: ${command}. Run cailens help.`)
  const options = Object.create(null)
  if (command === 'help' && args[0] && !args[0].includes('=') && !args[0].startsWith('-')) options.command = args.shift()
  for (let i = 0; i < args.length; i++) {
    const arg = args[i]
    if (arg === '--help' || arg === '-h') return { command: 'help', options: { command } }
    if (arg === '--json') {
      if (options.format !== undefined) fail('Duplicate option: format')
      options.format = 'json'
      continue
    }
    const token = arg.replace(/^--/, '')
    const eq = token.indexOf('=')
    const key = eq >= 0 ? token.slice(0, eq) : token
    let value
    if (eq >= 0) value = token.slice(eq + 1)
    else if (arg.startsWith('--') && args[i + 1] && !args[i + 1].startsWith('--')) value = args[++i]
    else fail(`Expected key=value or --key value, got: ${arg}`)
    if (!Object.hasOwn({ ...common, ...commands[command].options }, key)) fail(`Unknown option for ${command}: ${key}`)
    if (Object.hasOwn(options, key)) fail(`Duplicate option: ${key}`)
    if (!value.trim() && !(key === 'description' && recordCommands.includes(command) && ['create', 'update'].includes(recordConfig(command).action))) fail(`Empty option: ${key}`)
    options[key] = value
  }
  if (options.format && !['json', 'text'].includes(options.format)) fail('format must be json or text')
  for (const key of ['limit', 'offset']) {
    if (options[key] !== undefined) {
      if (!/^\d+$/.test(options[key])) fail(`${key} must be an integer`)
      options[key] = Number(options[key])
      if (!Number.isSafeInteger(options[key]) || options[key] < (key === 'limit' ? 1 : 0) || (key === 'limit' && options[key] > 1000)) fail(`Invalid ${key}; limit is 1..1000 and offset is non-negative`)
    }
  }
  if (options.fields) {
    options.fields = options.fields.split(',').map((s) => s.trim())
    if (options.fields.some((s) => !/^[A-Za-z][A-Za-z0-9_]*$/.test(s))) fail('fields must be comma-separated top-level field names')
  }
  if (options.type && !['sleep', 'meal', 'hygiene'].includes(options.type)) fail('type must be sleep, meal, or hygiene')
  if (options.group && !['category', 'project'].includes(options.group)) fail('group must be category or project')
  if (options.status && !(command === 'projects' ? ['active', 'archived'] : ['todo', 'in_progress', 'done']).includes(options.status)) fail(`Invalid status for ${command}`)
  if (options.deleted && !['exclude', 'include', 'only'].includes(options.deleted)) fail('deleted must be exclude, include, or only')
  if (options['dry-run'] !== undefined && !['true', 'false'].includes(options['dry-run'])) fail('dry-run must be true or false')
  if (options['if-updated-at'] !== undefined && (!/^\d+$/.test(options['if-updated-at']) || !Number.isSafeInteger(Number(options['if-updated-at'])))) fail('if-updated-at must be a UTC millisecond integer')
  if ((['event', 'todo', 'project', 'todo-list'].includes(command) || mutationCommands.includes(command) && !command.endsWith('-create')) && !options.id) fail(`${command} requires id=RECORD_ID`)
  if (options.archived && !['exclude', 'include', 'only'].includes(options.archived)) fail('archived must be exclude, include, or only')
  if (options.priority && !['high', 'medium', 'low', 'none'].includes(options.priority)) fail('priority must be high, medium, low, or none')
  if (options.starred !== undefined && !['true', 'false'].includes(options.starred)) fail('starred must be true or false')
  if (recordCommands.includes(command)) {
    const { entity, action } = recordConfig(command)
    const fields = entity === 'todo' ? todoFields : entity === 'project' ? projectFields : listFields
    if (action === 'create' && !(entity === 'todo' ? options.title : options.name)) fail(`${command} requires ${entity === 'todo' ? 'title' : 'name'}`)
    if (command === 'project-create' && !options.category) fail('project-create requires category')
    if (action === 'update' && !Object.keys(fields).some(key => options[key] !== undefined)) fail(`${command} requires at least one record field`)
  }
  if (command === 'batch' && !options.file) fail('batch requires file=PLAN_PATH or file=-')
  if (command === 'event-create' && (!options.title || !options.start || !options.end)) fail('event-create requires title, start, and end')
  if (command === 'event-update' && !Object.keys(eventFields).some(key => options[key] !== undefined)) fail('event-update requires at least one event field')
  for (const key of ['start', 'end']) {
    if (options[key] !== undefined) {
      if (/^\d{4}-\d{2}-\d{2}$/.test(options[key])) fail(`${key} requires UTC milliseconds or ISO datetime with explicit offset`)
      parseTime(options[key])
    }
  }
  if (command === 'read' && !options.table) fail('read requires table=TABLE')
  if (command === 'search' && !options.query) fail('search requires query=TEXT')
  if (command === 'help' && options.command && !Object.hasOwn(commands, options.command) && options.command !== 'open') fail(`Unknown command: ${options.command}`)
  const from = options.from === undefined ? -Infinity : parseTime(options.from)
  const to = options.to === undefined ? Infinity : parseTime(options.to)
  if (from >= to) fail('from must be earlier than to')
  return { command, options, interval: { from, to } }
}

export function parseTime(value) {
  if (/^\d{4}-\d{2}-\d{2}$/.test(value)) {
    const [year, month, day] = value.split('-').map(Number)
    const date = new Date(0)
    date.setFullYear(year, month - 1, day)
    date.setHours(0, 0, 0, 0)
    if (date.getFullYear() === year && date.getMonth() === month - 1 && date.getDate() === day) return date.getTime()
    fail(`Invalid calendar date: ${value}`)
  }
  if (/^-?\d+$/.test(value)) {
    const ms = Number(value)
    if (Number.isSafeInteger(ms) && Math.abs(ms) <= 8640000000000000) return ms
  }
  // Requiring an offset makes datetime queries reproducible on any machine.
  if (/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(?::\d{2}(?:\.\d{1,3})?)?(?:Z|[+-]\d{2}:\d{2})$/.test(value)) {
    parseTime(value.slice(0, 10))
    const clock = value.slice(11).match(/^(\d{2}):(\d{2})(?::(\d{2}))?/)
    if (Number(clock[1]) > 23 || Number(clock[2]) > 59 || Number(clock[3] ?? 0) > 59) fail(`Invalid clock time: ${value}`)
    const ms = Date.parse(value)
    if (Number.isFinite(ms)) return ms
  }
  fail(`Invalid time: ${value}. Use YYYY-MM-DD, UTC milliseconds, or an ISO datetime with Z / offset.`)
}

const active = (rows = []) => rows.filter((row) => !row.deletedAt)
const eventRows = (rows = [], deleted = 'exclude') => rows.filter(row => deleted === 'include' || (deleted === 'only' ? Boolean(row.deletedAt) : !row.deletedAt))
const searchable = (row) => JSON.stringify(row).toLocaleLowerCase()
const matches = (row, options, table) => (!options.query || searchable(row).includes(options.query.toLocaleLowerCase())) &&
  (!options.category || row.categoryId === options.category) &&
  (!options.project || (table === 'projects' ? row.id : row.projectId) === options.project) &&
  (!options.status || row.status === options.status) &&
  (!options.list || (row.listId ?? 'default') === options.list) &&
  (!options.priority || (row.priority ?? null) === (options.priority === 'none' ? null : options.priority)) &&
  (options.starred === undefined || Boolean(row.isStarred) === (options.starred === 'true')) &&
  (!options.archived || options.archived === 'include' || (options.archived === 'only' ? Boolean(row.archivedAt) : !row.archivedAt)) &&
  (!options.type || (row.typedKey ?? row.typedData?.type) === options.type)
const byId = (a, b) => String(a.id).localeCompare(String(b.id))
const byOrder = (a, b) => (a.sortOrder ?? 0) - (b.sortOrder ?? 0) || byId(a, b)

function paginate(rows, options) {
  const offset = options.offset ?? 0
  const limit = options.limit ?? 100
  const items = rows.slice(offset, offset + limit).map((row) => options.fields
    ? Object.fromEntries(options.fields.filter((key) => Object.hasOwn(row, key)).map((key) => [key, row[key]])) : row)
  return { items, total: rows.length, offset, limit, nextOffset: offset + limit < rows.length ? offset + limit : null }
}

function getTable(source, name) {
  if (!Object.hasOwn(source.tables, name)) throw new CliError('TABLE_NOT_FOUND', `Unknown or unavailable table: ${name}. Run cailens tables with the same source.`)
  return active(source.tables[name])
}

function selectEvents(source, options, interval) {
  return eventRows(source.tables.events, options.deleted).filter((event) => {
    if (!Number.isFinite(event.startTime) || !Number.isFinite(event.endTime) || event.endTime < event.startTime) {
      throw new CliError('INVALID_DATA', `Invalid event times for ID ${event.id}`)
    }
    return event.startTime < interval.to && event.endTime > interval.from && matches(event, options)
  }).sort((a, b) => b.startTime - a.startTime || byId(a, b))
}

function summarize(source, events, options, interval) {
  const group = options.group ?? 'category'
  const names = new Map(active(source.tables[group === 'category' ? 'categories' : 'projects']).map((row) => [row.id, row.name]))
  const groups = new Map()
  let durationMs = 0
  const shares = allocateTime(events, interval.from, interval.to)
  let eventCount = 0
  for (const [index, event] of events.entries()) {
    if (!matches(event, options)) continue
    eventCount++
    const id = (group === 'category' ? event.categoryId : event.projectId) ?? null
    const ms = shares[index]
    durationMs += ms
    const entry = groups.get(id) ?? { id, name: names.get(id) ?? null, eventCount: 0, durationMs: 0 }
    entry.eventCount++
    entry.durationMs += ms
    groups.set(id, entry)
  }
  return { group, eventCount, durationMs, minutes: durationMs / 60000, overlapPolicy: 'split-equally', groups: [...groups.values()].sort((a, b) => b.durationMs - a.durationMs || String(a.id).localeCompare(String(b.id))).map((entry) => ({ ...entry, minutes: entry.durationMs / 60000 })) }
}

export async function execute(parsed, { version, load = loadSource } = {}) {
  const { command, options, interval } = parsed
  if (command === 'version') return { ok: true, command, data: { version } }
  if (command === 'help') {
    const open = { description: 'Open the web app (bare cailens prints this command summary instead)', options: {} }
    return { ok: true, command, data: { version, usage: 'cailens <command> [key=value | --key value]', readOnly: false, writeSources: ['directory'], mutationCommands, defaultFormat: 'json', timeZone: 'YYYY-MM-DD uses the CLI machine local timezone; ISO datetimes require an explicit offset', ...(options.command ? { name: options.command, ...(options.command === 'open' ? open : commands[options.command]), commonOptions: common } : { commands: { ...commands, open }, commonOptions: common }), writeContract: { requiredCreateFields: ['title', 'start', 'end'], categories: ['accent', 'sage', 'sand', 'sky', 'rose', 'stone'], typedData: { sleep: { type: 'sleep', sleepType: ['main', 'nap', 'insomnia'], optional: { quality: [1, 2, 3, 4, 5], hasNightmare: 'boolean', hasAwakening: 'boolean' }, derived: ['bedtime=startTime', 'wakeTime=endTime'] }, meal: { type: 'meal', mealOrder: ['breakfast', 'lunch', 'dinner', 'night_snack'], source: ['home', 'takeout', 'dine_in', 'convenience'], foodTags: ['protein', 'staple', 'vegetable', 'fruit', 'caffeine', 'sugar', 'alcohol', 'fried'] }, hygiene: { type: 'hygiene', activity: 'nonempty activity ID' } }, deletion: 'soft-delete; event-restore preserves original ID', retry: 'Read by stable ID after uncertain creation; duplicate ID is a conflict', concurrency: 'if-updated-at checks the current revision; desktop edits do not share the CLI lock', result: 'data.event, changed, dryRun, persisted, undo' }, batchContract: { input: 'cailens batch file=PLAN.json or file=- for stdin', schema: { version: 1, operations: [{ command: 'project-create', as: 'p', options: { name: '阅读', category: 'accent' } }, { command: 'todo-create', options: { title: '读书', project: '$p' } }] }, maxOperations: 100, maxBytes: 1048576, references: 'Exact $alias in id/project/list only, previous steps only, entity types must match', validation: 'Every step is preflighted in memory before writing; dry-run never writes data', atomic: false, errors: 'error.details has phase, failedIndex (zero-based), applied and results; exit 6 means partial commit', retry: 'Read applied IDs before retrying; use stable IDs to avoid duplicates after uncertain delivery' }, recordWriteContract: { result: 'data.project / data.todo / data.todoList, additionalRecords, changed, dryRun, persisted, undo', commands: recordCommands, createRequired: { project: ['name', 'category'], todo: ['title'], 'todo-list': ['name'] }, todos: { statuses: ['todo', 'in_progress', 'done'], priorities: ['high', 'medium', 'low', 'none'], defaultList: 'default', repeat: 'daily completion creates one next todo in the same atomic table write; due date uses the CLI local calendar +1 day', lifecycle: 'done sets completedAt; reopening clears completedAt/archivedAt; archive requires done', clearing: 'none clears nullable fields; description= clears description' }, projects: { archive: 'project-archive/project-unarchive change status without deleting linked records', deletion: 'soft-delete only; linked todos/events retained' }, lists: { deletion: 'default is protected; nonempty lists must move or soft-delete todos first', restore: 'Restore a deleted list before restoring its deleted todos' }, concurrency: 'if-updated-at guards the target revision; the whole table file is compared before replacement', docs: 'docs/cli.md' }, examples: ['cailens project-create id=reading name=阅读 category=accent', 'cailens todo-list-create id=weekly name=本周', 'cailens todo-create title=读完一章 project=reading list=weekly priority=high', 'cailens todo-update id=TODO_ID status=done', 'cailens event-create title=阅读 start=2026-11-14T10:00:00+08:00 end=2026-11-14T11:00:00+08:00 category=accent', 'cailens event-delete id=EVENT_ID dry-run=true', 'cailens event-restore id=EVENT_ID', 'cailens events from=2026-11-01 to=2026-12-01 limit=20', 'cailens search query=阅读', 'cailens stats group=project source=./backup.cailens', 'cailens read table=todos id=TODO_ID'], exitCodes: { 0: 'success', 1: 'unexpected error', 2: 'invalid argument', 3: 'source error', 4: 'record or table not found', 5: 'write conflict; re-read before retrying', 6: 'batch partially applied; inspect error.details.results before retrying' } } }
  }
  if (command === 'batch') return executeBatch(await readBatch(options.file), options, { parseArgs, parseTime })
  if (eventMutationCommands.includes(command)) return mutateEvent(command, options, { parseTime })
  if (recordCommands.includes(command)) return mutateRecord(command, options, { parseTime })
  const source = await load({ source: options.source })
  const metadata = { kind: source.kind, path: source.path, exportedAt: source.exportedAt ?? null, limitations: source.limitations ?? [] }
  let data
  if (command === 'status' || command === 'tables') {
    const counts = Object.fromEntries(Object.entries(source.tables).map(([name, rows]) => [name, active(rows).length]))
    data = command === 'status' ? { counts, readOnly: source.kind !== 'directory', writeCommands: source.kind === 'directory' ? mutationCommands : [], timeZone: Intl.DateTimeFormat().resolvedOptions().timeZone } : Object.entries(counts).map(([name, count]) => ({ name, count }))
  } else if (['event', 'todo', 'project', 'todo-list', 'read'].includes(command)) {
    const table = { event: 'events', todo: 'todos', project: 'projects', 'todo-list': 'todoLists' }[command]
    if (table && !source.tables[table]) throw new CliError('TABLE_NOT_FOUND', `Table unavailable: ${table}`)
    const rows = table ? eventRows(source.tables[table], options.deleted) : getTable(source, options.table)
    if (options.id) {
      data = rows.find((row) => row.id === options.id)
      if (!data) throw new CliError('NOT_FOUND', `Active record not found: ${options.id}`)
    } else data = paginate([...rows].sort(byId), options)
  } else if (command === 'search') {
    const names = options.table ? [options.table] : Object.keys(source.tables).filter((name) => !['settings', 'profile'].includes(name))
    const hits = names.flatMap((name) => getTable(source, name).filter((row) => matches(row, options)).sort(byId).map((row) => ({ table: name, ...row })))
    data = paginate(hits, options)
  } else if (['events', 'stats', 'context'].includes(command)) {
    const events = selectEvents(source, command === 'events' ? options : { deleted: options.deleted }, interval)
    const period = { from: Number.isFinite(interval.from) ? interval.from : null, to: Number.isFinite(interval.to) ? interval.to : null }
    if (command === 'events') data = { ...paginate(events, options), period }
    else if (command === 'stats') data = { ...summarize(source, events, options, interval), period }
    else data = { summary: { ...summarize(source, events, options, interval), period }, events: paginate(events.filter(event => matches(event, options)), options), openTodos: source.tables.todos ? paginate(active(source.tables.todos).filter((row) => row.status !== 'done' && !row.archivedAt && matches(row, options)).sort(byOrder), options) : null, categories: source.tables.categories ? active(source.tables.categories) : null }
  } else {
    const table = command === 'todo-lists' ? 'todoLists' : command
    if (!source.tables[table]) throw new CliError('TABLE_NOT_FOUND', `Table unavailable: ${table}`)
    const rows = eventRows(source.tables[table], options.deleted).filter((row) => matches(row, options, command)).sort(byOrder)
    data = paginate(rows, options)
  }
  return { ok: true, command, source: metadata, data }
}

export function formatResult(result, format = 'json') {
  return JSON.stringify(result, null, format === 'text' ? 2 : undefined) + '\n'
}

export function errorResult(error) {
  const code = error.code ?? 'INTERNAL_ERROR'
  const exitCode = code === 'BATCH_PARTIAL' ? 6 : code === 'WRITE_CONFLICT' ? 5 : code === 'INVALID_ARGUMENT' ? 2 : ['NOT_FOUND', 'TABLE_NOT_FOUND'].includes(code) ? 4 : /SOURCE|CONFIG|SNAPSHOT|DATA|FILE|SCHEMA|PASSPHRASE|DECRYPT|FORMAT/.test(code) ? 3 : 1
  return { exitCode, text: JSON.stringify({ ok: false, error: { code, message: error.message, ...(error.details ? { details: error.details } : {}) } }) + '\n' }
}
