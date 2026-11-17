import { cpSync, existsSync, mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

// Build a relocatable production CLI. Do not bundle Vite, application fonts or UI dependencies.
const root = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const destination = resolve(process.argv[2] ?? join(root, 'src-tauri/resources/cli'))
const stage = `${destination}.building-${process.pid}`
const pkg = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8'))
const dependencies = { 'age-encryption': pkg.dependencies['age-encryption'] }

// Windows scanners/indexers can retain a delete-pending directory handle briefly.
// Bound retries; persistent locks still fail with the original OS error.
function retryFileOperation(operation) {
  for (let attempt = 0; ; attempt++) {
    try { return operation() } catch (error) {
      if (!['EPERM', 'EBUSY', 'EACCES', 'ENOTEMPTY'].includes(error.code) || attempt >= 20) throw error
      Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 100)
    }
  }
}

function packageDirectory(name, from) {
  // Walk Node's actual lookup paths: exports may intentionally hide package.json.
  const lookup = createRequire(join(from, 'package.json')).resolve.paths(name) ?? []
  for (const directory of lookup) {
    const candidate = join(directory, name)
    if (existsSync(join(candidate, 'package.json'))) return candidate
  }
  throw new Error(`CLI dependency not installed: ${name} (from ${from})`)
}

function copyDependency(name, from, into, ancestors = new Map()) {
  const source = packageDirectory(name, from)
  if (ancestors.get(name) === source) return
  const target = join(into, 'node_modules', name)
  const next = new Map(ancestors).set(name, source)
  const metadata = JSON.parse(readFileSync(join(source, 'package.json'), 'utf8'))
  // Include package metadata, JS, WASM and licenses; nested dependencies are copied by resolution.
  cpSync(source, target, { recursive: true, filter: sourcePath => !sourcePath.slice(source.length).split(/[\\/]/).includes('node_modules') })
  for (const dependency of Object.keys(metadata.dependencies ?? {})) copyDependency(dependency, source, target, next)
}

try {
  mkdirSync(join(stage, 'bin'), { recursive: true })
  for (const file of readdirSync(join(root, 'bin'))) {
    if (file.endsWith('.js')) cpSync(join(root, 'bin', file), join(stage, 'bin', file))
  }
  writeFileSync(join(stage, 'package.json'), `${JSON.stringify({ name: 'cailens-desktop-cli', version: pkg.version, type: 'module', private: true, engines: { node: '>=20.19.0' }, dependencies, cailensDesktopCli: 1 }, null, 2)}\n`)
  for (const name of Object.keys(dependencies)) copyDependency(name, root, stage)
  cpSync(join(root, 'LICENSE'), join(stage, 'LICENSE'))
  // Destination is a generated build directory only; never remove arbitrary CLI arguments.
  if (existsSync(destination)) {
    const marker = JSON.parse(readFileSync(join(destination, 'package.json'), 'utf8'))
    if (marker.cailensDesktopCli !== 1) throw new Error(`Refusing to replace a non-generated directory: ${destination}`)
    // Preserve the directory identity: Tauri/watchers can hold its Windows handle.
    // Remove only contents from a verified generated package, including stale deps.
    for (const entry of readdirSync(destination)) {
      retryFileOperation(() => rmSync(join(destination, entry), { recursive: true, maxRetries: 5, retryDelay: 100 }))
    }
  }
  mkdirSync(destination, { recursive: true })
  retryFileOperation(() => cpSync(stage, destination, { recursive: true }))
  console.log(`Prepared desktop CLI ${pkg.version}: ${destination} (Node.js >=20.19.0 required)`)
} finally {
  if (existsSync(stage)) rmSync(stage, { recursive: true })
}
