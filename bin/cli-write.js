import { mkdir, readFile } from 'node:fs/promises'
import path from 'node:path'
import { randomUUID } from 'node:crypto'
import { checkPath, SourceError } from './cli-source.js'
import { withWriteSource, atomicWrite, sourceMetadata } from './cli-write-io.js'

export const mutationCommands = ['event-create', 'event-update', 'event-delete', 'event-restore']
const colors = ['accent', 'sage', 'sand', 'sky', 'rose', 'stone']
const bad = (message) => { throw new SourceError('INVALID_ARGUMENT', message) }
const conflict = (message) => { throw new SourceError('WRITE_CONFLICT', message) }

function typedData(raw, startTime, endTime) {
  if (raw === 'none') return undefined
  let data
  try { data = JSON.parse(raw) } catch { bad('typed-data must be a JSON object or none') }
  if (!data || typeof data !== 'object' || Array.isArray(data)) bad('typed-data must be an object')
  const keys = {
    sleep: ['type', 'sleepType', 'quality', 'hasNightmare', 'hasAwakening'],
    meal: ['type', 'mealOrder', 'foodTags', 'source'],
    hygiene: ['type', 'activity'],
  }
  if (typeof data.type !== 'string' || !Object.hasOwn(keys, data.type) || Object.keys(data).some(key => !keys[data.type].includes(key))) bad('Invalid typed-data type or fields')
  if (data.type === 'sleep') {
    if (!['main', 'nap', 'insomnia'].includes(data.sleepType)) bad('sleepType must be main, nap, or insomnia')
    if (data.quality !== undefined && ![1, 2, 3, 4, 5].includes(data.quality)) bad('quality must be 1..5')
    for (const key of ['hasNightmare', 'hasAwakening']) if (data[key] !== undefined && typeof data[key] !== 'boolean') bad(`${key} must be boolean`)
    return { ...data, bedtime: startTime, wakeTime: endTime }
  }
  if (data.type === 'meal') {
    if (!['breakfast', 'lunch', 'dinner', 'night_snack'].includes(data.mealOrder) || !['home', 'takeout', 'dine_in', 'convenience'].includes(data.source)) bad('Invalid mealOrder or source')
    if (!Array.isArray(data.foodTags) || data.foodTags.some(tag => !['protein', 'staple', 'vegetable', 'fruit', 'caffeine', 'sugar', 'alcohol', 'fried'].includes(tag))) bad('Invalid foodTags')
  }
  if (data.type === 'hygiene' && (typeof data.activity !== 'string' || !data.activity.trim())) bad('hygiene requires activity')
  return data
}

function buildEvent(command, options, source, now, parseTime) {
  const creating = command === 'event-create'
  const previous = source.tables.events.find(row => row.id === options.id)
  if (creating && previous) conflict(`Event ID already exists: ${options.id}`)
  if (!creating && !previous) throw new SourceError('NOT_FOUND', `Event not found: ${options.id}`)
  if (options['if-updated-at'] !== undefined && previous?.updatedAt !== Number(options['if-updated-at'])) conflict('Event changed; read it again before retrying')
  if (previous?.deletedAt && command === 'event-update') conflict('Event is deleted; restore it before updating')
  const event = creating ? { id: options.id ?? randomUUID(), title: options.title, startTime: parseTime(options.start), endTime: parseTime(options.end), color: options.category ?? 'stone', categoryId: options.category ?? 'stone', createdAt: now, updatedAt: now } : { ...previous }
  if (command === 'event-delete' || command === 'event-restore') {
    if (command === 'event-delete' && event.deletedAt) return { event, previous, changed: false }
    if (command === 'event-restore' && !event.deletedAt) return { event, previous, changed: false }
    if (command === 'event-delete') event.deletedAt = now
    else delete event.deletedAt
  } else {
    if (options.title !== undefined) event.title = options.title.trim()
    if (!event.title) bad('title must contain text')
    if (options.start !== undefined) event.startTime = parseTime(options.start)
    if (options.end !== undefined) event.endTime = parseTime(options.end)
    if (event.endTime <= event.startTime) bad('end must be later than start')
    if (options.category !== undefined) event.color = event.categoryId = options.category
    if (!colors.includes(event.categoryId)) bad(`category must be one of ${colors.join(', ')}`)
    for (const key of ['description', 'location', 'project']) {
      if (options[key] === undefined) continue
      const field = key === 'project' ? 'projectId' : key
      if (options[key] === 'none') delete event[field]
      else event[field] = options[key]
    }
    if (options.project && options.project !== 'none' && !source.tables.projects?.some(row => row.id === options.project && !row.deletedAt)) bad(`Active project not found: ${options.project}`)
    if (options['typed-data'] !== undefined) {
      event.typedData = typedData(options['typed-data'], event.startTime, event.endTime)
      event.typedKey = event.typedData?.type ?? null
      if (!event.typedData) delete event.typedData
    } else if (event.typedData?.type === 'sleep') {
      event.typedData = { ...event.typedData, bedtime: event.startTime, wakeTime: event.endTime }
    }
  }
  if (typeof event.id !== 'string' || !event.id.trim() || typeof event.title !== 'string' || !event.title.trim()) bad('Event must have a nonempty id and title')
  if (![event.startTime, event.endTime, event.createdAt, event.updatedAt].every(value => Number.isSafeInteger(value) && Math.abs(value) <= 8640000000000000)) bad('Event timestamps must be valid UTC milliseconds')
  if (!colors.includes(event.categoryId) || event.color !== event.categoryId) bad('Event color and categoryId must be the same supported category')
  if (event.typedData !== undefined) {
    // Validate known fields without discarding extensions on existing records.
    const fields = ['type', 'sleepType', 'quality', 'hasNightmare', 'hasAwakening', 'mealOrder', 'foodTags', 'source', 'activity']
    const data = Object.fromEntries(fields.filter(key => Object.hasOwn(event.typedData, key)).map(key => [key, event.typedData[key]]))
    typedData(JSON.stringify(data), event.startTime, event.endTime)
    if (event.typedKey != null && event.typedKey !== event.typedData.type) bad('Event typedKey must match typedData.type')
  } else if (event.typedKey != null) bad('Event typedKey requires typedData')
  const changed = creating || JSON.stringify(event) !== JSON.stringify(previous)
  if (changed) event.updatedAt = Math.max(now, (previous?.updatedAt ?? 0) + 1)
  return { event, previous, changed }
}

/** Single-event atomic writes; app watcher reloads the existing file format. */
export async function mutateEvent(command, options, { parseTime, now = Date.now, source: suppliedSource } = {}) {
  const scope = suppliedSource ? async (_options, operation) => operation(suppliedSource) : withWriteSource
  return scope(options, async source => {
    const { event, previous, changed } = buildEvent(command, options, source, now(), parseTime)
    const metadata = sourceMetadata(source)
    const result = { ok: true, command, source: metadata, data: { event, changed, dryRun: options['dry-run'] === 'true', persisted: false, undo: command === 'event-delete' ? { command: 'event-restore', id: event.id } : command === 'event-create' ? { command: 'event-delete', id: event.id } : null } }
    if (!changed || options['dry-run'] === 'true') return result
    let file = source.eventFiles.get(event.id)
    if (!file) {
      const date = new Date(event.startTime)
      const year = String(date.getFullYear())
      const month = String(date.getMonth() + 1).padStart(2, '0')
      const day = String(date.getDate()).padStart(2, '0')
      const dir = path.join(source.path, 'events', year, month)
      await checkPath(dir, true)
      await mkdir(dir, { recursive: true })
      // UUID filename avoids racing the desktop's numeric sequence allocator.
      file = path.join(dir, `${year}-${month}-${day}-cli-${randomUUID()}.json`)
    }
    await atomicWrite(file, JSON.stringify({ schemaVersion: 1, type: 'event', data: event }, null, 2) + '\n', async () => {
      if (previous) {
        await checkPath(file)
        const current = JSON.parse((await readFile(file, 'utf8')).replace(/^\uFEFF/, ''))
        if (JSON.stringify(current.data) !== JSON.stringify(previous)) conflict('Event changed on disk during write; read it again before retrying')
      }
    })
    result.data.persisted = true
    return result
  })
}
