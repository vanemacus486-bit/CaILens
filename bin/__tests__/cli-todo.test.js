import test from 'node:test'
import assert from 'node:assert/strict'
import { buildTodo, todoFields } from '../cli-todo.js'

const now = new Date(2026, 10, 14, 13, 45).getTime()
const source = { tables: { todos: [], projects: [{ id: 'project-1' }, { id: 'deleted-project', deletedAt: 1 }], todoLists: [{ id: 'list-1' }, { id: 'deleted-list', deletedAt: 1 }] } }
const parseTime = value => /^-?\d+$/.test(value) ? Number(value) : Date.parse(value)
const create = (options = {}, extra = {}) => buildTodo({ action: 'create', options: { title: '阅读', ...options }, source, now, id: 'todo-1', parseTime, ...extra })
const previous = () => ({ ...create().record, createdAt: 10, updatedAt: 20, custom: { retained: true } })
const update = (options = {}, extra = {}) => buildTodo({ action: 'update', options, source, previous: previous(), now, parseTime, ...extra })
const invalid = callback => assert.throws(callback, { code: 'INVALID_ARGUMENT' })

// Tests import only the builder, never CLI parsing, filesystem writers or integration fixtures.
test('exports all business field help as strings', () => {
  assert.deepEqual(Object.keys(todoFields), ['title', 'description', 'status', 'priority', 'category', 'project', 'list', 'due', 'starred', 'sort-order', 'repeat', 'domain', 'goal'])
  assert.ok(Object.values(todoFields).every(value => typeof value === 'string' && value.length > 0))
})

test('create returns the repository defaults and wrapper', () => {
  assert.deepEqual(create(), {
    record: { id: 'todo-1', listId: 'default', title: '阅读', description: '', status: 'todo', priority: 'medium', domain: null, dueDate: null, sortOrder: 0, projectId: null, categoryId: null, createdAt: now, updatedAt: now, completedAt: null, repeatPattern: null, goalId: null, isStarred: false, archivedAt: null, deletedAt: null },
    additionalRecords: [],
  })
  assert.match(create({}, { id: undefined }).record.id, /^[0-9a-f-]{36}$/)
})

test('create applies all supplied string business fields without guessing associations', () => {
  const { record } = create({ title: '  标题  ', description: '  原样描述  ', status: 'in_progress', priority: 'high', category: 'rose', project: 'project-1', list: 'list-1', due: '2026-11-14T14:00:00+08:00', starred: 'true', 'sort-order': '-2.5', repeat: 'daily', domain: 'domain-1', goal: 'goal-1' })
  assert.equal(record.title, '标题')
  assert.equal(record.description, '  原样描述  ')
  assert.equal(record.status, 'in_progress')
  assert.equal(record.priority, 'high')
  assert.equal(record.categoryId, 'rose')
  assert.equal(record.projectId, 'project-1')
  assert.equal(record.listId, 'list-1')
  assert.equal(record.dueDate, Date.parse('2026-11-14T14:00:00+08:00'))
  assert.equal(record.isStarred, true)
  assert.equal(record.sortOrder, -2.5)
  assert.equal(record.repeatPattern, 'daily')
  assert.equal(record.domain, 'domain-1')
  assert.equal(record.goalId, 'goal-1')
})

test('default sorting includes deleted todos and handles negative sort orders', () => {
  assert.equal(create({}, { source: { tables: { todos: [{ sortOrder: 2 }, { sortOrder: 9, deletedAt: 1 }] } } }).record.sortOrder, 10)
  assert.equal(create({}, { source: { tables: { todos: [{ sortOrder: -4 }] } } }).record.sortOrder, -3)
  invalid(() => create({}, { source: { tables: { todos: [{ sortOrder: Infinity }] } } }))
})

test('update preserves original identity, creation time and extension fields without mutation', () => {
  const old = previous()
  const snapshot = structuredClone(old)
  const result = update({ title: '新标题' }, { previous: old, id: 'ignored-new-id' })
  assert.equal(result.record.id, old.id)
  assert.equal(result.record.createdAt, 10)
  assert.deepEqual(result.record.custom, old.custom)
  assert.deepEqual(old, snapshot)
  assert.notEqual(result.record, old)
  assert.equal(result.record.updatedAt, now)
  assert.deepEqual(result.additionalRecords, [])
})

test('none clears nullable fields, false clears starred, description remains literal', () => {
  const result = update({ priority: 'none', category: 'none', project: 'none', due: 'none', repeat: 'none', domain: 'none', goal: 'none', starred: 'false', description: 'none' })
  for (const field of ['priority', 'categoryId', 'projectId', 'dueDate', 'repeatPattern', 'domain', 'goalId']) assert.equal(result.record[field], null)
  assert.equal(result.record.description, 'none')
  assert.equal(result.record.isStarred, false)
})

test('valid enums accept all statuses, priorities and fixed six colors', () => {
  for (const status of ['todo', 'in_progress', 'done']) assert.equal(create({ status }).record.status, status)
  for (const priority of ['high', 'medium', 'low', 'none']) assert.equal(create({ priority }).record.priority, priority === 'none' ? null : priority)
  for (const category of ['accent', 'sage', 'sand', 'sky', 'rose', 'stone']) assert.equal(create({ category }).record.categoryId, category)
})

test('rejects nonstring options even where JS could coerce them', () => {
  for (const field of Object.keys(todoFields)) {
    for (const value of [null, true, 1, [], {}]) invalid(() => create({ [field]: value }))
  }
})

test('rejects invalid enum values, empty titles and invalid finite numbers', () => {
  for (const options of [{ status: 'unknown' }, { priority: 'urgent' }, { category: 'blue' }, { repeat: 'weekly' }, { starred: 'TRUE' }, { title: '  ' }, { list: 'none' }, { list: '' }, { project: ' ' }, { goal: '' }, { domain: '' }]) invalid(() => create(options))
  for (const value of ['', ' ', 'NaN', 'Infinity', '-Infinity', '1abc']) invalid(() => create({ 'sort-order': value }))
})

test('rejects unsupported actions, absent previous, bad arguments and invalid timestamps', () => {
  for (const action of ['delete', 'restore', 'other', null]) invalid(() => create({}, { action }))
  invalid(() => update({}, { previous: undefined }))
  invalid(() => create({}, { options: [] }))
  invalid(() => create({}, { options: null }))
  for (const value of [undefined, NaN, Infinity, 1.5, 8640000000000001]) invalid(() => create({}, { now: value }))
  invalid(() => create({}, { id: '' }))
  invalid(() => update({}, { previous: { ...previous(), status: 'unknown' } }))
  invalid(() => update({}, { previous: { ...previous(), repeatPattern: 'weekly' } }))
})

test('explicit project and list associations require active records', () => {
  for (const project of ['missing', 'deleted-project']) invalid(() => create({ project }))
  for (const list of ['missing', 'deleted-list']) invalid(() => create({ list }))
  assert.equal(create({ project: 'none' }, { source: undefined }).record.projectId, null)
  assert.equal(create({ list: 'default' }, { source: undefined }).record.listId, 'default')
  invalid(() => create({}, { source: { tables: { todoLists: [{ id: 'default', deletedAt: 1 }] } } }))
  invalid(() => create({ list: 'default' }, { source: { tables: { todoLists: [{ id: 'default', deletedAt: 1 }] } } }))
  assert.equal(create({ list: 'list-1' }, { source: { tables: { todoLists: [{ id: 'default', deletedAt: 1 }, { id: 'list-1' }] } } }).record.listId, 'list-1')
})

test('unrelated updates do not read association tables or revalidate old associations', () => {
  const guardedSource = { get tables() { throw new Error('Unexpected table read') } }
  const old = { ...previous(), projectId: 'old-project', listId: 'old-list' }
  const { record } = update({ description: '仍可编辑', category: 'sage', domain: 'unlisted-domain', goal: 'unlisted-goal' }, { previous: old, source: guardedSource })
  assert.equal(record.projectId, 'old-project')
  assert.equal(record.listId, 'old-list')
})

test('due delegates explicit ISO/milliseconds to injected parser and rejects ambiguous inputs', () => {
  const calls = []
  assert.equal(create({ due: '1234' }, { parseTime: value => { calls.push(value); return 1234 } }).record.dueDate, 1234)
  assert.deepEqual(calls, ['1234'])
  for (const value of ['2026-11-14', '2026-11-14T14:00', 'tomorrow', '1.5']) invalid(() => create({ due: value }))
  for (const value of [NaN, Infinity, 1.5, 8640000000000001]) invalid(() => create({ due: '1234' }, { parseTime: () => value }))
  invalid(() => create({ due: '1234' }, { parseTime: undefined }))
  assert.equal(create({ due: 'none' }, { parseTime: undefined }).record.dueDate, null)
})

test('completing sets completedAt; repeated done updates preserve it', () => {
  const done = update({ status: 'done' }).record
  assert.equal(done.completedAt, now)
  const result = update({ status: 'done', title: '改名' }, { previous: { ...done, completedAt: 123 }, now: now + 100 })
  assert.equal(result.record.completedAt, 123)
  assert.deepEqual(result.additionalRecords, [])
})

test('reopening clears completedAt and archivedAt for both open statuses', () => {
  for (const status of ['todo', 'in_progress']) {
    const { record, additionalRecords } = update({ status }, { previous: { ...previous(), status: 'done', completedAt: 123, archivedAt: 456, repeatPattern: 'daily' } })
    assert.equal(record.completedAt, null)
    assert.equal(record.archivedAt, null)
    assert.deepEqual(additionalRecords, [])
  }
})

test('archive only accepts done, preserves completion, and unarchive clears archive', () => {
  const done = { ...previous(), status: 'done', completedAt: 123 }
  const archived = update({}, { action: 'archive', previous: done }).record
  assert.equal(archived.archivedAt, now)
  assert.equal(archived.completedAt, 123)
  assert.equal(update({}, { action: 'archive', previous: archived, now: now + 1 }).record.archivedAt, now)
  assert.equal(update({}, { action: 'unarchive', previous: archived }).record.archivedAt, null)
  assert.equal(update({}, { action: 'unarchive' }).record.archivedAt, null)
  invalid(() => update({}, { action: 'archive' }))
  invalid(() => update({ title: 'ignored' }, { action: 'archive', previous: done }))
  invalid(() => update({ status: 'todo' }, { action: 'unarchive', previous: archived }))
})

test('daily completion appends one next instance with local calendar due +1 and preserved extensions', () => {
  const due = new Date(2026, 10, 14, 17, 30).getTime()
  const old = { ...previous(), repeatPattern: 'daily', dueDate: due }
  const snapshot = structuredClone(old)
  const { record, additionalRecords } = update({ status: 'done' }, { previous: old })
  assert.equal(additionalRecords.length, 1)
  const next = additionalRecords[0]
  assert.equal(record.id, old.id)
  assert.equal(record.createdAt, old.createdAt)
  assert.equal(record.completedAt, now)
  assert.notEqual(next.id, old.id)
  assert.match(next.id, /^[0-9a-f-]{36}$/)
  assert.deepEqual(next, { ...record, id: next.id, status: 'todo', dueDate: new Date(2026, 10, 15, 17, 30).getTime(), createdAt: now, updatedAt: now, completedAt: null, archivedAt: null, deletedAt: null })
  assert.deepEqual(old, snapshot)
})

test('unscheduled daily completion targets tomorrow local midnight', () => {
  const { additionalRecords } = update({ status: 'done', repeat: 'daily' })
  assert.equal(additionalRecords[0].dueDate, new Date(2026, 10, 15).getTime())
})

test('repeat uses local calendar date across DST instead of fixed 24 hours', () => {
  const originalTimezone = process.env.TZ
  try {
    process.env.TZ = 'America/New_York'
    const dueDate = new Date(2026, 2, 7, 12).getTime()
    const next = update({ status: 'done' }, { previous: { ...previous(), repeatPattern: 'daily', dueDate } }).additionalRecords[0]
    assert.equal(next.dueDate, new Date(2026, 2, 8, 12).getTime())
    assert.equal(next.dueDate - dueDate, 23 * 3600000)
  } finally {
    if (originalTimezone === undefined) delete process.env.TZ
    else process.env.TZ = originalTimezone
  }
})

test('create-done, done edits, disabling repeat and ordinary updates never clone', () => {
  assert.deepEqual(create({ status: 'done', repeat: 'daily' }).additionalRecords, [])
  assert.equal(create({ status: 'done' }).record.completedAt, now)
  assert.deepEqual(update({ status: 'done', repeat: 'none' }, { previous: { ...previous(), repeatPattern: 'daily' } }).additionalRecords, [])
  assert.deepEqual(update({ title: '新名字' }, { previous: { ...previous(), repeatPattern: 'daily' } }).additionalRecords, [])
  assert.deepEqual(update({ status: 'done' }, { previous: { ...previous(), status: 'done', completedAt: 5, repeatPattern: 'daily' } }).additionalRecords, [])
})
