import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtemp, readFile, writeFile, readdir, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { spawnSync } from 'node:child_process'
import { execute, parseArgs, parseTime } from '../cli.js'
import { mutateRecord, recordCommands } from '../cli-records.js'
import { withWriteSource, atomicWrite, compareFile } from '../cli-write-io.js'
import { loadSource } from '../cli-source.js'

const entry = fileURLToPath(new URL('../cailens.js', import.meta.url))
async function fixture(t) {
  const dir = await mkdtemp(join(tmpdir(), 'cailens-cli-records-'))
  t.after(() => rm(dir, { recursive: true, force: true }))
  await writeFile(join(dir, 'categories.json'), JSON.stringify({ schemaVersion: 1, type: 'categories', data: [{ id: 'stone', name: '生活' }] }))
  return dir
}
const run = (dir, args) => execute(parseArgs([...args, `source=${dir}`]))
const fileBytes = async dir => Object.fromEntries(await Promise.all((await readdir(dir)).filter(name => name.endsWith('.json')).map(async name => [name, await readFile(join(dir, name), 'utf8')])))

for (const entity of ['project', 'todo', 'todo-list']) {
  test(`${entity} real process round trip and tombstone discovery`, async t => {
    const dir = await fixture(t)
    const cli = (args, expected = 0) => {
      const result = spawnSync(process.execPath, [entry, ...args, `source=${dir}`], { encoding: 'utf8', timeout: 15000, shell: false })
      assert.ifError(result.error)
      assert.equal(result.status, expected, result.stderr)
      assert.equal(expected ? result.stdout : result.stderr, '')
      return JSON.parse(expected ? result.stderr : result.stdout)
    }
    const field = entity === 'todo' ? 'title' : 'name'
    const key = entity === 'todo-list' ? 'todoList' : entity
    const plural = { project: 'projects', todo: 'todos', 'todo-list': 'todo-lists' }[entity]
    const created = cli([`${entity}-create`, 'id=x', `${field}=创建`, ...(entity === 'project' ? ['category=accent'] : [])]).data[key]
    assert.equal(created.id, 'x')
    assert.equal(cli([plural]).data.total, 1)
    const updated = cli([`${entity}-update`, 'id=x', `${field}=修改`, `if-updated-at=${created.updatedAt}`]).data[key]
    assert.equal(updated[field], '修改')
    assert.equal(updated.createdAt, created.createdAt)
    assert.ok(updated.updatedAt > created.updatedAt)
    assert.equal(cli([`${entity}-update`, 'id=x', `${field}=修改`]).data.changed, false)
    assert.equal(cli([`${entity}-update`, 'id=x', `${field}=旧`, `if-updated-at=${created.updatedAt}`], 5).error.code, 'WRITE_CONFLICT')
    cli([`${entity}-create`, 'id=x', `${field}=重复`, ...(entity === 'project' ? ['category=stone'] : [])], 5)
    assert.equal(cli([`${entity}-delete`, 'id=x']).data.undo.command, `${entity}-restore`)
    assert.equal(cli([plural]).data.total, 0)
    assert.equal(cli([plural, 'deleted=only']).data.total, 1)
    assert.ok(cli([entity, 'id=x', 'deleted=include']).data.deletedAt)
    cli([entity, 'id=x'], 4)
    cli([`${entity}-update`, 'id=x', `${field}=已删`], 5)
    assert.equal(cli([`${entity}-delete`, 'id=x']).data.changed, false)
    const restored = cli([`${entity}-restore`, 'id=x']).data[key]
    assert.equal(restored.deletedAt, undefined)
    assert.equal(restored[field], '修改')
    assert.equal(restored.id, created.id)
    assert.equal(cli([`${entity}-restore`, 'id=x']).data.changed, false)
    assert.equal(cli([plural]).data.total, 1)
  })
}

test('table mutations preserve unrelated rows, tombstones and wrapper extension metadata', async t => {
  const dir = await fixture(t)
  await run(dir, ['project-create', 'id=keep', 'name=保留', 'category=stone'])
  await run(dir, ['project-create', 'id=gone', 'name=已删', 'category=sage'])
  await run(dir, ['project-delete', 'id=gone'])
  const file = join(dir, 'projects.json')
  const wrapper = JSON.parse(await readFile(file, 'utf8'))
  wrapper.externalMetadata = { keep: true }
  wrapper.data[0].extension = { nested: 1 }
  await writeFile(file, '\uFEFF' + JSON.stringify(wrapper))
  const sentinel = wrapper.data.find(row => row.id === 'gone')
  const updated = await run(dir, ['project-update', 'id=keep', 'name=新名字'])
  assert.deepEqual(updated.data.project.extension, { nested: 1 })
  const final = JSON.parse(await readFile(file, 'utf8'))
  assert.deepEqual(final.externalMetadata, { keep: true })
  assert.deepEqual(final.data.find(row => row.id === 'gone'), sentinel)
  assert.equal(final.data.length, 2)
})

test('dry runs and rejected validations do not change persisted bytes', async t => {
  const dir = await fixture(t)
  const original = await fileBytes(dir)
  await run(dir, ['project-create', 'name=预演', 'category=accent', 'dry-run=true'])
  await run(dir, ['todo-create', 'title=预演', 'dry-run=true'])
  await run(dir, ['todo-list-create', 'name=预演', 'dry-run=true'])
  assert.deepEqual(await fileBytes(dir), original)
  await run(dir, ['todo-create', 'id=t', 'title=待办'])
  const before = await fileBytes(dir)
  await run(dir, ['todo-update', 'id=t', 'status=done', 'dry-run=true'])
  await run(dir, ['todo-delete', 'id=t', 'dry-run=true'])
  for (const args of [
    ['todo-update', 'id=t', 'list=missing'], ['todo-update', 'id=t', 'project=missing'],
    ['todo-update', 'id=t', 'category=blue'], ['todo-update', 'id=t', 'due=2026-11-14'],
    ['todo-archive', 'id=t'], ['project-create', 'name=项目', 'category=blue'],
    ['project-create', 'name=项目', 'category=stone', 'daily-repeat=yes'], ['todo-list-create', 'name=清单', 'sort-order=NaN'],
  ]) await assert.rejects(run(dir, args), { code: 'INVALID_ARGUMENT' }, JSON.stringify(args))
  assert.deepEqual(await fileBytes(dir), before)
  assert.ok(!(await readdir(dir)).some(name => name.endsWith('.tmp') || name.endsWith('.lock')))
})

test('completion, repeating, archive and reopening preserve lifecycle semantics atomically', async t => {
  const dir = await fixture(t)
  await run(dir, ['todo-create', 'id=t', 'title=每日阅读', 'repeat=daily', 'due=2026-11-14T10:00:00+08:00'])
  const before = await fileBytes(dir)
  const preview = await run(dir, ['todo-update', 'id=t', 'status=done', 'dry-run=true'])
  assert.equal(preview.data.additionalRecords.length, 1)
  assert.deepEqual(await fileBytes(dir), before)
  const completed = await run(dir, ['todo-update', 'id=t', 'status=done'])
  assert.ok(completed.data.todo.completedAt)
  assert.equal(completed.data.additionalRecords.length, 1)
  const next = completed.data.additionalRecords[0]
  assert.equal(next.status, 'todo')
  assert.equal(next.completedAt, null)
  const expected = new Date(Date.parse('2026-11-14T10:00:00+08:00'))
  expected.setDate(expected.getDate() + 1)
  assert.equal(next.dueDate, expected.getTime())
  assert.equal((await run(dir, ['todos'])).data.total, 2)
  assert.equal((await run(dir, ['todo-update', 'id=t', 'status=done'])).data.additionalRecords.length, 0)
  assert.equal((await run(dir, ['todos'])).data.total, 2)
  const archived = await run(dir, ['todo-archive', 'id=t'])
  assert.ok(archived.data.todo.archivedAt)
  assert.equal((await run(dir, ['todo-archive', 'id=t'])).data.changed, false)
  assert.equal((await run(dir, ['todos', 'archived=only'])).data.total, 1)
  assert.equal((await run(dir, ['todos', 'archived=exclude'])).data.total, 1)
  assert.equal((await run(dir, ['todo-unarchive', 'id=t'])).data.todo.archivedAt, null)
  const reopened = await run(dir, ['todo-update', 'id=t', 'status=in_progress'])
  assert.equal(reopened.data.todo.completedAt, null)
  assert.equal(reopened.data.todo.archivedAt, null)
})

test('project archive and soft-delete retain linked records and restoring recovers the association', async t => {
  const dir = await fixture(t)
  await run(dir, ['project-create', 'id=p', 'name=项目', 'category=accent', 'daily-repeat=true'])
  await run(dir, ['todo-create', 'id=t', 'title=任务', 'project=p'])
  await run(dir, ['event-create', 'id=e', 'title=事件', 'start=2026-11-14T10:00:00Z', 'end=2026-11-14T11:00:00Z', 'project=p'])
  const source = await loadSource({ source: dir })
  const eventBytes = await readFile(source.eventFiles.get('e'), 'utf8')
  const todoBytes = await readFile(join(dir, 'todos.json'), 'utf8')
  assert.equal((await run(dir, ['project-archive', 'id=p'])).data.project.status, 'archived')
  assert.equal((await run(dir, ['project-archive', 'id=p'])).data.changed, false)
  assert.equal((await run(dir, ['projects', 'status=archived'])).data.total, 1)
  assert.equal((await run(dir, ['project-unarchive', 'id=p'])).data.project.archivedAt, undefined)
  const deleted = await run(dir, ['project-delete', 'id=p'])
  assert.match(deleted.data.effects, /retained/)
  assert.equal(await readFile(join(dir, 'todos.json'), 'utf8'), todoBytes)
  assert.equal(await readFile(source.eventFiles.get('e'), 'utf8'), eventBytes)
  assert.equal((await run(dir, ['todo', 'id=t'])).data.projectId, 'p')
  assert.equal((await run(dir, ['project-restore', 'id=p'])).data.project.id, 'p')
})

test('default list is protected and nonempty lists require moving or deleting their todos', async t => {
  const dir = await fixture(t)
  await run(dir, ['todo-list-create', 'id=default', 'name=默认'])
  await assert.rejects(run(dir, ['todo-list-delete', 'id=default']), { code: 'INVALID_ARGUMENT' })
  await run(dir, ['todo-list-create', 'id=l', 'name=清单'])
  await run(dir, ['todo-create', 'id=t', 'title=任务', 'list=l'])
  await assert.rejects(run(dir, ['todo-list-delete', 'id=l']), { code: 'INVALID_ARGUMENT' })
  await run(dir, ['todo-update', 'id=t', 'list=default'])
  await run(dir, ['todo-list-delete', 'id=l'])
  await assert.rejects(run(dir, ['todo-create', 'title=错误关联', 'list=l']), { code: 'INVALID_ARGUMENT' })
  await run(dir, ['todo-list-restore', 'id=l'])
  await run(dir, ['todo-update', 'id=t', 'list=l'])
  assert.equal((await run(dir, ['todos', 'list=l'])).data.total, 1)
})

test('todo filters and optional-field clearing support practical AI queries', async t => {
  const dir = await fixture(t)
  await run(dir, ['todo-create', 'id=a', 'title=高优先', 'priority=high', 'starred=true', 'category=sky', 'description=备注'])
  await run(dir, ['todo-create', 'id=b', 'title=收件箱', 'priority=none'])
  assert.equal((await run(dir, ['todos', 'priority=high', 'starred=true', 'category=sky'])).data.total, 1)
  assert.equal((await run(dir, ['todos', 'priority=none', 'starred=false'])).data.items[0].id, 'b')
  const updated = await run(dir, ['todo-update', 'id=a', 'description=', 'category=none', 'due=none', 'goal=none'])
  assert.equal(updated.data.todo.description, '')
  assert.equal(updated.data.todo.categoryId, null)
  assert.equal(updated.data.todo.dueDate, null)
})

test('source permissions, stale revisions and locks apply equally to every entity', async t => {
  const dir = await fixture(t)
  const snapshot = join(dir, 'snapshot.json')
  const bytes = JSON.stringify({ version: 3, data: { events: [], todos: [], projects: [], todoLists: [] } })
  await writeFile(snapshot, bytes)
  for (const args of [['todo-create', 'title=x'], ['project-create', 'name=x', 'category=stone'], ['todo-list-create', 'name=x']]) {
    await assert.rejects(run(snapshot, args), { code: 'SOURCE_READ_ONLY' })
  }
  assert.equal(await readFile(snapshot, 'utf8'), bytes)
  await writeFile(join(dir, '.cailens-cli.lock'), 'other process')
  await assert.rejects(run(dir, ['todo-create', 'title=x']), { code: 'WRITE_CONFLICT' })
  assert.equal(await readFile(join(dir, '.cailens-cli.lock'), 'utf8'), 'other process')
})

test('whole-file optimistic check rejects concurrent edits without overwriting them', async t => {
  const dir = await fixture(t)
  await run(dir, ['project-create', 'id=p', 'name=原始', 'category=stone'])
  const file = join(dir, 'projects.json')
  await withWriteSource({ source: dir }, async source => {
    const previous = source.fileContents.get(file)
    const external = JSON.parse(previous)
    external.data.push({ ...external.data[0], id: 'external', name: '外部新增' })
    await writeFile(file, JSON.stringify(external))
    await assert.rejects(atomicWrite(file, previous, () => compareFile(file, previous)), { code: 'WRITE_CONFLICT' })
    assert.equal(JSON.parse(await readFile(file, 'utf8')).data.length, 2)
  })
  assert.ok(!(await readdir(dir)).some(name => name.endsWith('.tmp') || name.endsWith('.lock')))
})

test('legacy todo fields are defaulted on edit and later same-value edits remain no-ops', async t => {
  const dir = await fixture(t)
  await run(dir, ['todo-create', 'id=t', 'title=旧任务'])
  const file = join(dir, 'todos.json')
  const wrapper = JSON.parse(await readFile(file, 'utf8'))
  for (const field of ['listId', 'isStarred', 'goalId', 'repeatPattern', 'archivedAt']) delete wrapper.data[0][field]
  await writeFile(file, JSON.stringify(wrapper))
  const edited = await run(dir, ['todo-update', 'id=t', 'title=兼容旧任务'])
  assert.equal(edited.data.todo.isStarred, false)
  assert.equal(edited.data.todo.listId, 'default')
  assert.equal(edited.data.todo.goalId, null)
  const noop = await run(dir, ['todo-update', 'id=t', 'title=兼容旧任务'])
  assert.equal(noop.data.changed, false)
  assert.equal(noop.data.todo.updatedAt, edited.data.todo.updatedAt)
})

test('project and list next sorting follows negative maxima', async t => {
  const dir = await fixture(t)
  for (const entity of ['project', 'todo-list']) {
    const extra = entity === 'project' ? ['category=stone'] : []
    await run(dir, [`${entity}-create`, 'name=负排序', 'sort-order=-4', ...extra])
    const next = await run(dir, [`${entity}-create`, 'name=下一条', ...extra])
    assert.equal(next.data[entity === 'project' ? 'project' : 'todoList'].sortOrder, -3)
  }
})

test('deleted todo restoration requires its list first and no-op restore preserves null deletion', async t => {
  const dir = await fixture(t)
  await run(dir, ['todo-list-create', 'id=l', 'name=清单'])
  await run(dir, ['todo-create', 'id=t', 'title=任务', 'list=l'])
  assert.equal((await run(dir, ['todo-restore', 'id=t'])).data.changed, false)
  await run(dir, ['todo-delete', 'id=t'])
  await run(dir, ['todo-list-delete', 'id=l'])
  await assert.rejects(run(dir, ['todo-restore', 'id=t']), { code: 'INVALID_ARGUMENT' })
  await run(dir, ['todo-list-restore', 'id=l'])
  assert.equal((await run(dir, ['todo-restore', 'id=t'])).data.todo.id, 't')
})

test('all mutating commands appear in help and status, and revisions are monotonic', async t => {
  const dir = await fixture(t)
  const help = await run(dir, ['help'])
  for (const command of recordCommands) assert.ok(help.data.commands[command])
  const status = await run(dir, ['status'])
  for (const command of recordCommands) assert.ok(status.data.writeCommands.includes(command))
  const first = (await run(dir, ['project-create', 'id=p', 'name=项目', 'category=stone'])).data.project
  const second = await mutateRecord('project-update', { source: dir, id: 'p', name: '时钟回退' }, { parseTime, now: () => 1 })
  assert.equal(second.data.project.updatedAt, first.updatedAt + 1)
})

for (const args of [
  ['todo-create'], ['project-create', 'name=x'], ['todo-list-create'], ['todo-update', 'id=x'],
  ['project-update', 'id=x'], ['todo-list-update', 'id=x'], ['todo-archive'], ['todo-list-delete'],
  ['todo-create', 'title=x', 'status=invalid'], ['todos', 'archived=bad'], ['todos', 'starred=1'],
]) test(`argument errors: ${JSON.stringify(args)}`, () => assert.throws(() => parseArgs(args), { code: 'INVALID_ARGUMENT' }))
