import { readFile, mkdir } from 'node:fs/promises'
import path from 'node:path'
import { randomUUID } from 'node:crypto'
import { SourceError, checkPath } from './cli-source.js'
import { mutateEvent, mutationCommands as eventCommands } from './cli-write.js'
import { mutateRecord, recordCommands, recordConfig } from './cli-records.js'
import { withWriteSource, atomicWrite, compareFile, sourceMetadata, invalid } from './cli-write-io.js'

const supported = new Set([...eventCommands, ...recordCommands])
const object = value => value !== null && typeof value === 'object' && !Array.isArray(value)
const maxBytes = 1024 * 1024

export async function readBatch(file, input = process.stdin) {
  let content
  if (file === '-') {
    if (input.isTTY) invalid('batch file=- requires piped JSON on stdin')
    let size = 0
    const chunks = []
    for await (const chunk of input) {
      const buffer = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk)
      size += buffer.length
      if (size > maxBytes) invalid('Batch plan exceeds 1 MiB')
      chunks.push(buffer)
    }
    content = Buffer.concat(chunks).toString('utf8')
  } else {
    try { content = await readFile(file, 'utf8') } catch (error) {
      throw new SourceError('SOURCE_IO', `Reading batch plan failed: ${error.message}`, { cause: error })
    }
    if (Buffer.byteLength(content, 'utf8') > maxBytes) invalid('Batch plan exceeds 1 MiB')
  }
  try { return JSON.parse(content.replace(/^\uFEFF/, '')) } catch { invalid('Batch plan must be valid UTF-8 JSON') }
}

function validatePlan(plan) {
  if (!object(plan) || Object.keys(plan).some(key => !['version', 'operations'].includes(key))) invalid('Batch plan must contain only version and operations')
  if (plan.version !== 1) invalid('Batch plan version must be 1')
  if (!Array.isArray(plan.operations) || plan.operations.length < 1 || plan.operations.length > 100) invalid('Batch operations must contain 1..100 steps')
}

function stepError(error, details) {
  if (!(error instanceof Error)) error = new Error(String(error))
  error.details = details
  return error
}

function prepareStep(step, index, aliases, parseArgs) {
  if (!object(step) || Object.keys(step).some(key => !['command', 'as', 'options'].includes(key))) invalid('Each operation must contain command, optional as, and options only')
  if (!supported.has(step.command)) invalid(`Unsupported batch command: ${String(step.command)}`)
  if (!object(step.options)) invalid('Operation options must be a JSON object of strings')
  if (step.as !== undefined && (typeof step.as !== 'string' || !/^[A-Za-z][A-Za-z0-9_-]*$/.test(step.as) || aliases.has(step.as))) invalid(`Invalid or duplicate operation alias at index ${index}`)
  const options = {}
  for (const [key, value] of Object.entries(step.options)) {
    if (['source', 'format', 'dry-run'].includes(key)) invalid(`${key} is controlled by the batch, not individual operations`)
    if (typeof value !== 'string') invalid(`Operation option ${key} must be a string`)
    if (['id', 'project', 'list'].includes(key) && /^\$[A-Za-z][A-Za-z0-9_-]*$/.test(value)) {
      const reference = aliases.get(value.slice(1))
      if (!reference) invalid(`Unknown or forward alias: ${value}`)
      const required = key === 'project' ? 'project' : key === 'list' ? 'todo-list' : step.command.replace(/-(create|update|delete|restore|archive|unarchive)$/, '')
      if (reference.entity !== required) invalid(`Alias ${value} is ${reference.entity}, expected ${required}`)
      options[key] = reference.id
    } else options[key] = value
  }
  // Parsing is shared with individual commands: no second argument grammar.
  return parseArgs([step.command, ...Object.entries(options).map(([key, value]) => `${key}=${value}`)])
}

function materialize(source, command, result) {
  if (!result.data.changed) return null
  const isEvent = eventCommands.includes(command)
  const config = isEvent ? { table: 'events', resultKey: 'event' } : recordConfig(command)
  const record = result.data[config.resultKey]
  const rows = source.tables[config.table]
  const index = rows.findIndex(row => row.id === record.id)
  if (index < 0) rows.push(structuredClone(record))
  else rows[index] = structuredClone(record)
  rows.push(...structuredClone(result.data.additionalRecords ?? []))
  let file
  if (isEvent) {
    file = source.eventFiles.get(record.id)
    if (!file) {
      const date = new Date(record.startTime)
      const year = String(date.getFullYear())
      const month = String(date.getMonth() + 1).padStart(2, '0')
      const day = String(date.getDate()).padStart(2, '0')
      file = path.join(source.path, 'events', year, month, `${year}-${month}-${day}-cli-${randomUUID()}.json`)
      source.eventFiles.set(record.id, file)
    }
  } else file = path.join(source.path, `${config.table}.json`)
  const before = source.fileContents.get(file) ?? null
  const wrapper = isEvent ? { schemaVersion: 1, type: 'event' } : before === null ? { schemaVersion: 1, type: config.table } : JSON.parse(before.replace(/^\uFEFF/, ''))
  const content = JSON.stringify({ ...wrapper, data: isEvent ? record : rows }, null, 2) + '\n'
  source.fileContents.set(file, content)
  return { file, before, content, newDirectory: isEvent && before === null }
}

/** Preflight every operation in memory, then commit sequentially under one CLI lock. */
export async function executeBatch(plan, options, { parseArgs, parseTime, now = Date.now, commit = atomicWrite } = {}) {
  validatePlan(plan)
  return withWriteSource(options, async original => {
    const simulated = structuredClone(original)
    const aliases = new Map()
    const prepared = []
    for (let index = 0; index < plan.operations.length; index++) {
      const step = plan.operations[index]
      try {
        const parsed = prepareStep(step, index, aliases, parseArgs)
        const execute = eventCommands.includes(parsed.command) ? mutateEvent : mutateRecord
        const result = await execute(parsed.command, { ...parsed.options, 'dry-run': 'true' }, { parseTime, now, source: simulated })
        const change = materialize(simulated, parsed.command, result)
        const entity = eventCommands.includes(parsed.command) ? 'event' : recordConfig(parsed.command).entity
        const record = result.data[entity === 'todo-list' ? 'todoList' : entity]
        if (step.as !== undefined) aliases.set(step.as, { id: record.id, entity })
        prepared.push({ index, ...(step.as !== undefined ? { as: step.as } : {}), result, change })
      } catch (error) {
        throw stepError(error, { phase: 'preflight', failedIndex: index, applied: 0, results: [] })
      }
    }
    const dryRun = options['dry-run'] === 'true'
    const results = prepared.map(({ index, as, result }) => ({ index, ...(as !== undefined ? { as } : {}), result }))
    if (dryRun) return { ok: true, command: 'batch', source: sourceMetadata(original), data: { dryRun: true, total: results.length, applied: 0, results, atomic: false } }
    // Recheck the observed snapshot before the first write, including dependencies.
    try {
      for (const [file, content] of original.fileContents) await compareFile(file, content)
    } catch (error) {
      throw stepError(error, { phase: 'commit', failedIndex: 0, applied: 0, results: [] })
    }
    let applied = 0
    for (const item of prepared) {
      try {
        if (item.change) {
          const { file, before, content, newDirectory } = item.change
          if (newDirectory) {
            const dir = path.dirname(file)
            await checkPath(dir, true)
            await mkdir(dir, { recursive: true })
          }
          await commit(file, content, () => compareFile(file, before))
          item.result.data.persisted = true
        }
        item.result.data.dryRun = false
        applied++
      } catch (error) {
        const details = { phase: 'commit', failedIndex: item.index, applied, results: results.slice(0, applied), cause: { code: error.code ?? 'INTERNAL_ERROR', message: error.message } }
        if (applied > 0) throw stepError(new SourceError('BATCH_PARTIAL', 'Batch stopped during commit; inspect applied results before retrying'), details)
        throw stepError(error, details)
      }
    }
    return { ok: true, command: 'batch', source: sourceMetadata(original), data: { dryRun: false, total: results.length, applied, results, atomic: false } }
  })
}
