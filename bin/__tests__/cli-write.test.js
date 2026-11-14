import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtemp, readFile, writeFile, rm, readdir, mkdir } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { spawnSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'
import { parseArgs, execute, parseTime } from '../cli.js'
import { mutateEvent } from '../cli-write.js'
import { loadSource } from '../cli-source.js'

const entry = fileURLToPath(new URL('../cailens.js', import.meta.url))
const start = '2026-11-14T10:00:00+08:00'
const end = '2026-11-14T11:00:00+08:00'
const create = ['event-create', 'id=stable-1', 'title=阅读 CLI', `start=${start}`, `end=${end}`]
async function fixture(t) {
  const dir = await mkdtemp(join(tmpdir(), 'cailens-cli-write-'))
  t.after(() => rm(dir, { recursive: true, force: true }))
  await writeFile(join(dir, 'categories.json'), JSON.stringify({ schemaVersion: 1, type: 'categories', data: [{ id: 'stone', name: '生活' }] }))
  await writeFile(join(dir, 'projects.json'), JSON.stringify({ schemaVersion: 1, type: 'projects', data: [{ id: 'p1', name: '项目', status: 'active' }, { id: 'gone', deletedAt: 1 }] }))
  return dir
}
const run = (dir, args) => execute(parseArgs([...args, `source=${dir}`]))
async function contents(dir) {
  const result = {}
  for (const file of await readdir(dir, { recursive: true })) {
    if (file.endsWith('.json')) result[file] = await readFile(join(dir, file), 'utf8')
  }
  return result
}

test('real process create/read/update/delete/restore round trip preserves IDs and soft-deleted files', async t => {
  const dir = await fixture(t)
  const cli = (args, expected = 0) => {
    const result = spawnSync(process.execPath, [entry, ...args, `source=${dir}`], { encoding: 'utf8', timeout: 15000, shell: false })
    assert.ifError(result.error)
    assert.equal(result.status, expected, result.stderr)
    assert.equal(expected ? result.stdout : result.stderr, '')
    return JSON.parse(expected ? result.stderr : result.stdout)
  }
  assert.equal(cli(['status']).data.readOnly, false)
  const created = cli([...create, 'category=accent', 'project=p1', 'description=保留备注', 'location=书房']).data
  assert.equal(created.persisted, true)
  assert.equal(created.event.id, 'stable-1')
  assert.equal(created.event.startTime, Date.parse(start))
  assert.equal(created.event.categoryId, created.event.color)
  const source = await loadSource({ source: dir })
  const file = source.eventFiles.get('stable-1')
  assert.match(file, /cli-.*\.json$/)
  const updated = cli(['event-update', 'id=stable-1', 'title=新标题', `if-updated-at=${created.event.updatedAt}`]).data.event
  assert.equal(updated.createdAt, created.event.createdAt)
  assert.ok(updated.updatedAt > created.event.updatedAt)
  assert.equal(updated.description, '保留备注')
  assert.equal(updated.projectId, 'p1')
  assert.equal(cli(['event', 'id=stable-1']).data.title, '新标题')
  cli(['event-update', 'id=stable-1', 'title=过期修改', `if-updated-at=${created.event.updatedAt}`], 5)
  const deleted = cli(['event-delete', 'id=stable-1']).data
  assert.equal(deleted.undo.command, 'event-restore')
  assert.ok(deleted.event.deletedAt)
  assert.equal(cli(['events']).data.total, 0)
  assert.equal(cli(['events', 'deleted=only']).data.total, 1)
  assert.equal(cli(['event', 'id=stable-1', 'deleted=include']).data.deletedAt, deleted.event.deletedAt)
  assert.equal(cli(['event', 'id=stable-1'], 4).error.code, 'NOT_FOUND')
  assert.equal(cli(['event-delete', 'id=stable-1']).data.changed, false)
  assert.equal(cli(['event-update', 'id=stable-1', 'title=已删除'], 5).error.code, 'WRITE_CONFLICT')
  const restored = cli(['event-restore', 'id=stable-1']).data.event
  assert.equal(restored.deletedAt, undefined)
  assert.equal(restored.id, created.event.id)
  assert.equal(cli(['event-restore', 'id=stable-1']).data.changed, false)
  assert.equal(cli(['events']).data.total, 1)
  assert.equal(JSON.parse(await readFile(file, 'utf8')).data.title, '新标题')
  assert.equal((await loadSource({ source: dir })).eventFiles.get('stable-1'), file)
  assert.ok(!(await readdir(dir)).includes('.cailens-cli.lock'))
})

test('dry-run and validation failures preserve every persisted byte', async t => {
  const dir = await fixture(t)
  const before = await contents(dir)
  const preview = await run(dir, [...create, 'dry-run=true'])
  assert.equal(preview.data.persisted, false)
  assert.equal(preview.data.dryRun, true)
  assert.equal(preview.data.event.id, 'stable-1')
  assert.deepEqual(await contents(dir), before)
  await run(dir, create)
  const original = await contents(dir)
  await run(dir, ['event-update', 'id=stable-1', 'title=预演', 'dry-run=true'])
  await run(dir, ['event-delete', 'id=stable-1', 'dry-run=true'])
  await assert.rejects(run(dir, [...create]), { code: 'WRITE_CONFLICT' })
  await assert.rejects(run(dir, ['event-update', 'id=stable-1', `end=${start}`]), { code: 'INVALID_ARGUMENT' })
  await assert.rejects(run(dir, ['event-update', 'id=stable-1', 'category=blue']), { code: 'INVALID_ARGUMENT' })
  await assert.rejects(run(dir, ['event-update', 'id=stable-1', 'project=gone']), { code: 'INVALID_ARGUMENT' })
  await assert.rejects(run(dir, ['event-delete', 'id=missing']), { code: 'NOT_FOUND' })
  assert.deepEqual(await contents(dir), original)
  assert.ok(!(await readdir(dir)).includes('.cailens-cli.lock'))
})

test('updates preserve extension fields, no-op revisions, and support clearing optional fields', async t => {
  const dir = await fixture(t)
  await run(dir, [...create, 'description=备注', 'location=家', 'project=p1'])
  const source = await loadSource({ source: dir })
  const file = source.eventFiles.get('stable-1')
  const wrapper = JSON.parse(await readFile(file, 'utf8'))
  wrapper.data.goalId = 'goal-existing'
  wrapper.data.futureField = { nested: true }
  await writeFile(file, JSON.stringify(wrapper))
  const noop = await run(dir, ['event-update', 'id=stable-1', 'title=阅读 CLI'])
  assert.equal(noop.data.changed, false)
  assert.equal(noop.data.event.updatedAt, wrapper.data.updatedAt)
  const updated = await run(dir, ['event-update', 'id=stable-1', 'description=none', 'project=none', 'location=none'])
  assert.equal(updated.data.event.description, undefined)
  assert.equal(updated.data.event.projectId, undefined)
  assert.equal(updated.data.event.location, undefined)
  assert.equal(updated.data.event.goalId, 'goal-existing')
  assert.deepEqual(updated.data.event.futureField, { nested: true })
})

test('typed data is validated and sleep redundant timestamps follow event updates', async t => {
  const dir = await fixture(t)
  const data = { type: 'sleep', sleepType: 'nap', quality: 4, hasAwakening: false }
  const created = await run(dir, [...create, `typed-data=${JSON.stringify(data)}`])
  assert.equal(created.data.event.typedKey, 'sleep')
  assert.equal(created.data.event.typedData.bedtime, Date.parse(start))
  const newEnd = '2026-11-14T11:30:00+08:00'
  const updated = await run(dir, ['event-update', 'id=stable-1', `end=${newEnd}`])
  assert.equal(updated.data.event.typedData.wakeTime, Date.parse(newEnd))
  for (const data of ['null', '[]', '{"type":["sleep"]}', '{broken', '{"type":"sleep","sleepType":"bad"}', '{"type":"sleep","sleepType":"main","quality":6}', '{"type":"meal","mealOrder":"breakfast","foodTags":["bad"],"source":"home"}', '{"type":"hygiene","activity":""}', '{"type":"meal","extra":true}']) {
    await assert.rejects(run(dir, ['event-update', 'id=stable-1', `typed-data=${data}`]), { code: 'INVALID_ARGUMENT' })
  }
  const meal = await run(dir, ['event-update', 'id=stable-1', 'typed-data={"type":"meal","mealOrder":"lunch","foodTags":["protein"],"source":"home"}'])
  assert.equal(meal.data.event.typedKey, 'meal')
  const cleared = await run(dir, ['event-update', 'id=stable-1', 'typed-data=none'])
  assert.equal(cleared.data.event.typedKey, null)
  assert.equal(cleared.data.event.typedData, undefined)
})

test('exports are read-only, CLI write locks conflict, and stale revisions never overwrite', async t => {
  const dir = await fixture(t)
  const snapshot = join(dir, 'backup.cailens')
  const bytes = JSON.stringify({ version: 3, data: { events: [] } })
  await writeFile(snapshot, bytes)
  await assert.rejects(run(snapshot, create), { code: 'SOURCE_READ_ONLY' })
  assert.equal(await readFile(snapshot, 'utf8'), bytes)
  const lock = join(dir, '.cailens-cli.lock')
  await writeFile(lock, 'another process')
  await assert.rejects(run(dir, create), { code: 'WRITE_CONFLICT' })
  assert.equal(await readFile(lock, 'utf8'), 'another process')
  await rm(lock)
  const created = await run(dir, create)
  await assert.rejects(run(dir, ['event-delete', 'id=stable-1', `if-updated-at=${created.data.event.updatedAt - 1}`]), { code: 'WRITE_CONFLICT' })
  assert.equal((await run(dir, ['event', 'id=stable-1'])).data.deletedAt, undefined)
})

test('creation generates unique IDs and retains existing desktop sequential filenames', async t => {
  const dir = await fixture(t)
  const a = await run(dir, create.filter(arg => !arg.startsWith('id=')))
  const b = await run(dir, create.filter(arg => !arg.startsWith('id=')))
  assert.notEqual(a.data.event.id, b.data.event.id)
  const folder = join(dir, 'events', '2026', '11')
  await mkdir(folder, { recursive: true })
  const file = join(folder, '2026-11-14-001.json')
  await writeFile(file, JSON.stringify({ schemaVersion: 1, type: 'event', data: { ...a.data.event, id: 'desktop-event' } }))
  await run(dir, ['event-update', 'id=desktop-event', 'title=桌面旧事件'])
  assert.equal(JSON.parse(await readFile(file, 'utf8')).data.title, '桌面旧事件')
})

test('help discovers typed payloads and mutation examples without a source', async () => {
  for (const command of ['event-create', 'event-update']) {
    const result = await execute(parseArgs(['help', command]), { load: () => { throw new Error('must not load') } })
    assert.deepEqual(result.data.writeContract.requiredCreateFields, ['title', 'start', 'end'])
    assert.ok(result.data.writeContract.typedData.sleep.derived.includes('bedtime=startTime'))
    assert.ok(result.data.writeContract.typedData.meal.foodTags.includes('protein'))
    assert.ok(result.data.examples.some(value => value.startsWith('cailens event-create')))
  }
})

test('UTF-8 BOM desktop files can be updated without a false conflict', async t => {
  const dir = await fixture(t)
  await run(dir, create)
  const source = await loadSource({ source: dir })
  const file = source.eventFiles.get('stable-1')
  await writeFile(file, '\uFEFF' + await readFile(file, 'utf8'))
  assert.equal((await run(dir, ['event-update', 'id=stable-1', 'title=BOM兼容'])).data.event.title, 'BOM兼容')
})

test('updatedAt stays monotonic even when clock moves backwards', async t => {
  const dir = await fixture(t)
  const created = await run(dir, create)
  const updated = await mutateEvent('event-update', { source: dir, id: 'stable-1', title: '时钟回退' }, { parseTime, now: () => 1 })
  assert.equal(updated.data.event.updatedAt, created.data.event.updatedAt + 1)
})

for (const args of [
  ['event-create'], ['event-create', 'title=x', 'start=2026-11-14', `end=${end}`],
  ['event-update', 'id=x'], ['event-delete'], ['event-restore'], ['event-delete', 'id=x', 'dry-run=yes'],
  ['event-update', 'id=x', 'title=y', 'if-updated-at=NaN'], ['events', 'deleted=bad'],
]) test(`invalid mutation arguments: ${JSON.stringify(args)}`, () => assert.throws(() => parseArgs(args), { code: 'INVALID_ARGUMENT' }))
