import { randomUUID } from 'node:crypto'
import { SourceError } from './cli-source.js'

export const todoFields = {
  title: 'Todo title (required on create)',
  description: 'Description (create default empty string)',
  status: 'todo, in_progress, or done (create default todo)',
  priority: 'high, medium, low, or none (create default medium)',
  category: 'accent, sage, sand, sky, rose, stone, or none',
  project: 'Active project ID; none clears it',
  list: 'Active todo list ID (create default default)',
  due: 'UTC milliseconds or ISO datetime with explicit offset; none clears it',
  starred: 'true or false (create default false)',
  'sort-order': 'Finite number (create default current maximum + 1)',
  repeat: 'daily or none (create default none)',
  domain: 'Domain string or none',
  goal: 'Goal ID string or none',
}

const colors = ['accent', 'sage', 'sand', 'sky', 'rose', 'stone']
const statuses = ['todo', 'in_progress', 'done']
const priorities = ['high', 'medium', 'low']
const bad = (message) => { throw new SourceError('INVALID_ARGUMENT', message) }
const object = value => value !== null && typeof value === 'object' && !Array.isArray(value)
const timestamp = value => Number.isSafeInteger(value) && Math.abs(value) <= 8640000000000000
const nonempty = value => typeof value === 'string' && value.trim().length > 0

function enumValue(value, values, field, nullable = false) {
  if (nullable && value === 'none') return null
  if (!values.includes(value)) bad(`${field} must be ${[...values, ...(nullable ? ['none'] : [])].join(', ')}`)
  return value
}

function listExists(source, id) {
  const found = source?.tables?.todoLists?.find(row => row.id === id)
  if (found?.deletedAt || (id !== 'default' && !found)) bad(`Active todo list not found: ${id}`)
}

function parseDue(value, parseTime) {
  if (value === 'none') return null
  if (!/^-?\d+$/.test(value) && !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(?::\d{2}(?:\.\d{1,3})?)?(?:Z|[+-]\d{2}:\d{2})$/.test(value)) {
    bad('due requires UTC milliseconds or an ISO datetime with explicit offset')
  }
  if (typeof parseTime !== 'function') bad('due requires parseTime')
  const parsed = parseTime(value)
  if (!timestamp(parsed)) bad('due must resolve to valid UTC milliseconds')
  return parsed
}

function validate(record) {
  if (!nonempty(record.id) || !nonempty(record.title) || !nonempty(record.listId)) bad('Todo requires nonempty id, title, and listId')
  if (typeof record.description !== 'string') bad('description must be a string')
  if (!statuses.includes(record.status)) bad('Invalid todo status')
  if (record.priority !== null && !priorities.includes(record.priority)) bad('Invalid todo priority')
  if (record.categoryId !== null && !colors.includes(record.categoryId)) bad('Invalid todo category')
  if (record.repeatPattern !== null && record.repeatPattern !== 'daily') bad('Invalid todo repeat pattern')
  for (const field of ['projectId', 'domain', 'goalId']) {
    if (record[field] !== null && !nonempty(record[field])) bad(`${field} must be a nonempty string or null`)
  }
  if (typeof record.isStarred !== 'boolean') bad('isStarred must be boolean')
  if (!Number.isFinite(record.sortOrder)) bad('sortOrder must be finite')
  for (const field of ['createdAt', 'updatedAt']) if (!timestamp(record[field])) bad(`${field} must be valid UTC milliseconds`)
  for (const field of ['dueDate', 'completedAt', 'archivedAt', 'deletedAt']) {
    if (record[field] != null && !timestamp(record[field])) bad(`${field} must be valid UTC milliseconds or null`)
  }
}

/** Build records only. The shared writer owns identity lookup, conflicts and persistence. */
export function buildTodo({ action, options = {}, source, previous, now, id, parseTime }) {
  if (!['create', 'update', 'archive', 'unarchive'].includes(action)) bad(`Unsupported todo builder action: ${action}`)
  if (!object(options)) bad('options must be an object')
  if (!timestamp(now)) bad('now must be valid UTC milliseconds')
  const creating = action === 'create'
  if (!creating && !object(previous)) bad(`${action} requires a previous todo`)
  for (const field of Object.keys(todoFields)) {
    if (options[field] !== undefined && typeof options[field] !== 'string') bad(`${field} must be a string`)
  }
  if ((action === 'archive' || action === 'unarchive') && Object.keys(todoFields).some(field => options[field] !== undefined)) {
    bad(`${action} does not accept todo fields`)
  }

  const record = creating ? {
    id: id ?? randomUUID(),
    listId: 'default',
    title: '',
    description: '',
    status: 'todo',
    priority: 'medium',
    domain: null,
    dueDate: null,
    sortOrder: 0,
    projectId: null,
    categoryId: null,
    createdAt: now,
    updatedAt: now,
    completedAt: null,
    repeatPattern: null,
    goalId: null,
    isStarred: false,
    archivedAt: null,
    deletedAt: null,
  } : {
    description: '', priority: 'medium', domain: null, dueDate: null, projectId: null, categoryId: null,
    completedAt: null, repeatPattern: null, goalId: null, archivedAt: null,
    ...previous,
    listId: previous.listId ?? 'default',
    isStarred: previous.isStarred ?? false,
  }

  if (creating) {
    if (options['sort-order'] === undefined) {
      const todos = source?.tables?.todos ?? []
      if (todos.some(todo => !Number.isFinite(todo.sortOrder))) bad('Existing todo sortOrder must be finite')
      record.sortOrder = todos.reduce((max, todo) => Math.max(max, todo.sortOrder), -Infinity) + 1
      if (todos.length === 0) record.sortOrder = 0
    }
    if (options.list === undefined) listExists(source, 'default')
  }

  if (action === 'archive') {
    if (record.status !== 'done') bad('Only done todos can be archived')
    record.archivedAt = record.archivedAt ?? now
  } else if (action === 'unarchive') {
    record.archivedAt = null
  } else {
    if (options.title !== undefined) record.title = options.title.trim()
    if (options.description !== undefined) record.description = options.description
    if (options.status !== undefined) record.status = enumValue(options.status, statuses, 'status')
    if (options.priority !== undefined) record.priority = enumValue(options.priority, priorities, 'priority', true)
    if (options.category !== undefined) record.categoryId = enumValue(options.category, colors, 'category', true)
    if (options.repeat !== undefined) record.repeatPattern = enumValue(options.repeat, ['daily'], 'repeat', true)
    for (const [option, field] of [['project', 'projectId'], ['list', 'listId'], ['domain', 'domain'], ['goal', 'goalId']]) {
      if (options[option] === undefined) continue
      if (!nonempty(options[option]) || (option === 'list' && options[option] === 'none')) bad(`${option} requires a nonempty ID or string`)
      record[field] = options[option] === 'none' ? null : options[option]
    }
    if (options.project !== undefined && record.projectId !== null && !source?.tables?.projects?.some(row => row.id === record.projectId && !row.deletedAt)) {
      bad(`Active project not found: ${record.projectId}`)
    }
    if (options.list !== undefined) listExists(source, record.listId)
    if (options.due !== undefined) record.dueDate = parseDue(options.due, parseTime)
    if (options.starred !== undefined) record.isStarred = enumValue(options.starred, ['true', 'false'], 'starred') === 'true'
    if (options['sort-order'] !== undefined) {
      if (!options['sort-order'].trim() || !Number.isFinite(Number(options['sort-order']))) bad('sort-order must be a finite number')
      record.sortOrder = Number(options['sort-order'])
    }
    if (record.status === 'done') {
      if (creating || previous.status !== 'done') record.completedAt = now
    } else {
      record.completedAt = null
      record.archivedAt = null
    }
  }
  record.updatedAt = now
  validate(record)

  const additionalRecords = []
  if (action === 'update' && previous.status !== 'done' && record.status === 'done' && record.repeatPattern === 'daily') {
    const nextDate = new Date(record.dueDate ?? now)
    if (record.dueDate === null) nextDate.setHours(0, 0, 0, 0)
    nextDate.setDate(nextDate.getDate() + 1)
    const next = {
      ...record,
      id: randomUUID(),
      status: 'todo',
      dueDate: nextDate.getTime(),
      createdAt: now,
      updatedAt: now,
      completedAt: null,
      archivedAt: null,
      deletedAt: null,
    }
    validate(next)
    additionalRecords.push(next)
  }
  return { record, additionalRecords }
}
