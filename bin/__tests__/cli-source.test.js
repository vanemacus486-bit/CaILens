import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtemp, mkdir, writeFile, rm, readFile, symlink } from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { gzipSync } from 'node:zlib'
import { loadSource, SourceError } from '../cli-source.js'

const event = { id: 'event-1', title: '阅读', startTime: 1735689600000, endTime: 1735693200000, categoryId: 'blue', deletedAt: 123 }
const pack = (type, data, extra = {}) => ({ schemaVersion: 1, type, data, ...extra })
const backup = (extra = {}) => ({ version: 3, formatVersion: 3, schemaVersion: 32, exportedAt: '2026-11-12T00:00:00.000Z', data: { events: [event] }, ...extra })
async function fixture(t) {
  const root = await mkdtemp(path.join(os.tmpdir(), 'cailens source spaces '))
  t.after(() => rm(root, { recursive: true, force: true }))
  async function put(name, value) {
    const file = path.join(root, name)
    await mkdir(path.dirname(file), { recursive: true })
    await writeFile(file, typeof value === 'string' ? value : JSON.stringify(value))
    return file
  }
  return { root, put }
}
const code = expected => error => error instanceof SourceError && error.code === expected

test('reads actual filesystem wrappers and all persisted tables; does not change bytes', async t => {
  const { root, put } = await fixture(t)
  const file = await put('events/2025/01/2025-01-01-001.json', pack('event', event))
  await put('estimates/2025-W01.json', pack('estimates', [{ id: 'estimate-1', weekStart: 123, categoryId: 'blue' }], { weekStart: 123 }))
  for (const table of ['categories', 'projects', 'todos', 'todoLists']) await put(`${table}.json`, pack(table, [{ id: `${table}-1` }]))
  for (const table of ['settings', 'profile']) await put(`${table}.json`, pack(table, { id: 'default' }))
  await put('unrelated/broken.json', 'bad json')
  await put('inspirations.json', 'bad json')
  const before = await readFile(file, 'utf8')
  const result = await loadSource({ source: root, env: {} })
  assert.equal(result.kind, 'directory')
  assert.equal(result.path, root)
  assert.deepEqual(result.tables.events, [event])
  assert.equal(result.tables.weeklyEstimates[0].id, 'estimate-1')
  assert.equal(result.tables.settings[0].id, 'default')
  assert.equal(Object.keys(result.tables).length, 8)
  assert.equal(Object.hasOwn(result.tables, 'inspirations'), false)
  assert.match(result.limitations[0], /不持久化/)
  assert.equal(await readFile(file, 'utf8'), before)
})

test('optional persisted tables are empty and tombstones are retained', async t => {
  const { root, put } = await fixture(t)
  await put('categories.json', pack('categories', []))
  const result = await loadSource({ source: root, env: {} })
  assert.deepEqual(result.tables.events, [])
  assert.deepEqual(result.tables.profile, [])
})

test('rejects arbitrary empty directories, including empty events folders', async t => {
  const { root } = await fixture(t)
  await mkdir(path.join(root, 'events'))
  await assert.rejects(loadSource({ source: root, env: {} }), code('SOURCE_FORMAT'))
})

for (const version of [1, 2, 3]) test(`reads snapshot version ${version}`, async t => {
  const { put } = await fixture(t)
  const file = await put('backup with spaces.json', backup({ version, formatVersion: version }))
  const result = await loadSource({ source: file, env: {} })
  assert.equal(result.kind, 'snapshot')
  assert.equal(result.exportedAt, '2026-11-12T00:00:00.000Z')
  assert.deepEqual(result.tables.events, [event])
  assert.deepEqual(result.tables.todos, [])
})

test('reads the actual JSON event-array export', async t => {
  const { put } = await fixture(t)
  const file = await put('cailens-export.json', [event])
  const result = await loadSource({ source: file, env: {} })
  assert.equal(result.kind, 'json-export')
  assert.deepEqual(result.tables, { events: [event] })
  assert.equal(result.limitations.length, 1)
})

test('explicit source precedes environment source and config', async t => {
  const { put } = await fixture(t)
  const file = await put('explicit.json', [event])
  const result = await loadSource({ source: file, env: { CAILENS_SOURCE: 'missing', CAILENS_CONFIG: 'missing' } })
  assert.equal(result.path, file)
  assert.equal((await loadSource({ env: { CAILENS_SOURCE: file } })).path, file)
})

test('discovers configured storage with explicit config and relative path', async t => {
  const { root, put } = await fixture(t)
  await put('my data/categories.json', pack('categories', []))
  const config = await put('cailens-config.json', { schemaVersion: 1, storagePath: 'my data' })
  assert.equal((await loadSource({ env: { CAILENS_CONFIG: config } })).path, path.join(root, 'my data'))
})

for (const platform of ['windows', 'mac', 'linux', 'xdg']) test(`auto-discovers ${platform} appDataDir by identifier`, async t => {
  const { root, put } = await fixture(t)
  await put('data/settings.json', pack('settings', { id: 'default' }))
  const env = { HOME: root, USERPROFILE: root, APPDATA: path.join(root, 'roaming'), XDG_DATA_HOME: path.join(root, 'xdg') }
  const config = { windows: 'roaming/com.cailens.app/cailens-config.json', mac: 'Library/Application Support/com.cailens.app/cailens-config.json', linux: '.local/share/com.cailens.app/cailens-config.json', xdg: 'xdg/com.cailens.app/cailens-config.json' }[platform]
  if (platform === 'linux') delete env.XDG_DATA_HOME
  await put(config, { storagePath: path.join(root, 'data'), schemaVersion: 1 })
  assert.equal((await loadSource({ env })).path, path.join(root, 'data'))
})

test('missing source yields actionable SOURCE_REQUIRED', async t => {
  const { root } = await fixture(t)
  await assert.rejects(loadSource({ env: { HOME: root, USERPROFILE: root, APPDATA: path.join(root, 'none') } }), error => {
    assert.equal(error.code, 'SOURCE_REQUIRED')
    assert.match(error.message, /--source/)
    assert.match(error.message, /CAILENS_SOURCE/)
    return true
  })
})

for (const [label, payload, expected] of [
  ['future version', backup({ version: 4 }), 'SOURCE_VERSION'],
  ['future format', backup({ formatVersion: 4 }), 'SOURCE_VERSION'],
  ['future schema', backup({ schemaVersion: 33 }), 'SOURCE_VERSION'],
  ['bad version', backup({ version: '3' }), 'SOURCE_FORMAT'],
  ['bad data', backup({ data: [] }), 'SOURCE_FORMAT'],
  ['missing events table', backup({ data: {} }), 'SOURCE_FORMAT'],
  ['todos-only incomplete snapshot', backup({ data: { todos: [] } }), 'SOURCE_FORMAT'],
  ['bad table', backup({ data: { events: {} } }), 'SOURCE_FORMAT'],
  ['null table', backup({ data: { events: null } }), 'SOURCE_FORMAT'],
  ['missing event timestamps', backup({ data: { events: [{ id: 'bad-event' }] } }), 'SOURCE_FORMAT'],
  ['overflow event timestamps', backup({ data: { events: [{ ...event, startTime: -1e308, endTime: 1e308 }] } }), 'SOURCE_FORMAT'],
  ['reversed event timestamps', backup({ data: { events: [{ ...event, startTime: 2, endTime: 1 }] } }), 'SOURCE_FORMAT'],
  ['missing estimate week', backup({ data: { weeklyEstimates: [{ id: 'bad-estimate' }] } }), 'SOURCE_FORMAT'],
  ['unknown table', backup({ data: { mystery: [] } }), 'SOURCE_FORMAT'],
  ['invalid row', backup({ data: { events: [{}] } }), 'SOURCE_FORMAT'],
  ['duplicate row', backup({ data: { events: [event, event] } }), 'SOURCE_DUPLICATE_ID'],
  ['wrong wrapper', pack('events', [event]), 'SOURCE_FORMAT'],
  ['corrupt json', '{invalid', 'SOURCE_JSON'],
]) test(`rejects ${label}`, async t => {
  const { put } = await fixture(t)
  const file = await put('bad.json', payload)
  await assert.rejects(loadSource({ source: file, env: {} }), code(expected))
})

test('rejects broken file wrappers rather than skipping files', async t => {
  const { root, put } = await fixture(t)
  const file = await put('events/one.json', pack('event', event))
  await put('events/two.json', '{bad')
  await assert.rejects(loadSource({ source: root, env: {} }), code('SOURCE_JSON'))
  await writeFile(path.join(root, 'events/two.json'), JSON.stringify(pack('event', event)))
  await assert.rejects(loadSource({ source: root, env: {} }), code('SOURCE_DUPLICATE_ID'))
  await writeFile(file, JSON.stringify(pack('event', event, { schemaVersion: 2 })))
  await assert.rejects(loadSource({ source: root, env: {} }), code('SOURCE_VERSION'))
})

test('estimates are grouped arrays, not weeklyEstimate wrappers', async t => {
  const { root, put } = await fixture(t)
  await put('estimates/one.json', pack('weeklyEstimate', { id: 'one' }))
  await assert.rejects(loadSource({ source: root, env: {} }), code('SOURCE_FORMAT'))
})

test('rejects invalid config and missing source paths', async t => {
  const { root, put } = await fixture(t)
  const config = await put('config.json', '{bad')
  await assert.rejects(loadSource({ env: { CAILENS_CONFIG: config } }), code('SOURCE_JSON'))
  await assert.rejects(loadSource({ source: path.join(root, 'missing'), env: {} }), code('SOURCE_NOT_FOUND'))
})

test('ignores linked subdirectories and rejects linked source paths', async t => {
  const { root, put } = await fixture(t)
  await put('data/categories.json', pack('categories', []))
  await put('external/poison.json', '{bad')
  await mkdir(path.join(root, 'data/events'), { recursive: true })
  await symlink(path.join(root, 'external'), path.join(root, 'data/events/link'), process.platform === 'win32' ? 'junction' : 'dir')
  await symlink(path.join(root, 'data'), path.join(root, 'linked-data'), process.platform === 'win32' ? 'junction' : 'dir')
  assert.deepEqual((await loadSource({ source: path.join(root, 'data'), env: {} })).tables.events, [])
  await assert.rejects(loadSource({ source: path.join(root, 'linked-data'), env: {} }), code('SOURCE_SYMLINK'))
  await assert.rejects(loadSource({ source: path.join(root, 'linked-data/categories.json'), env: {} }), code('SOURCE_SYMLINK'))
})

test('decrypts genuine age armored gzip .cailens with existing dependency', async t => {
  const { put } = await fixture(t)
  const { armor, Encrypter } = await import('age-encryption')
  const enc = new Encrypter()
  enc.setPassphrase('test-secret')
  const armored = armor.encode(await enc.encrypt(gzipSync(JSON.stringify(backup()))))
  const file = await put('encrypted backup.cailens', armored)
  await assert.rejects(loadSource({ source: file, env: {} }), code('PASSPHRASE_REQUIRED'))
  await assert.rejects(loadSource({ source: file, env: { CAILENS_PASSPHRASE: 'wrong' } }), code('SOURCE_DECRYPT'))
  const result = await loadSource({ source: file, env: { CAILENS_PASSPHRASE: 'test-secret' } })
  assert.equal(result.kind, 'cailens')
  assert.deepEqual(result.tables.events, [event])
  assert.equal(JSON.stringify(result).includes('test-secret'), false)
})
