import test from 'node:test'
import assert from 'node:assert/strict'
import { cp, mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises'
import { spawnSync } from 'node:child_process'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'

const sourceBin = fileURLToPath(new URL('../', import.meta.url))

async function fixture(t, metadata = {}) {
  const root = await mkdtemp(join(tmpdir(), 'cailens open & spaces-'))
  t.after(() => rm(root, { recursive: true, force: true }))
  await cp(sourceBin, join(root, 'bin'), { recursive: true, filter: path => !path.includes('__tests__') })
  await writeFile(join(root, 'package.json'), JSON.stringify({ type: 'module', version: '4.0.0', ...metadata }))
  return root
}

function open(root) {
  return spawnSync(process.execPath, [join(root, 'bin/cailens.js'), 'open'], {
    cwd: tmpdir(), encoding: 'utf8', timeout: 10_000,
    env: { ...process.env, PATH: '', NODE_PATH: '' },
  })
}

test('web open runs installed Vite with Node, loopback binding and forwards its exit code', async t => {
  const root = await fixture(t)
  const vite = join(root, 'node_modules/vite')
  await mkdir(join(vite, 'bin'), { recursive: true })
  await writeFile(join(vite, 'package.json'), JSON.stringify({ name: 'vite', type: 'module', exports: { './package.json': './package.json' } }))
  await writeFile(join(vite, 'bin/vite.js'), `console.log(JSON.stringify({ args: process.argv.slice(2), cwd: process.cwd(), execPath: process.execPath })); process.exitCode = 7`)
  const result = open(root)
  assert.ifError(result.error)
  assert.equal(result.status, 7, result.stderr)
  const output = result.stdout.split(/\r?\n/).find(line => line.startsWith('{'))
  assert.deepEqual(JSON.parse(output), { args: ['--host', '127.0.0.1', '--open'], cwd: root, execPath: process.execPath })
})

test('web open fails visibly without installed Vite rather than downloading an executable', async t => {
  const result = open(await fixture(t))
  assert.ifError(result.error)
  assert.notEqual(result.status, 0)
  assert.match(result.stderr, /WEB_RUNTIME_MISSING/)
})

test('desktop open still requires registration before starting a process', async t => {
  const result = open(await fixture(t, { cailensDesktopCli: 1 }))
  assert.ifError(result.error)
  assert.notEqual(result.status, 0)
  assert.match(result.stderr, /DESKTOP_NOT_REGISTERED/)
})
