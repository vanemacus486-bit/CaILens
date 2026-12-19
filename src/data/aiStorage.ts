import { getAdapterSync } from './adapterFactory'
import { createDirAll, readTextFile, writeTextFile } from './tauriFs'

const prefix = 'cailens:ai:'
const pending = new Map<string, Promise<unknown>>()

function storageDir(): string | null {
  const root = getAdapterSync().storagePath
  return root ? `${root.replace(/[\\/]+$/, '')}/ai` : null
}

export async function readAiRecord(name: string): Promise<unknown> {
  try {
    const dir = storageDir()
    const raw = dir ? await readTextFile(`${dir}/${name}.json`) : localStorage.getItem(prefix + name)
    return raw === null ? null : JSON.parse(raw)
  } catch (error) {
    // Tauri forwards the OS error number. Only an absent file is an empty result.
    if (typeof error === 'string' && /^FS_READ: .*\(os error 2\)$/.test(error)) return null
    // On Windows, an absent parent directory has its own error number.
    if (typeof error === 'string' && navigator.userAgent.includes('Windows') &&
        /^FS_READ: .*\(os error 3\)$/.test(error)) return null
    // eslint-disable-next-line preserve-caught-error -- Filesystem failures can disclose the private data path.
    throw new Error('AI_STORAGE_READ')
  }
}

export async function writeAiRecord(name: string, value: unknown): Promise<void> {
  try {
    const dir = storageDir()
    const content = JSON.stringify(value)
    if (dir) {
      await createDirAll(dir)
      await writeTextFile(`${dir}/${name}.json`, content)
    } else {
      localStorage.setItem(prefix + name, content)
    }
  } catch {
    throw new Error('AI_STORAGE_WRITE')
  }
}

export async function withAiRecordLock<T>(name: string, work: () => Promise<T>): Promise<T> {
  const lock = prefix + name
  if (navigator.locks) return navigator.locks.request(lock, work)

  const previous = pending.get(lock)
  const result = (previous ? previous.catch(() => undefined) : Promise.resolve()).then(work)
  pending.set(lock, result)
  try {
    return await result
  } finally {
    if (pending.get(lock) === result) pending.delete(lock)
  }
}
