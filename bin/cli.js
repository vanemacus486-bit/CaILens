import { loadSource } from './cli-source.js'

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
  tables: { description: 'List available tables and active record counts', options: {} },
  events: { description: 'List events overlapping [from,to), newest first', options: { ...range, ...filters, ...page, type: 'sleep, meal, or hygiene' } },
  event: { description: 'Read one active event by stable ID', options: { id: 'Required event ID' } },
  projects: { description: 'List projects by sort order', options: { ...filters, ...page, status: 'active or archived' } },
  categories: { description: 'Read category definitions and keyword folders', options: { query: filters.query, ...page } },
  todos: { description: 'List todos by sort order', options: { ...filters, ...page, status: 'todo, in_progress, or done' } },
  read: { description: 'Read one active record or a page from any available table', options: { table: 'Required table name from tables', id: 'Exact record ID (optional)', ...page } },
  search: { description: 'Search literal text across active records; settings/profile excluded unless table is explicit', options: { query: 'Required search text', table: 'Optional exact table name', ...page } },
  stats: { description: 'Sum clipped event minutes; overlapping events count separately', options: { ...range, ...filters, type: 'sleep, meal, or hygiene', group: 'category (default) or project' } },
  context: { description: 'Get event summary, paged recent events, and paged open todos in one call', options: { ...range, ...filters, limit: page.limit, offset: page.offset } },
}

const fail = (message) => { throw new CliError('INVALID_ARGUMENT', message) }

// 人类在终端裸敲 `cailens` 时看到的摘要。键集合必须与 commands 完全一致（有测试断言）。
const SUMMARY = {
  help: ['help [command]', '列出命令或查看单个命令参数'],
  version: ['version', '版本号'],
  status: ['status', '数据源与各表记录数'],
  tables: ['tables', '可用表'],
  events: ['events', '事件列表（from/to/query/category/project/type）'],
  event: ['event', '按 ID 读取单条事件'],
  projects: ['projects', '项目列表'],
  categories: ['categories', '分类与关键词目录'],
  todos: ['todos', '待办列表（status/query/category/project）'],
  read: ['read', '任意表读取（table 必填）'],
  search: ['search', '跨表字面搜索'],
  stats: ['stats', '时长汇总（group=category|project）'],
  context: ['context', '一次获取汇总、事件与未完成待办'],
}

/** 终端摘要：纯文本、只读、不依赖数据源。 */
export function helpSummary(version) {
  const rows = Object.values(SUMMARY)
  const width = Math.max(...rows.map(([usage]) => usage.length))
  const lines = [
    `CaILens CLI v${version} — 本地只读查询，默认输出 JSON`,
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
    if (!value.trim()) fail(`Empty option: ${key}`)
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
  if (command === 'event' && !options.id) fail('event requires id=EVENT_ID')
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
const searchable = (row) => JSON.stringify(row).toLocaleLowerCase()
const matches = (row, options, table) => (!options.query || searchable(row).includes(options.query.toLocaleLowerCase())) &&
  (!options.category || row.categoryId === options.category) &&
  (!options.project || (table === 'projects' ? row.id : row.projectId) === options.project) &&
  (!options.status || row.status === options.status) &&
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
  return active(source.tables.events).filter((event) => {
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
  for (const event of events) {
    const id = (group === 'category' ? event.categoryId : event.projectId) ?? null
    const ms = Math.max(0, Math.min(event.endTime, interval.to) - Math.max(event.startTime, interval.from))
    durationMs += ms
    const entry = groups.get(id) ?? { id, name: names.get(id) ?? null, eventCount: 0, durationMs: 0 }
    entry.eventCount++
    entry.durationMs += ms
    groups.set(id, entry)
  }
  return { group, eventCount: events.length, durationMs, minutes: durationMs / 60000, overlapPolicy: 'sum-each-event', groups: [...groups.values()].sort((a, b) => b.durationMs - a.durationMs || String(a.id).localeCompare(String(b.id))).map((entry) => ({ ...entry, minutes: entry.durationMs / 60000 })) }
}

export async function execute(parsed, { version, load = loadSource } = {}) {
  const { command, options, interval } = parsed
  if (command === 'version') return { ok: true, command, data: { version } }
  if (command === 'help') {
    const open = { description: 'Open the web app (bare cailens prints this command summary instead)', options: {} }
    return { ok: true, command, data: { version, usage: 'cailens <command> [key=value | --key value]', readOnly: true, defaultFormat: 'json', timeZone: 'YYYY-MM-DD uses the CLI machine local timezone; ISO datetimes require an explicit offset', ...(options.command ? { name: options.command, ...(options.command === 'open' ? open : commands[options.command]), commonOptions: common } : { commands: { ...commands, open }, commonOptions: common }), examples: ['cailens events from=2026-11-01 to=2026-12-01 limit=20', 'cailens search query=阅读', 'cailens stats group=project source=./backup.cailens', 'cailens read table=todos id=TODO_ID'], exitCodes: { 0: 'success', 1: 'unexpected error', 2: 'invalid argument', 3: 'source error', 4: 'record or table not found' } } }
  }
  const source = await load({ source: options.source })
  const metadata = { kind: source.kind, path: source.path, exportedAt: source.exportedAt ?? null, limitations: source.limitations ?? [] }
  let data
  if (command === 'status' || command === 'tables') {
    const counts = Object.fromEntries(Object.entries(source.tables).map(([name, rows]) => [name, active(rows).length]))
    data = command === 'status' ? { counts, readOnly: true, timeZone: Intl.DateTimeFormat().resolvedOptions().timeZone } : Object.entries(counts).map(([name, count]) => ({ name, count }))
  } else if (command === 'event' || command === 'read') {
    const rows = getTable(source, command === 'event' ? 'events' : options.table)
    if (options.id) {
      data = rows.find((row) => row.id === options.id)
      if (!data) throw new CliError('NOT_FOUND', `Active record not found: ${options.id}`)
    } else data = paginate([...rows].sort(byId), options)
  } else if (command === 'search') {
    const names = options.table ? [options.table] : Object.keys(source.tables).filter((name) => !['settings', 'profile'].includes(name))
    const hits = names.flatMap((name) => getTable(source, name).filter((row) => matches(row, options)).sort(byId).map((row) => ({ table: name, ...row })))
    data = paginate(hits, options)
  } else if (['events', 'stats', 'context'].includes(command)) {
    const events = selectEvents(source, options, interval)
    const period = { from: Number.isFinite(interval.from) ? interval.from : null, to: Number.isFinite(interval.to) ? interval.to : null }
    if (command === 'events') data = { ...paginate(events, options), period }
    else if (command === 'stats') data = { ...summarize(source, events, options, interval), period }
    else data = { summary: { ...summarize(source, events, options, interval), period }, events: paginate(events, options), openTodos: source.tables.todos ? paginate(active(source.tables.todos).filter((row) => row.status !== 'done' && !row.archivedAt && matches(row, options)).sort(byOrder), options) : null, categories: source.tables.categories ? active(source.tables.categories) : null }
  } else {
    const rows = getTable(source, command).filter((row) => matches(row, options, command)).sort(byOrder)
    data = paginate(rows, options)
  }
  return { ok: true, command, source: metadata, data }
}

export function formatResult(result, format = 'json') {
  return JSON.stringify(result, null, format === 'text' ? 2 : undefined) + '\n'
}

export function errorResult(error) {
  const code = error.code ?? 'INTERNAL_ERROR'
  const exitCode = code === 'INVALID_ARGUMENT' ? 2 : ['NOT_FOUND', 'TABLE_NOT_FOUND'].includes(code) ? 4 : /SOURCE|CONFIG|SNAPSHOT|DATA|FILE|SCHEMA|PASSPHRASE|DECRYPT|FORMAT/.test(code) ? 3 : 1
  return { exitCode, text: JSON.stringify({ ok: false, error: { code, message: error.message } }) + '\n' }
}
