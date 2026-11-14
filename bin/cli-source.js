import { lstat, readFile, readdir } from 'node:fs/promises'
import path from 'node:path'
import os from 'node:os'
import { gunzipSync } from 'node:zlib'

// Verified against FileSystemAdapter.ts, cailensExport.ts and tauri.conf.json.
const IDENTIFIER = 'com.cailens.app'
const SNAPSHOT_SCHEMA = 32
const TABLES = ['events', 'categories', 'settings', 'weeklyEstimates', 'projects', 'inspirations', 'profile', 'outfitLogs', 'todos', 'todoLists', 'chroniclePhases', 'chronicleTasks', 'hygieneLogs']
const SINGLE_TABLES = ['categories', 'projects', 'todos', 'todoLists', 'settings', 'profile']
const MEMORY_TABLES = ['inspirations', 'outfitLogs', 'hygieneLogs', 'chroniclePhases', 'chronicleTasks']
const HELP = '使用 --source <数据目录或导出文件>、CAILENS_SOURCE，或在桌面 CaILens 中选择存储目录；也可设置 CAILENS_CONFIG 指向 cailens-config.json。'

export class SourceError extends Error {
  constructor(code, message, options) {
    super(message, options)
    this.name = 'SourceError'
    this.code = code
  }
}

function fail(code, message, cause) {
  throw new SourceError(code, message, cause ? { cause } : undefined)
}

function object(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
}

async function stat(file, optional = false) {
  try {
    const info = await lstat(file)
    if (info.isSymbolicLink()) fail('SOURCE_SYMLINK', `不读取符号链接: ${file}`)
    return info
  } catch (error) {
    if (error instanceof SourceError) throw error
    if (optional && error.code === 'ENOENT') return null
    fail(error.code === 'ENOENT' ? 'SOURCE_NOT_FOUND' : 'SOURCE_IO', `读取路径失败: ${file}: ${error.message}`, error)
  }
}

// Check ancestors as well: lstat(file) alone would still follow a linked parent.
export async function checkPath(file, optional = false) {
  const parsed = path.parse(file)
  let current = parsed.root
  const parts = file.slice(parsed.root.length).split(path.sep).filter(Boolean)
  for (let i = 0; i < parts.length; i++) {
    current = path.join(current, parts[i])
    const info = await stat(current, optional)
    if (!info) return null
    if (i < parts.length - 1 && !info.isDirectory()) fail('SOURCE_FORMAT', `父路径不是目录: ${current}`)
    if (i === parts.length - 1) return info
  }
  return stat(current, optional)
}

async function text(file) {
  try { return await readFile(file, 'utf8') } catch (error) {
    fail('SOURCE_IO', `读取文件失败: ${file}: ${error.message}`, error)
  }
}

function json(content, file) {
  try { return JSON.parse(content.replace(/^\uFEFF/, '')) } catch (error) {
    fail('SOURCE_JSON', `JSON 损坏: ${file}: ${error.message}`, error)
  }
}

function version(value, max, label, file, required = true) {
  if (value === undefined && !required) return
  if (!Number.isInteger(value) || value < 1) fail('SOURCE_FORMAT', `${label} 无效: ${file}`)
  if (value > max) fail('SOURCE_VERSION', `${label} ${value} 超过支持版本 ${max}: ${file}`)
}

function rows(value, table, file, seen = new Set()) {
  if (!Array.isArray(value)) fail('SOURCE_FORMAT', `${table} 必须是数组: ${file}`)
  for (const row of value) {
    if (!object(row) || typeof row.id !== 'string' || row.id.trim() === '') {
      fail('SOURCE_FORMAT', `${table} 记录必须有非空字符串 id: ${file}`)
    }
    if (table === 'events' && (![row.startTime, row.endTime].every(value => Number.isSafeInteger(value) && Math.abs(value) <= 8640000000000000) || row.endTime < row.startTime)) {
      fail('SOURCE_FORMAT', `events 记录必须有有效 UTC 毫秒 startTime/endTime，且结束不早于开始: ${file}`)
    }
    if (table === 'weeklyEstimates' && !Number.isFinite(row.weekStart)) {
      fail('SOURCE_FORMAT', `weeklyEstimates 记录必须有数值 weekStart: ${file}`)
    }
    if (seen.has(row.id)) fail('SOURCE_DUPLICATE_ID', `${table} 重复 id ${row.id}: ${file}`)
    seen.add(row.id)
  }
  return value
}

function unpack(value, type, file, singleton = false) {
  if (!object(value)) fail('SOURCE_FORMAT', `文件包装必须是对象: ${file}`)
  version(value.schemaVersion, 1, 'schemaVersion', file)
  if (value.type !== type) fail('SOURCE_FORMAT', `应为 type=${type}: ${file}`)
  if (singleton) {
    if (!object(value.data)) fail('SOURCE_FORMAT', `${type}.data 必须是单记录对象: ${file}`)
    return [value.data]
  }
  if (!Array.isArray(value.data)) fail('SOURCE_FORMAT', `${type}.data 必须是数组: ${file}`)
  return value.data
}

async function list(dir) {
  try { return (await readdir(dir, { withFileTypes: true })).sort((a, b) => a.name.localeCompare(b.name)) } catch (error) {
    fail('SOURCE_IO', `读取目录失败: ${dir}: ${error.message}`, error)
  }
}

async function directory(root) {
  const tables = { events: [], weeklyEstimates: [] }
  const eventFiles = new Map()
  const fileContents = new Map()
  let recognized = false
  for (const table of SINGLE_TABLES) {
    tables[table] = []
    const file = path.join(root, `${table}.json`)
    const info = await stat(file, true)
    if (!info) continue
    if (!info.isFile()) fail('SOURCE_FORMAT', `预期普通文件: ${file}`)
    const content = await text(file)
    fileContents.set(file, content)
    tables[table] = rows(unpack(json(content, file), table, file, table === 'settings' || table === 'profile'), table, file)
    recognized = true
  }
  for (const [folder, type, table, recursive] of [['events', 'event', 'events', true], ['estimates', 'estimates', 'weeklyEstimates', false]]) {
    const dir = path.join(root, folder)
    const info = await stat(dir, true)
    if (!info) continue
    if (!info.isDirectory()) fail('SOURCE_FORMAT', `预期目录: ${dir}`)
    const seen = new Set()
    async function scan(current) {
      for (const entry of await list(current)) {
        if (entry.isSymbolicLink()) continue
        const file = path.join(current, entry.name)
        if (entry.isDirectory()) {
          if (recursive) await scan(file)
        } else if (entry.name.endsWith('.json')) {
          const checked = await stat(file)
          if (!checked.isFile()) fail('SOURCE_FORMAT', `预期普通文件: ${file}`)
          const content = await text(file)
          fileContents.set(file, content)
          const parsed = json(content, file)
          const data = unpack(parsed, type, file, type === 'event')
          if (type === 'estimates' && !Number.isFinite(parsed.weekStart)) fail('SOURCE_FORMAT', `estimates.weekStart 必须是时间戳: ${file}`)
          tables[table].push(...rows(data, table, file, seen))
          if (table === 'events') eventFiles.set(data[0].id, file)
          recognized = true
        }
      }
    }
    await scan(dir)
  }
  if (!recognized) fail('SOURCE_FORMAT', `未找到有效的 CaILens 文件存储表: ${root}。${HELP}`)
  return { kind: 'directory', path: root, tables, eventFiles, fileContents, limitations: [`文件存储不持久化以下内存表，目录来源中不可用: ${MEMORY_TABLES.join(', ')}。请使用完整快照读取这些表。`] }
}

function snapshot(parsed, file) {
  if (!object(parsed)) fail('SOURCE_FORMAT', `快照必须是对象: ${file}`)
  version(parsed.version, 3, 'version', file)
  version(parsed.formatVersion, 3, 'formatVersion', file, false)
  version(parsed.schemaVersion, SNAPSHOT_SCHEMA, 'schemaVersion', file, false)
  if (!object(parsed.data)) fail('SOURCE_FORMAT', `快照 data 必须是表对象: ${file}`)
  if (parsed.exportedAt !== undefined && (typeof parsed.exportedAt !== 'string' || !Number.isFinite(Date.parse(parsed.exportedAt)))) {
    fail('SOURCE_FORMAT', `快照 exportedAt 无效: ${file}`)
  }
  if (!Object.hasOwn(parsed.data, 'events')) fail('SOURCE_FORMAT', `快照缺少必要的 events 表: ${file}`)
  const tables = {}
  const keys = Object.keys(parsed.data)
  if (keys.some(key => !TABLES.includes(key))) fail('SOURCE_FORMAT', `快照包含未知表: ${keys.filter(key => !TABLES.includes(key)).join(', ')}: ${file}`)
  for (const table of TABLES) tables[table] = rows(Object.hasOwn(parsed.data, table) ? parsed.data[table] : [], table, file)
  return { tables, ...(parsed.exportedAt !== undefined ? { exportedAt: parsed.exportedAt } : {}) }
}

function configCandidates(env) {
  if (env.CAILENS_CONFIG) return [path.resolve(env.CAILENS_CONFIG)]
  const home = env.HOME || env.USERPROFILE || os.homedir()
  const windows = env.APPDATA ? path.join(env.APPDATA, IDENTIFIER) : path.join(home, 'AppData', 'Roaming', IDENTIFIER)
  const mac = path.join(home, 'Library', 'Application Support', IDENTIFIER)
  const linux = path.join(env.XDG_DATA_HOME || path.join(home, '.local', 'share'), IDENTIFIER)
  // Native platform first, then explicit environment roots for portable CLI use.
  const roots = process.platform === 'win32' ? [windows, mac, linux] : process.platform === 'darwin' ? [mac, linux, windows] : [linux, mac, windows]
  return [...new Set(roots.map(root => path.resolve(root, 'cailens-config.json')))]
}

async function resolveSource(source, env) {
  const explicit = source ?? env.CAILENS_SOURCE
  if (explicit !== undefined && explicit !== '') {
    if (typeof explicit !== 'string') fail('SOURCE_FORMAT', 'source 必须是路径字符串')
    return path.resolve(explicit)
  }
  for (const config of configCandidates(env)) {
    const info = await checkPath(config, true)
    if (!info) continue
    if (!info.isFile()) fail('SOURCE_FORMAT', `配置不是普通文件: ${config}`)
    const parsed = json(await text(config), config)
    if (!object(parsed)) fail('SOURCE_FORMAT', `配置必须是对象: ${config}`)
    version(parsed.schemaVersion, 1, 'schemaVersion', config, false)
    if (parsed.storagePath === undefined || parsed.storagePath === '') continue
    if (typeof parsed.storagePath !== 'string') fail('SOURCE_FORMAT', `配置 storagePath 必须是字符串: ${config}`)
    return path.resolve(path.dirname(config), parsed.storagePath)
  }
  fail('SOURCE_REQUIRED', `尚未配置 CaILens 数据来源。${HELP}`)
}

/** Read-only: retains deletedAt; callers apply query-level soft-delete filtering.
 * Encrypted .cailens files use env.CAILENS_PASSPHRASE (never included in results).
 * Directory sources omit nonpersistent generic tables and explain limitations.
 */
export async function loadSource({ source, env = process.env } = {}) {
  const file = await resolveSource(source, env)
  const info = await checkPath(file)
  if (info.isDirectory()) return directory(file)
  if (!info.isFile()) fail('SOURCE_FORMAT', `数据来源不是普通文件或目录: ${file}`)
  let content = await text(file)
  const encrypted = content.trimStart().startsWith('-----BEGIN AGE ENCRYPTED FILE-----')
  if (encrypted) {
    if (!env.CAILENS_PASSPHRASE) fail('PASSPHRASE_REQUIRED', '加密 .cailens 需要设置 CAILENS_PASSPHRASE 为导出口令。')
    try {
      const { armor, Decrypter } = await import('age-encryption')
      const decrypter = new Decrypter()
      decrypter.addPassphrase(env.CAILENS_PASSPHRASE)
      content = gunzipSync(await decrypter.decrypt(armor.decode(content.trim()))).toString('utf8')
    } catch (error) {
      fail('SOURCE_DECRYPT', `解密 .cailens 失败，请核对口令及文件完整性: ${file}`, error)
    }
  }
  const parsed = json(content, file)
  if (Array.isArray(parsed)) {
    if (encrypted) fail('SOURCE_FORMAT', `加密文件内部必须是快照: ${file}`)
    return { kind: 'json-export', path: file, tables: { events: rows(parsed, 'events', file) }, limitations: ['JSON 事件导出仅包含 events，其他表不可用；请使用完整快照或文件存储目录。'] }
  }
  return { kind: encrypted || path.extname(file).toLowerCase() === '.cailens' ? 'cailens' : 'snapshot', path: file, ...snapshot(parsed, file), limitations: [] }
}
