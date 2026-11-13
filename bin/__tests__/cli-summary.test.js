import test from 'node:test'
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { commands, helpSummary } from '../cli.js'

const root = fileURLToPath(new URL('../../', import.meta.url))
const entry = join(root, 'bin', 'cailens.js')

test('terminal summary documents every command and the open launcher', () => {
  const text = helpSummary('9.9.9')
  assert.match(text, /CaILens CLI v9\.9\.9/)
  for (const name of Object.keys(commands)) assert.ok(text.includes(name), `missing ${name}`)
  assert.ok(text.includes('open'))
  assert.ok(text.includes('cailens help <command>'))
})

test('bare cailens in a pipe stays a JSON help response instead of opening the web app', async (t) => {
  const dir = await mkdtemp(join(tmpdir(), 'cailens-bare-'))
  t.after(() => rm(dir, { recursive: true, force: true }))
  const result = spawnSync(process.execPath, [entry], {
    cwd: dir, encoding: 'utf8', timeout: 15000, shell: false,
    env: { ...process.env, CAILENS_SOURCE: '', CAILENS_CONFIG: join(dir, 'missing.json') },
  })
  assert.ifError(result.error)
  assert.equal(result.status, 0, result.stderr)
  assert.equal(result.stderr, '')
  const output = JSON.parse(result.stdout)
  assert.equal(output.ok, true)
  assert.equal(output.command, 'help')
  assert.equal(typeof output.data.commands, 'object')
})
