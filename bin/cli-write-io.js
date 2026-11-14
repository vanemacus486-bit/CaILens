import { open, readFile, rename, unlink } from 'node:fs/promises'
import path from 'node:path'
import { randomUUID } from 'node:crypto'
import { checkPath, loadSource, SourceError } from './cli-source.js'

export const invalid = message => { throw new SourceError('INVALID_ARGUMENT', message) }
export const conflict = message => { throw new SourceError('WRITE_CONFLICT', message) }
export const colors = ['accent', 'sage', 'sand', 'sky', 'rose', 'stone']
export const sourceMetadata = source => ({ kind: source.kind, path: source.path, exportedAt: null, limitations: source.limitations })

async function removeTemp(file) {
  try { await unlink(file) } catch (error) { if (error.code !== 'ENOENT') throw error }
}

export async function withWriteSource(options, operation) {
  const initial = await loadSource({ source: options.source })
  if (initial.kind !== 'directory') throw new SourceError('SOURCE_READ_ONLY', 'Writes require a desktop storage directory; exports and backups remain read-only')
  const lockPath = path.join(initial.path, '.cailens-cli.lock')
  let lock
  try { lock = await open(lockPath, 'wx') } catch (error) {
    if (error.code === 'EEXIST') conflict(`Another CLI write is running or left a lock: ${lockPath}. Check running CLI processes before removing a stale lock.`)
    throw new SourceError('SOURCE_IO', `Cannot acquire write lock: ${error.message}`, { cause: error })
  }
  try {
    await lock.writeFile(JSON.stringify({ pid: process.pid, createdAt: new Date().toISOString() }))
    return await operation(await loadSource({ source: initial.path }))
  } finally {
    await lock.close()
    await unlink(lockPath)
  }
}

/** Non-JSON temporary files are ignored by the desktop scanner. */
export async function atomicWrite(file, content, validateCurrent) {
  const temp = `${file}.${randomUUID()}.tmp`
  let handle
  try {
    await checkPath(file, true)
    handle = await open(temp, 'wx')
    await handle.writeFile(content)
    await handle.sync()
    await handle.close()
    handle = undefined
    await validateCurrent()
    await rename(temp, file)
  } catch (error) {
    if (error instanceof SourceError) throw error
    throw new SourceError('SOURCE_IO', `Writing ${file} failed: ${error.message}`, { cause: error })
  } finally {
    if (handle) await handle.close()
    await removeTemp(temp)
  }
}

export async function compareFile(file, expectedContent) {
  await checkPath(file, true)
  let current
  try { current = await readFile(file, 'utf8') } catch (error) {
    if (error.code !== 'ENOENT') throw error
    current = null
  }
  if (current !== expectedContent) conflict('Storage file changed during write; read it again before retrying')
}
