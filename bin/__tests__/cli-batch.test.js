import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtemp, mkdir, readFile, writeFile, readdir, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { spawnSync } from 'node:child_process'

const entry = fileURLToPath(new URL('../cailens.js', import.meta.url))
const start = '2026-11-14T10:00:00+08:00'
const end = '2026-11-14T11:00:00+08:00'
const operation = (command, options, as) => ({ command, ...(as === undefined ? {} : { as }), options })
const plan = operations => ({ version: 1, operations })
const project = (options = {}, as) => operation('project-create', { name: '阅读', category: 'accent', ...options }, as)
const todo = (options = {}, as) => operation('todo-create', { title: '读书', ...options }, as)
const event = (options = {}, as) => operation('event-create', { title: '阅读记录', start, end, ...options }, as)

async function fixture(t) {
  const root = await mkdtemp(join(tmpdir(), 'cailens-cli-batch-'))
  t.after(() => rm(root, { recursive: true, force: true }))
  const dir = join(root, 'data')
  await mkdir(dir)
  await writeFile(join(dir, 'categories.json'), JSON.stringify({ schemaVersion: 1, type: 'categories', data: [{ id: 'stone', name: '生活' }] }))
  return { root, dir }
}

function cli(dir, args, { input, expected = 0, nodeArgs = [], env = {} } = {}) {
  const result = spawnSync(process.execPath, [...nodeArgs, entry, ...args, `source=${dir}`], {
    encoding: 'utf8', input, timeout: 30000, shell: false, env: { ...process.env, ...env },
  })
  assert.ifError(result.error)
  assert.equal(result.status, expected, `stdout: ${result.stdout}\nstderr: ${result.stderr}`)
  assert.equal(expected ? result.stdout : result.stderr, '')
  const envelope = JSON.parse(expected ? result.stderr : result.stdout)
  assert.equal(envelope.ok, expected === 0)
  return envelope
}

function stdinBatch(dir, value, options = {}) {
  return cli(dir, ['batch', 'file=-', ...(options.dryRun ? ['dry-run=true'] : [])], {
    ...options, input: typeof value === 'string' ? value : JSON.stringify(value),
  })
}

async function fileBatch(root, dir, value, options = {}) {
  const file = join(root, '执行 计划.json')
  await writeFile(file, typeof value === 'string' ? value : JSON.stringify(value), 'utf8')
  return cli(dir, ['batch', `file=${file}`, ...(options.dryRun ? ['dry-run=true'] : [])], options)
}

async function contents(dir, prefix = '') {
  const result = {}
  for (const item of await readdir(dir, { withFileTypes: true })) {
    const relative = prefix + item.name
    if (item.isDirectory()) {
      result[relative + '/'] = 'directory'
      Object.assign(result, await contents(join(dir, item.name), relative + '/'))
    } else result[relative] = (await readFile(join(dir, item.name))).toString('base64')
  }
  return result
}

function assertBatch(result, operations, dryRun = false) {
  assert.equal(result.command, 'batch')
  assert.equal(result.data.dryRun, dryRun)
  assert.equal(result.data.total, operations.length)
  assert.equal(result.data.applied, dryRun ? 0 : operations.length)
  assert.equal(result.data.atomic, false)
  assert.equal(result.data.results.length, operations.length)
  for (const [index, item] of result.data.results.entries()) {
    assert.equal(item.index, index)
    if (operations[index].as === undefined) assert.equal(Object.hasOwn(item, 'as'), false)
    else assert.equal(item.as, operations[index].as)
    assert.equal(item.result.ok, true)
    assert.equal(item.result.command, operations[index].command)
    assert.equal(item.result.data.persisted, !dryRun)
    assert.equal(item.result.data.dryRun, dryRun)
  }
  return result.data.results.map(item => item.result.data)
}

function assertPreflight(result, failedIndex, code = 'INVALID_ARGUMENT') {
  assert.equal(result.error.code, code)
  assert.equal(result.error.details.phase, 'preflight')
  assert.equal(result.error.details.failedIndex, failedIndex)
  assert.equal(result.error.details.applied, 0)
}

function linkedOperations() {
  return [
    project({}, 'Project_1'),
    operation('todo-list-create', { name: '阅读清单' }, 'list-1'),
    todo({ project: '$Project_1', list: '$list-1', title: '读书 $Project_1', description: '$missing 预算 $5' }, 'task'),
    operation('todo-update', { id: '$task', title: '读完第一章', description: '字面 $task 与 $missing' }),
    event({ project: '$Project_1', description: '关联项目，保留 $missing' }, 'reading'),
    operation('event-update', { id: '$reading', title: '完成阅读' }),
  ]
}

test('batch reads a UTF-8 plan file and resolves generated project/list/todo/event IDs', async t => {
  const { root, dir } = await fixture(t)
  const operations = linkedOperations()
  const data = assertBatch(await fileBatch(root, dir, plan(operations)), operations)
  const p = data[0].project
  const list = data[1].todoList
  const task = data[2].todo
  const reading = data[4].event
  for (const record of [p, list, task, reading]) assert.equal(typeof record.id, 'string')
  assert.equal(task.projectId, p.id)
  assert.equal(task.listId, list.id)
  assert.equal(task.title, '读书 $Project_1')
  assert.equal(task.description, '$missing 预算 $5')
  assert.equal(data[3].todo.id, task.id)
  assert.equal(data[3].todo.description, '字面 $task 与 $missing')
  assert.equal(reading.projectId, p.id)
  assert.equal(reading.description, '关联项目，保留 $missing')
  assert.equal(data[5].event.id, reading.id)
  assert.equal(cli(dir, ['project', `id=${p.id}`]).data.name, '阅读')
  assert.equal(cli(dir, ['todo-list', `id=${list.id}`]).data.name, '阅读清单')
  assert.equal(cli(dir, ['todo', `id=${task.id}`]).data.title, '读完第一章')
  assert.equal(cli(dir, ['event', `id=${reading.id}`]).data.title, '完成阅读')
})

test('batch consumes actual UTF-8 stdin and preserves stable IDs', async t => {
  const { dir } = await fixture(t)
  const operations = [project({ id: 'stable-project', name: '中文项目 📚' }, 'p'), todo({ id: 'stable-task', title: '读书与记录 📖', project: '$p' })]
  const data = assertBatch(stdinBatch(dir, plan(operations)), operations)
  assert.equal(data[0].project.id, 'stable-project')
  assert.equal(data[1].todo.id, 'stable-task')
  assert.equal(cli(dir, ['todo', 'id=stable-task']).data.projectId, 'stable-project')
  assert.equal(cli(dir, ['project', 'id=stable-project']).data.name, '中文项目 📚')
})

test('all twenty existing mutation commands work against prior simulated steps', async t => {
  const { dir } = await fixture(t)
  const operations = [
    project({}, 'p'),
    operation('project-update', { id: '$p', name: '更新项目' }),
    operation('project-archive', { id: '$p' }),
    operation('project-unarchive', { id: '$p' }),
    operation('todo-list-create', { name: '清单' }, 'l'),
    operation('todo-list-update', { id: '$l', name: '更新清单' }),
    todo({ project: '$p', list: '$l' }, 't'),
    operation('todo-update', { id: '$t', status: 'done' }),
    operation('todo-archive', { id: '$t' }),
    operation('todo-unarchive', { id: '$t' }),
    event({ project: '$p' }, 'e'),
    operation('event-update', { id: '$e', title: '更新记录' }),
    operation('event-delete', { id: '$e' }),
    operation('event-restore', { id: '$e' }),
    operation('todo-delete', { id: '$t' }),
    operation('todo-list-delete', { id: '$l' }),
    operation('todo-list-restore', { id: '$l' }),
    operation('todo-restore', { id: '$t' }),
    operation('project-delete', { id: '$p' }),
    operation('project-restore', { id: '$p' }),
  ]
  assert.equal(new Set(operations.map(item => item.command)).size, 20)
  const data = assertBatch(stdinBatch(dir, plan(operations)), operations)
  assert.equal(cli(dir, ['project', `id=${data[0].project.id}`]).data.name, '更新项目')
  assert.equal(cli(dir, ['todo-list', `id=${data[4].todoList.id}`]).data.name, '更新清单')
  assert.equal(cli(dir, ['todo', `id=${data[6].todo.id}`]).data.status, 'done')
  assert.equal(cli(dir, ['event', `id=${data[10].event.id}`]).data.title, '更新记录')
})

for (const transport of ['stdin', 'file']) {
  test(`top-level dry-run simulates every linked step without writes via ${transport}`, async t => {
    const { root, dir } = await fixture(t)
    const before = await contents(dir)
    const operations = linkedOperations()
    const value = plan(operations)
    const preview = transport === 'stdin'
      ? stdinBatch(dir, value, { dryRun: true })
      : await fileBatch(root, dir, value, { dryRun: true })
    const data = assertBatch(preview, operations, true)
    assert.equal(data[2].todo.projectId, data[0].project.id)
    assert.equal(data[2].todo.listId, data[1].todoList.id)
    assert.equal(data[3].todo.id, data[2].todo.id)
    assert.equal(data[4].event.projectId, data[0].project.id)
    assert.equal(data[5].event.id, data[4].event.id)
    assert.deepEqual(await contents(dir), before)
  })
}

for (const failure of [
  { name: 'domain validation', operation: todo({ project: 'missing-project' }), code: 'INVALID_ARGUMENT', exit: 2 },
  { name: 'missing record', operation: operation('event-delete', { id: 'missing-event' }), code: 'NOT_FOUND', exit: 4 },
  { name: 'simulated tombstone', operation: operation('project-update', { id: '$p', name: '已删除' }), deleted: true, code: 'WRITE_CONFLICT', exit: 5 },
]) {
  test(`complete preflight preserves original ${failure.name} error and writes nothing`, async t => {
    const { dir } = await fixture(t)
    const before = await contents(dir)
    const operations = [project({}, 'p'), todo({ project: '$p' }), event({ project: '$p' })]
    if (failure.deleted) operations.push(operation('project-delete', { id: '$p' }))
    operations.push(failure.operation)
    assertPreflight(stdinBatch(dir, plan(operations), { expected: failure.exit }), operations.length - 1, failure.code)
    assert.deepEqual(await contents(dir), before)
  })
}

for (const entity of ['project', 'todo-list', 'todo', 'event']) {
  test(`duplicate stable ${entity} ID within one batch fails before writing`, async t => {
    const { dir } = await fixture(t)
    const before = await contents(dir)
    const create = { project, 'todo-list': options => operation('todo-list-create', { name: '清单', ...options }), todo, event }[entity]
    const operations = [create({ id: 'duplicate' }), create({ id: 'duplicate' })]
    assertPreflight(stdinBatch(dir, plan(operations), { expected: 5 }), 1, 'WRITE_CONFLICT')
    assert.deepEqual(await contents(dir), before)
  })
}

test('stable ID conflicts against disk do not persist earlier successful simulated steps', async t => {
  const { dir } = await fixture(t)
  cli(dir, ['todo-create', 'id=existing', 'title=保留'])
  const before = await contents(dir)
  assertPreflight(stdinBatch(dir, plan([project(), todo({ id: 'existing' })]), { expected: 5 }), 1, 'WRITE_CONFLICT')
  assert.deepEqual(await contents(dir), before)
})

const invalidSteps = [
  ['unknown command', operation('does-not-exist', {})],
  ['read command', operation('projects', {})],
  ['recursive batch', operation('batch', { file: '-' })],
  ['unknown alias', todo({ project: '$missing' })],
  ['forward alias', todo({ project: '$later' }, 'later')],
  ['duplicate alias', todo({}, 'p')],
  ['empty alias', todo({}, '')],
  ['digit-leading alias', todo({}, '1task')],
  ['dollar alias', todo({}, '$task')],
  ['space alias', todo({}, 'two words')],
  ['nonstring alias', todo({}, 1)],
  ['child source', todo({ source: 'elsewhere' })],
  ['child format', todo({ format: 'json' })],
  ['child dry-run', todo({ 'dry-run': 'true' })],
  ['child dry-run false', todo({ 'dry-run': 'false' })],
  ['unknown option', todo({ imaginary: 'x' })],
  ['numeric option', todo({ priority: 1 })],
  ['boolean option', todo({ starred: true })],
  ['null option', todo({ description: null })],
  ['object option', todo({ description: { value: 'text' } })],
  ['array option', todo({ title: ['text'] })],
  ['null options', { command: 'todo-create', options: null }],
  ['array options', { command: 'todo-create', options: [] }],
  ['string options', { command: 'todo-create', options: 'title=text' }],
  ['missing options', { command: 'todo-create' }],
  ['unknown step key', { ...todo(), extra: 'x' }],
  ['nonstring command', { command: 1, options: {} }],
  ['null step', null],
  ['array step', []],
  ['partial reference', todo({ project: '$p-suffix' })],
  ['embedded reference', todo({ project: 'prefix-$p' })],
]

for (const [name, invalidStep] of invalidSteps) {
  test(`invalid batch step: ${name} leaves all storage bytes unchanged`, async t => {
    const { dir } = await fixture(t)
    const before = await contents(dir)
    assertPreflight(stdinBatch(dir, plan([project({}, 'p'), invalidStep]), { expected: 2 }), 1)
    assert.deepEqual(await contents(dir), before)
  })
}

for (const [name, value] of [
  ['malformed JSON', '{"version":1,"operations":['],
  ['null plan', 'null'],
  ['array plan', '[]'],
  ['missing version', { operations: [] }],
  ['string version', { version: '1', operations: [] }],
  ['future version', { version: 2, operations: [] }],
  ['unknown plan key', { version: 1, operations: [], extra: true }],
  ['missing operations', { version: 1 }],
  ['nonarray operations', { version: 1, operations: {} }],
  ['more than 100 operations', plan(Array.from({ length: 101 }, (_, index) => todo({ id: `task-${index}` })))],
]) {
  test(`reject invalid plan: ${name}`, async t => {
    const { dir } = await fixture(t)
    const before = await contents(dir)
    const result = stdinBatch(dir, value, { expected: 2 })
    assert.equal(result.error.code, 'INVALID_ARGUMENT')
    assert.deepEqual(await contents(dir), before)
  })
}

test('file plans reject malformed UTF-8 JSON without touching storage', async t => {
  const { root, dir } = await fixture(t)
  const before = await contents(dir)
  const result = await fileBatch(root, dir, '{"version":1,"operations":[', { expected: 2 })
  assert.equal(result.error.code, 'INVALID_ARGUMENT')
  assert.deepEqual(await contents(dir), before)
})

test('a later alias is unavailable even when its declaration exists in the plan', async t => {
  const { dir } = await fixture(t)
  const before = await contents(dir)
  assertPreflight(stdinBatch(dir, plan([todo({ project: '$later' }), project({}, 'later')]), { expected: 2 }), 0)
  assert.deepEqual(await contents(dir), before)
})

test('dry-run also performs full preflight and reports a late failure without writes', async t => {
  const { dir } = await fixture(t)
  const before = await contents(dir)
  assertPreflight(stdinBatch(dir, plan([project({}, 'p'), todo({ project: '$missing' })]), { dryRun: true, expected: 2 }), 1)
  assert.deepEqual(await contents(dir), before)
})

test('exactly 100 operations are accepted and generate distinct IDs during dry-run', async t => {
  const { dir } = await fixture(t)
  const before = await contents(dir)
  const operations = Array.from({ length: 100 }, (_, index) => todo({ title: `任务 ${index}` }, `t${index}`))
  const data = assertBatch(stdinBatch(dir, plan(operations), { dryRun: true }), operations, true)
  assert.equal(new Set(data.map(item => item.todo.id)).size, 100)
  assert.deepEqual(await contents(dir), before)
})

test('references are limited to id/project/list; title and description retain literal dollars', async t => {
  const { dir } = await fixture(t)
  const operations = [project({}, 'p'), todo({ title: '$p', description: '$notDefined' }, 't'), operation('todo-update', { id: '$t', title: 'cost $5 and ${p}' })]
  const data = assertBatch(stdinBatch(dir, plan(operations)), operations)
  assert.equal(data[1].todo.title, '$p')
  assert.equal(data[1].todo.description, '$notDefined')
  assert.equal(data[2].todo.title, 'cost $5 and ${p}')
  assert.equal(cli(dir, ['todo', `id=${data[1].todo.id}`]).data.title, 'cost $5 and ${p}')
})

test('commit disk failure reports BATCH_PARTIAL exit 6 and retains earlier committed results', async t => {
  const { root, dir } = await fixture(t)
  const preload = join(root, 'fail-todo-commit.mjs')
  await writeFile(preload, `import fs from 'node:fs/promises'\nimport { syncBuiltinESMExports } from 'node:module'\nimport { basename } from 'node:path'\nconst rename = fs.rename\nfs.rename = async (from, to) => {\n  if (basename(String(to)) === 'todos.json') {\n    const error = new Error('Injected batch commit disk failure')\n    error.code = 'EIO'\n    throw error\n  }\n  return rename(from, to)\n}\nsyncBuiltinESMExports()\n`)
  const operations = [project({ id: 'committed-project' }, 'p'), todo({ id: 'failed-task', project: '$p' }), event({ id: 'never-applied', project: '$p' })]
  const result = stdinBatch(dir, plan(operations), { expected: 6, nodeArgs: ['--import', pathToFileURL(preload).href] })
  assert.equal(result.error.code, 'BATCH_PARTIAL')
  const details = result.error.details
  assert.equal(details.phase, 'commit')
  assert.equal(details.failedIndex, 1)
  assert.equal(details.applied, 1)
  assert.equal(details.results.length, 1)
  assert.equal(details.results[0].index, 0)
  assert.equal(details.results[0].as, 'p')
  assert.equal(details.results[0].result.ok, true)
  assert.equal(details.results[0].result.command, 'project-create')
  assert.equal(details.results[0].result.data.persisted, true)
  assert.equal(details.results[0].result.data.project.id, 'committed-project')
  assert.equal(cli(dir, ['project', 'id=committed-project']).data.id, 'committed-project')
  const files = await contents(dir)
  assert.equal(Object.hasOwn(files, 'todos.json'), false)
  assert.equal(Object.keys(files).some(name => name.startsWith('events/')), false)
  assert.equal(Object.keys(files).some(name => name.endsWith('.tmp') || name.endsWith('.lock')), false)
})
