import path from 'node:path'
import { randomUUID } from 'node:crypto'
import { isDeepStrictEqual } from 'node:util'
import { SourceError } from './cli-source.js'
import { withWriteSource, atomicWrite, compareFile, sourceMetadata, invalid, conflict, colors } from './cli-write-io.js'
import { buildTodo } from './cli-todo.js'

export const projectFields = {
  name: 'Project name (required on create)', category: 'accent, sage, sand, sky, rose, or stone (required on create)',
  description: 'Description; none clears it', 'daily-repeat': 'true or false (create default false)',
  'sort-order': 'Finite number (default current maximum + 1)',
}
export const listFields = {
  name: 'List name (required on create)', category: 'accent, sage, sand, sky, rose, stone, or none (default none)',
  'sort-order': 'Finite number (default current maximum + 1)',
}
export const recordCommands = [
  ...['create', 'update', 'delete', 'restore', 'archive', 'unarchive'].map(action => `project-${action}`),
  ...['create', 'update', 'delete', 'restore', 'archive', 'unarchive'].map(action => `todo-${action}`),
  ...['create', 'update', 'delete', 'restore'].map(action => `todo-list-${action}`),
]
export const recordConfig = command => {
  if (command.startsWith('todo-list-')) return { entity: 'todo-list', table: 'todoLists', action: command.slice(10), fields: listFields, resultKey: 'todoList' }
  if (command.startsWith('project-')) return { entity: 'project', table: 'projects', action: command.slice(8), fields: projectFields, resultKey: 'project' }
  return { entity: 'todo', table: 'todos', action: command.slice(5), resultKey: 'todo' }
}
const timestamp = value => Number.isSafeInteger(value) && Math.abs(value) <= 8640000000000000
const byMaxOrder = rows => {
  if (rows.length === 0) return 0
  if (rows.some(row => !Number.isFinite(row.sortOrder))) invalid('Existing sortOrder must be finite')
  return rows.reduce((max, row) => Math.max(max, row.sortOrder), -Infinity) + 1
}
const bool = (value, field) => { if (!['true', 'false'].includes(value)) invalid(`${field} must be true or false`); return value === 'true' }
const order = value => { if (!value.trim() || !Number.isFinite(Number(value))) invalid('sort-order must be a finite number'); return Number(value) }

function buildProjectOrList({ table, action, options, previous, source, now, id }) {
  const creating = action === 'create'
  const project = table === 'projects'
  const record = creating ? {
    id, name: '', categoryId: project ? options.category : null, sortOrder: byMaxOrder(source.tables[table]),
    createdAt: now, updatedAt: now, deletedAt: null,
    ...(project ? { status: 'active', description: '', totalMinutes: 0, eventCount: 0, useCount: 0, lastUsedAt: now, dailyRepeat: false } : {}),
  } : { ...previous }
  if (options.name !== undefined) record.name = options.name.trim()
  if (options.category !== undefined) record.categoryId = !project && options.category === 'none' ? null : options.category
  if (options['sort-order'] !== undefined) record.sortOrder = order(options['sort-order'])
  if (project) {
    if (options.description !== undefined) record.description = options.description === 'none' ? '' : options.description
    if (options['daily-repeat'] !== undefined) record.dailyRepeat = bool(options['daily-repeat'], 'daily-repeat')
    if (action === 'archive' && record.status !== 'archived') { record.status = 'archived'; record.archivedAt = now }
    if (action === 'unarchive') { record.status = 'active'; delete record.archivedAt }
    if (!['active', 'archived'].includes(record.status)) invalid('Invalid project status')
  }
  if (typeof record.name !== 'string' || !record.name.trim()) invalid('name must contain text')
  if (!(colors.includes(record.categoryId) || !project && record.categoryId === null)) invalid('Invalid category')
  if (!Number.isFinite(record.sortOrder)) invalid('Invalid sortOrder')
  return { record, additionalRecords: [] }
}

export async function mutateRecord(command, options, { parseTime, now = Date.now, source: suppliedSource } = {}) {
  const config = recordConfig(command)
  const { table, action, entity, resultKey } = config
  const scope = suppliedSource ? async (_options, operation) => operation(suppliedSource) : withWriteSource
  return scope(options, async source => {
    const rows = source.tables[table]
    if (!rows) throw new SourceError('TABLE_NOT_FOUND', `Table unavailable: ${table}`)
    const file = path.join(source.path, `${table}.json`)
    const previous = rows.find(row => row.id === options.id)
    const creating = action === 'create'
    if (creating && previous) conflict(`Record ID already exists: ${options.id}`)
    if (!creating && !previous) throw new SourceError('NOT_FOUND', `Record not found: ${options.id}`)
    if (options['if-updated-at'] !== undefined && previous?.updatedAt !== Number(options['if-updated-at'])) conflict('Record changed; read it again before retrying')
    if (previous?.deletedAt && !['delete', 'restore'].includes(action)) conflict('Record is deleted; restore it before updating')
    if (entity === 'todo-list' && previous?.id === 'default' && action === 'delete') invalid('The default list must remain available')
    if (entity === 'todo-list' && action === 'delete' && !previous.deletedAt && source.tables.todos.some(row => !row.deletedAt && (row.listId ?? 'default') === previous.id)) {
      invalid('List still contains active todos; move or soft-delete them before deleting the list')
    }
    if (entity === 'todo' && action === 'restore' && previous.deletedAt) {
      const listId = previous.listId ?? 'default'
      const list = source.tables.todoLists.find(row => row.id === listId)
      if (list?.deletedAt || listId !== 'default' && !list) invalid('Restore the todo list before restoring this todo')
    }
    const time = now()
    let record, additionalRecords = []
    if (action === 'delete' || action === 'restore') {
      record = { ...previous }
      if (action === 'delete' && !record.deletedAt) record.deletedAt = time
      if (action === 'restore' && record.deletedAt) delete record.deletedAt
    } else {
      const builder = entity === 'todo' ? buildTodo : buildProjectOrList
      ;({ record, additionalRecords } = builder({ ...config, options, previous, source, now: time, id: options.id ?? randomUUID(), parseTime }))
      if (previous) record.updatedAt = previous.updatedAt // semantic no-op keeps the original revision
    }
    if (typeof record.id !== 'string' || !record.id.trim()) invalid('Record requires a nonempty ID')
    for (const key of ['createdAt', 'updatedAt']) if (!timestamp(record[key])) invalid(`${key} must be valid UTC milliseconds`)
    const changed = creating || !isDeepStrictEqual(record, previous) || additionalRecords.length > 0
    if (changed) record.updatedAt = Math.max(time, (previous?.updatedAt ?? 0) + 1)
    const data = { [resultKey]: record, additionalRecords, changed, dryRun: options['dry-run'] === 'true', persisted: false,
      undo: action === 'delete' ? { command: `${entity}-restore`, id: record.id } : action === 'create' ? { command: `${entity}-delete`, id: record.id } : null,
      effects: entity === 'project' && action === 'delete' ? 'Linked events and todos are retained; restore the project to make the association visible again' : null,
    }
    const result = { ok: true, command, source: sourceMetadata(source), data }
    if (!changed || data.dryRun) return result
    const nextRows = creating ? [...rows, record] : rows.map(row => row.id === record.id ? record : row)
    const ids = new Set(nextRows.map(row => row.id))
    for (const extra of additionalRecords) {
      if (ids.has(extra.id)) conflict('Generated repeat ID already exists')
      ids.add(extra.id)
      nextRows.push(extra)
    }
    const previousContent = source.fileContents.get(file) ?? null
    const wrapper = previousContent === null ? { schemaVersion: 1, type: table } : JSON.parse(previousContent.replace(/^\uFEFF/, ''))
    const content = JSON.stringify({ ...wrapper, data: nextRows }, null, 2) + '\n'
    await atomicWrite(file, content, () => compareFile(file, previousContent))
    data.persisted = true
    return result
  })
}
