import test from 'node:test'
import assert from 'node:assert/strict'
import { execute, parseArgs, parseTime } from '../cli.js'

test('unknown inherited command and option names are rejected', () => {
  for (const name of ['constructor', 'toString', '__proto__']) {
    assert.throws(() => parseArgs([name]), { code: 'INVALID_ARGUMENT' })
    assert.throws(() => parseArgs(['help', name]), { code: 'INVALID_ARGUMENT' })
    assert.throws(() => parseArgs(['events', `${name}=x`]), { code: 'INVALID_ARGUMENT' })
  }
})

test('invalid clock times do not normalize into a different day', () => {
  for (const value of ['2026-11-02T24:00:00Z', '2026-11-02T25:00:00Z', '2026-11-02T23:60:00Z', '2026-11-02T23:59:60Z']) {
    assert.throws(() => parseTime(value), { code: 'INVALID_ARGUMENT' })
  }
})

test('event-only exports report unavailable context sections as null', async () => {
  const source = { kind: 'json-export', path: '/events.json', tables: { events: [] }, limitations: ['Events only'] }
  const result = await execute(parseArgs(['context']), { load: async () => source })
  assert.equal(result.data.openTodos, null)
  assert.equal(result.data.categories, null)
  assert.deepEqual(result.source.limitations, ['Events only'])
  await assert.rejects(execute(parseArgs(['todos']), { load: async () => source }), { code: 'TABLE_NOT_FOUND' })
})

test('foreign key filters never confuse a record ID with category/project IDs', async () => {
  const source = { kind: 'snapshot', path: '/snapshot.json', tables: {
    events: [{ id: 'p1', startTime: 1, endTime: 2, categoryId: 'sage', projectId: 'p2' }],
    projects: [{ id: 'p1', categoryId: 'sage' }, { id: 'p2', categoryId: 'sage' }],
  } }
  const run = (args) => execute(parseArgs(args), { load: async () => source })
  assert.equal((await run(['events', 'project=p1'])).data.total, 0)
  assert.equal((await run(['events', 'category=p1'])).data.total, 0)
  assert.deepEqual((await run(['projects', 'project=p1'])).data.items.map(row => row.id), ['p1'])
})
