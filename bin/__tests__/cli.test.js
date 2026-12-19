import test from 'node:test'
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { mkdtemp, readFile, writeFile, rm, stat } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { CliError, parseArgs, parseTime, execute, formatResult, errorResult } from '../cli.js'

const root = fileURLToPath(new URL('../../', import.meta.url))
const entry = join(root, 'bin', 'cailens.js')
const version = JSON.parse(await readFile(join(root, 'package.json'), 'utf8')).version
const exportedAt = '2026-11-12T00:00:00.000Z'
const from = '2026-11-02T00:00:00Z'
const to = '2026-11-03T00:00:00Z'
const ms = (value) => Date.parse(value)
const range = [`from=${from}`, `to=${to}`]
const event = (id, start, end, extra = {}) => ({ id, title: id, startTime: ms(start), endTime: ms(end), categoryId: 'blue', projectId: 'p1', ...extra })

function tables() {
  return {
    events: [
      event('overnight', '2026-11-01T23:30:00Z', '2026-11-02T00:30:00Z', { title: '中文阅读 Alpha', typedKey: 'sleep' }),
      event('morning', '2026-11-02T00:15:00Z', '2026-11-02T01:00:00Z', { title: '阅读笔记', typedData: { type: 'meal' } }),
      event('late', '2026-11-02T23:30:00Z', '2026-11-03T01:00:00Z', { categoryId: 'red', projectId: 'p2' }),
      event('before', '2026-11-01T23:00:00Z', from),
      event('after', to, '2026-11-03T01:00:00Z'),
      event('deleted', '2026-11-02T12:00:00Z', '2026-11-02T15:00:00Z', { title: '阅读 deleted', deletedAt: 1 }),
    ],
    categories: [{ id: 'blue', name: '学习' }, { id: 'red', name: '生活' }, { id: 'gone', name: '阅读 deleted', deletedAt: 1 }],
    projects: [{ id: 'p2', name: '第二项目', status: 'archived', sortOrder: 2 }, { id: 'p1', name: '阅读计划', status: 'active', sortOrder: 1 }, { id: 'gone', name: '阅读 deleted', deletedAt: 1 }],
    todos: [
      { id: 't2', title: '阅读继续', status: 'in_progress', sortOrder: 2, categoryId: 'blue', projectId: 'p1' },
      { id: 't1', title: '阅读开始', status: 'todo', sortOrder: 1, categoryId: 'blue', projectId: 'p1' },
      { id: 'done', title: '阅读完成', status: 'done', sortOrder: 0 },
      { id: 'archived', title: '阅读归档', status: 'todo', archivedAt: 1 },
      { id: 'gone', title: '阅读 deleted', status: 'todo', deletedAt: 1 },
    ],
    settings: [{ id: 'settings', secret: '阅读 secret' }],
    profile: [{ id: 'profile', name: '阅读 private' }],
    weeklyEstimates: [], inspirations: [], outfitLogs: [], todoLists: [], chroniclePhases: [], chronicleTasks: [], hygieneLogs: [],
  }
}

function source(data = tables()) {
  return { kind: 'snapshot', path: '/fixture/read-only.json', exportedAt, tables: data }
}

async function run(args, data = tables()) {
  return execute(parseArgs(args), { version, load: async () => source(data) })
}

async function fixture(t) {
  const dir = await mkdtemp(join(tmpdir(), 'cailens-cli-test-'))
  t.after(() => rm(dir, { recursive: true, force: true }))
  const path = join(dir, 'snapshot with spaces.json')
  const content = JSON.stringify({ version: 3, formatVersion: 3, schemaVersion: 32, exportedAt, data: tables() })
  await writeFile(path, content)
  return { dir, path, content }
}

function processCli(args, dir, env = {}) {
  const result = spawnSync(process.execPath, [entry, ...args], {
    cwd: dir, encoding: 'utf8', timeout: 15000, shell: false,
    env: { ...process.env, CAILENS_SOURCE: '', CAILENS_CONFIG: join(dir, 'missing-config.json'), CAILENS_PASSPHRASE: '', TZ: 'UTC', ...env },
  })
  assert.ifError(result.error)
  assert.equal(result.signal, null)
  return result
}

function success(result) {
  assert.equal(result.status, 0, result.stderr)
  assert.equal(result.stderr, '')
  const output = JSON.parse(result.stdout)
  assert.equal(output.ok, true)
  assert.ok(result.stdout.endsWith('\n'))
  return output
}

function failure(result, exitCode, code) {
  assert.equal(result.status, exitCode, result.stderr)
  assert.equal(result.stdout, '')
  const output = JSON.parse(result.stderr)
  assert.equal(output.ok, false)
  assert.equal(output.error.code, code)
  assert.equal(typeof output.error.message, 'string')
  assert.ok(output.error.message.length > 0)
  return output
}

test('help and version execute without loading any source', async () => {
  for (const args of [[], ['help'], ['-h'], ['--help'], ['version'], ['-v'], ['--version'], ['events', '--help'], ['help', 'open']]) {
    let loads = 0
    const result = await execute(parseArgs(args), { version, load: async () => { loads++; throw new Error('must not read data') } })
    assert.equal(loads, 0)
    assert.equal(result.ok, true)
    assert.equal(result.data.version, version)
  }
  const help = await run(['help', 'events'])
  assert.equal(help.data.name, 'events')
  assert.ok(help.data.options.from)
  assert.ok(help.data.options.fields)
})

test('key=value, --key value and --key=value normalize to the same request', () => {
  const expected = parseArgs(['events', ...range, 'limit=2', 'offset=1', 'fields=id,title', 'query=中文=阅读', 'format=json'])
  assert.deepEqual(parseArgs(['events', '--from', from, '--to', to, '--limit', '2', '--offset', '1', '--fields', 'id,title', '--query', '中文=阅读', '--json']), expected)
  assert.deepEqual(parseArgs(['events', `--from=${from}`, `--to=${to}`, '--limit=2', '--offset=1', '--fields=id,title', '--query=中文=阅读', '--format=json']), expected)
})

for (const args of [
  ['unknown'], ['events', 'positional'], ['events', '--limit'], ['events', 'unknown=x'], ['events', 'query='],
  ['events', 'limit=0'], ['events', 'limit=1001'], ['events', 'limit=1.5'], ['events', 'limit=1e2'],
  ['events', 'offset=-1'], ['events', 'offset=9007199254740992'], ['events', 'limit=1', '--limit', '2'],
  ['events', 'fields=id,'], ['events', 'fields=typedData.type'], ['events', 'format=xml'], ['events', '--json', 'format=json'],
  ['events', 'type=work'], ['stats', 'group=day'], ['projects', 'status=done'], ['todos', 'status=active'],
  ['event'], ['read'], ['search'], ['help', 'missing'],
  ['events', 'from=2026-02-30'], ['events', 'from=2026-11-02T00:00:00'],
  ['events', `from=${to}`, `to=${from}`], ['events', `from=${from}`, `to=${from}`],
]) {
  test(`invalid arguments are rejected: ${JSON.stringify(args)}`, () => {
    assert.throws(() => parseArgs(args), (error) => error instanceof CliError && error.code === 'INVALID_ARGUMENT')
  })
}

test('time parsing accepts local dates, UTC milliseconds and explicit ISO offsets', () => {
  assert.equal(parseTime('2026-11-02'), new Date(2026, 10, 2).getTime())
  assert.equal(parseTime(String(ms(from))), ms(from))
  assert.equal(parseTime('2026-11-02T08:00:00+08:00'), ms(from))
  assert.equal(parseTime('2024-02-29'), new Date(2024, 1, 29).getTime())
})

test('execute injects load with only the requested source and preserves source metadata', async () => {
  const calls = []
  const result = await execute(parseArgs(['status', 'source=fixture.json']), { load: async (options) => { calls.push(options); return source() } })
  assert.deepEqual(calls, [{ source: 'fixture.json' }])
  assert.deepEqual(result.source, { kind: 'snapshot', path: '/fixture/read-only.json', exportedAt, limitations: [] })
  assert.equal(result.data.counts.events, 5)
  assert.equal(result.data.counts.todos, 4)
  assert.equal(result.data.readOnly, true)
  const list = await run(['tables'])
  assert.deepEqual(list.data.find((row) => row.name === 'categories'), { name: 'categories', count: 2 })
})

test('events query includes cross-day overlaps and excludes half-open endpoints and soft deletes', async () => {
  const result = await run(['events', ...range])
  assert.deepEqual(result.data.items.map((row) => row.id), ['late', 'morning', 'overnight'])
  assert.equal(result.data.total, 3)
  assert.deepEqual(result.data.period, { from: ms(from), to: ms(to) })
  assert.equal((await run(['events', ...range, 'type=sleep'])).data.items[0].id, 'overnight')
  assert.equal((await run(['events', ...range, 'type=meal'])).data.items[0].id, 'morning')
  assert.deepEqual((await run(['events', ...range, 'category=blue', 'project=p1'])).data.items.map((row) => row.id), ['morning', 'overnight'])
})

test('stats clips each event to the requested day and shares concurrent minutes equally', async () => {
  const result = await run(['stats', ...range])
  assert.equal(result.data.eventCount, 3)
  assert.equal(result.data.durationMs, 5400000)
  assert.equal(result.data.minutes, 90)
  assert.equal(result.data.overlapPolicy, 'split-equally')
  assert.deepEqual(result.data.groups, [
    { id: 'blue', name: '学习', eventCount: 2, durationMs: 3600000, minutes: 60 },
    { id: 'red', name: '生活', eventCount: 1, durationMs: 1800000, minutes: 30 },
  ])
  const project = await run(['stats', ...range, 'group=project', 'project=p1'])
  assert.equal(project.data.minutes, 60)
  assert.equal(project.data.groups[0].name, '阅读计划')
  const empty = await run(['stats', ...range, 'query=不存在'])
  assert.equal(empty.data.minutes, 0)
  assert.deepEqual(empty.data.groups, [])
})

test('two parallel events from 22:00 until midnight split evenly before filters', async () => {
  const data = tables()
  const start = '2026-11-02T22:00:00Z'
  data.events = [event('A', start, to), event('B', start, to, { categoryId: 'red', projectId: 'p2' })]
  const stats = (await run(['stats', ...range], data)).data
  assert.equal(stats.minutes, 120)
  assert.deepEqual(stats.groups.map(g => g.minutes), [60, 60])
  const context = (await run(['context', ...range, 'project=p1'], data)).data
  assert.equal(context.summary.minutes, 60)
  assert.equal(context.events.total, 1)
  assert.equal(context.events.items[0].startTime, ms(start))
  assert.equal(context.events.items[0].endTime, ms(to))
})

test('pagination reports full totals, bounded pages, exhaustion and selected fields', async () => {
  const first = await run(['events', ...range, 'limit=1', 'fields=id,title,missing'])
  assert.deepEqual(first.data.items, [{ id: 'late', title: 'late' }])
  assert.equal(first.data.total, 3)
  assert.equal(first.data.offset, 0)
  assert.equal(first.data.limit, 1)
  assert.equal(first.data.nextOffset, 1)
  const last = await run(['events', ...range, 'limit=2', 'offset=2'])
  assert.deepEqual(last.data.items.map((row) => row.id), ['overnight'])
  assert.equal(last.data.nextOffset, null)
  const past = await run(['events', ...range, 'offset=99'])
  assert.deepEqual(past.data.items, [])
  assert.equal(past.data.total, 3)
  assert.equal(past.data.nextOffset, null)
})

test('Chinese and case-insensitive search projects fields and excludes deleted/private tables by default', async () => {
  const result = await run(['search', 'query=阅读', 'fields=table,id,title'])
  assert.equal(result.data.total, 7)
  assert.ok(result.data.items.some((row) => row.id === 'overnight' && row.table === 'events'))
  assert.ok(result.data.items.every((row) => !['gone', 'deleted', 'settings', 'profile'].includes(row.id)))
  assert.ok(result.data.items.every((row) => Object.keys(row).every((key) => ['table', 'id', 'title'].includes(key))))
  assert.deepEqual((await run(['search', 'query=ALPHA'])).data.items.map((row) => row.id), ['overnight'])
  assert.equal((await run(['search', 'query=阅读', 'table=settings'])).data.total, 1)
  assert.equal((await run(['search', 'query=阅读', 'table=profile'])).data.total, 1)
  assert.equal((await run(['search', 'query=[.*]'])).data.total, 0)
})

test('read and event expose active records only and report missing records/tables', async () => {
  assert.equal((await run(['event', 'id=overnight'])).data.title, '中文阅读 Alpha')
  assert.equal((await run(['read', 'table=projects', 'id=p1'])).data.name, '阅读计划')
  assert.deepEqual((await run(['read', 'table=categories', 'fields=id'])).data.items, [{ id: 'blue' }, { id: 'red' }])
  for (const args of [['event', 'id=deleted'], ['event', 'id=missing'], ['read', 'table=projects', 'id=gone']]) {
    await assert.rejects(run(args), { code: 'NOT_FOUND' })
  }
  await assert.rejects(run(['read', 'table=missing']), { code: 'TABLE_NOT_FOUND' })
})

test('projects, categories and todos filter active rows and preserve sort order', async () => {
  assert.deepEqual((await run(['projects'])).data.items.map((row) => row.id), ['p1', 'p2'])
  assert.deepEqual((await run(['projects', 'status=archived'])).data.items.map((row) => row.id), ['p2'])
  assert.deepEqual((await run(['categories', 'query=学习'])).data.items.map((row) => row.id), ['blue'])
  assert.deepEqual((await run(['todos', 'status=in_progress', 'project=p1', 'category=blue'])).data.items.map((row) => row.id), ['t2'])
})

test('context retains full clipped summary while independently paginating events and open todos', async () => {
  const result = await run(['context', ...range, 'limit=1', 'offset=1'])
  assert.equal(result.data.summary.minutes, 90)
  assert.equal(result.data.summary.eventCount, 3)
  assert.deepEqual(result.data.events.items.map((row) => row.id), ['morning'])
  assert.equal(result.data.events.total, 3)
  assert.equal(result.data.events.nextOffset, 2)
  assert.deepEqual(result.data.openTodos.items.map((row) => row.id), ['t2'])
  assert.equal(result.data.openTodos.total, 2)
  assert.equal(result.data.openTodos.nextOffset, null)
  assert.deepEqual(result.data.categories.map((row) => row.id), ['blue', 'red'])
})

test('queries leave injected source records byte-for-byte unchanged', async () => {
  const data = tables()
  const before = JSON.stringify(data)
  for (const args of [['events', ...range], ['stats', ...range], ['context', ...range], ['search', 'query=阅读'], ['projects'], ['read', 'table=todos']]) {
    await run(args, data)
  }
  assert.equal(JSON.stringify(data), before)
})

test('invalid event data is rejected and loader failures retain their source code', async () => {
  const data = tables()
  data.events.push({ id: 'bad', startTime: 2, endTime: 1 })
  await assert.rejects(run(['events'], data), { code: 'INVALID_DATA' })
  const failure = Object.assign(new Error('source unavailable'), { code: 'SOURCE_NOT_FOUND' })
  await assert.rejects(execute(parseArgs(['status']), { load: async () => { throw failure } }), (error) => error === failure)
})

test('format and error envelopes are machine readable with a trailing newline', () => {
  const result = { ok: true, command: 'version', data: { version } }
  for (const format of ['json', 'text']) {
    assert.deepEqual(JSON.parse(formatResult(result, format)), result)
    assert.ok(formatResult(result, format).endsWith('\n'))
  }
  for (const [code, exitCode] of [['INVALID_ARGUMENT', 2], ['NOT_FOUND', 4], ['TABLE_NOT_FOUND', 4], ['SOURCE_JSON', 3], ['INVALID_DATA', 3], ['INTERNAL_ERROR', 1]]) {
    const error = errorResult(new CliError(code, 'fixture failure'))
    assert.equal(error.exitCode, exitCode)
    assert.deepEqual(JSON.parse(error.text), { ok: false, error: { code, message: 'fixture failure' } })
  }
  assert.equal(errorResult(new Error('unexpected')).exitCode, 1)
})

test('process help/version never depend on missing data/config and print only success JSON to stdout', async (t) => {
  const { dir } = await fixture(t)
  for (const args of [['help'], ['--help'], ['events', '--help'], ['version'], ['--version']]) {
    const result = success(processCli(args, dir, { CAILENS_SOURCE: join(dir, 'missing-source.json') }))
    assert.equal(result.data.version, version)
  }
})

test('process reads temporary v3 snapshots with both option syntaxes and clips cross-day stats', async (t) => {
  const { dir, path } = await fixture(t)
  const one = success(processCli(['events', `source=${path}`, ...range, 'query=阅读', 'fields=id,title', 'limit=1'], dir))
  const two = success(processCli(['events', '--source', path, '--from', from, '--to', to, '--query', '阅读', '--fields', 'id,title', '--limit', '1'], dir))
  assert.deepEqual(two, one)
  assert.deepEqual(one.data.items, [{ id: 'morning', title: '阅读笔记' }])
  assert.equal(one.data.total, 2)
  assert.equal(one.source.path, resolve(path))
  assert.equal(one.source.exportedAt, exportedAt)
  const stats = success(processCli(['stats', ...range], dir, { CAILENS_SOURCE: path }))
  assert.equal(stats.data.minutes, 90)
  const context = success(processCli(['context', `source=${path}`, ...range, 'limit=1'], dir))
  assert.equal(context.data.openTodos.total, 2)
  assert.equal(context.data.summary.minutes, 90)
})

test('process distinguishes argument, missing record/table, and source failures using exit codes and stderr', async (t) => {
  const { dir, path } = await fixture(t)
  failure(processCli(['unknown'], dir), 2, 'INVALID_ARGUMENT')
  failure(processCli(['events', 'limit=0', `source=${path}`], dir), 2, 'INVALID_ARGUMENT')
  failure(processCli(['event', 'id=deleted', `source=${path}`], dir), 4, 'NOT_FOUND')
  failure(processCli(['read', 'table=missing', `source=${path}`], dir), 4, 'TABLE_NOT_FOUND')
  failure(processCli(['status', `source=${join(dir, 'missing.json')}`], dir), 3, 'SOURCE_NOT_FOUND')
  failure(processCli(['status'], dir), 3, 'SOURCE_REQUIRED')
  const broken = join(dir, 'broken.json')
  await writeFile(broken, '{bad json')
  failure(processCli(['status', `source=${broken}`], dir), 3, 'SOURCE_JSON')
  const future = join(dir, 'future.json')
  await writeFile(future, JSON.stringify({ version: 999, data: {} }))
  failure(processCli(['status', `source=${future}`], dir), 3, 'SOURCE_VERSION')
})

test('encrypted source without passphrase is a source failure (exit 3)', async (t) => {
  const { dir } = await fixture(t)
  const path = join(dir, 'encrypted.cailens')
  await writeFile(path, '-----BEGIN AGE ENCRYPTED FILE-----\nfixture\n-----END AGE ENCRYPTED FILE-----')
  failure(processCli(['status', `source=${path}`], dir), 3, 'PASSPHRASE_REQUIRED')
})

test('process treats shell syntax as literal arguments and never modifies the snapshot', async (t) => {
  const { dir, path, content } = await fixture(t)
  const marker = join(dir, 'SHELL_EXECUTED')
  const malicious = `阅读; echo injected > "${marker}" & $(echo injected) | cat`
  const before = await stat(path)
  const result = success(processCli(['search', '--source', path, '--query', malicious], dir))
  assert.equal(result.data.total, 0)
  await assert.rejects(stat(marker), { code: 'ENOENT' })
  const badSource = `${path}; echo injected > "${marker}"`
  const missing = processCli(['status', '--source', badSource], dir)
  assert.equal(missing.status, 3)
  assert.equal(missing.stdout, '')
  await assert.rejects(stat(marker), { code: 'ENOENT' })
  for (const command of ['status', 'tables', 'events', 'stats', 'context', 'projects', 'categories', 'todos']) {
    success(processCli([command, `source=${path}`], dir))
  }
  assert.equal(await readFile(path, 'utf8'), content)
  const after = await stat(path)
  assert.equal(after.size, before.size)
  assert.equal(after.mtimeMs, before.mtimeMs)
})
