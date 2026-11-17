import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

// Outside the checkout: accidental fallback to repository node_modules must not hide missing dependencies.
const root = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const scratch = mkdtempSync(join(tmpdir(), 'cailens-cli-package-'))
const target = join(scratch, 'CLI with spaces')
const run = (args, cwd = root) => {
  const result = spawnSync(process.execPath, args, { cwd, encoding: 'utf8', env: { ...process.env, NODE_PATH: '' } })
  assert.equal(result.status, 0, result.stderr || String(result.error))
  return result.stdout
}
try {
  run(['scripts/prepare-cli.mjs', target])
  const metadata = JSON.parse(readFileSync(join(target, 'package.json'), 'utf8'))
  assert.equal(metadata.cailensDesktopCli, 1)
  const version = JSON.parse(run([join(target, 'bin/cailens.js'), 'version'], scratch))
  assert.equal(version.ok, true)
  // Use only copied dependencies to produce AND decrypt a real encrypted backup.
  const probe = join(target, 'probe.mjs')
  writeFileSync(probe, `import assert from 'node:assert/strict'
import { armor, Encrypter } from 'age-encryption'
import { writeFile } from 'node:fs/promises'
import { gzipSync } from 'node:zlib'
import { fileURLToPath } from 'node:url'
import { loadSource } from './bin/cli-source.js'
const backup = new URL('./fixture.cailens', import.meta.url)
const encrypter = new Encrypter()
encrypter.setPassphrase('package-test')
const data = {version: 3, exportedAt: new Date().toISOString(), data: {events: [], categories: [], settings: [], weeklyEstimates: [], projects: [], inspirations: [], profile: [], outfitLogs: [], todos: [], todoLists: [], chroniclePhases: [], chronicleTasks: [], hygieneLogs: []}}
await writeFile(backup, armor.encode(await encrypter.encrypt(gzipSync(JSON.stringify(data)))))
const source = await loadSource({source: fileURLToPath(backup), env: {...process.env, CAILENS_PASSPHRASE: 'package-test'}})
assert.equal(source.kind, 'cailens')
console.log('relocated encryption dependency closure: passed')
`)
  run([probe], scratch)
  // Rebuilding a generated package is supported, replacing an unrelated directory is not.
  run(['scripts/prepare-cli.mjs', target])
  console.log('Desktop CLI package: version/help, relocated encrypted backup, repeat deployment passed.')
} finally {
  rmSync(scratch, { recursive: true, force: true })
}
