#!/usr/bin/env node

// 裸敲 `cailens`：终端显示命令摘要，管道/脚本得到 JSON 帮助。`cailens open` 启动网页版。
import { execute, parseArgs, formatResult, errorResult, helpSummary } from './cli.js'
import { spawn } from 'node:child_process'
import { fileURLToPath } from 'node:url'
import { dirname, resolve } from 'node:path'
import { readFileSync } from 'node:fs'
import { createRequire } from 'node:module'

const __dirname = dirname(fileURLToPath(import.meta.url))
const root = resolve(__dirname, '..')

const argv = process.argv.slice(2)
try {
  const metadata = JSON.parse(readFileSync(resolve(root, 'package.json'), 'utf-8'))
  const { version } = metadata
  const [major, minor] = process.versions.node.split('.').map(Number)
  if (major < 20 || (major === 20 && minor < 19)) {
    throw Object.assign(new Error('CaILens CLI 需要 Node.js >=20.19.0，请安装或升级 Node.js 后重试。'), { code: 'NODE_VERSION' })
  }
  if (argv.length === 1 && argv[0] === 'open' && metadata.cailensDesktopCli === 1) {
    if (!metadata.desktopExecutable) throw Object.assign(new Error('桌面 CLI 尚未注册，请在 CaILens 设置中重新开启命令行。'), { code: 'DESKTOP_NOT_REGISTERED' })
    const desktop = spawn(metadata.desktopExecutable, [], { detached: true, stdio: 'ignore', shell: false })
    desktop.on('error', (error) => {
      const result = errorResult(error)
      process.stderr.write(result.text)
      process.exitCode = result.exitCode
    })
    desktop.unref()
  } else if (argv.length === 1 && argv[0] === 'open') {
    // Resolve the installed dependency instead of letting npx download executable code.
    // An explicit Node process also handles Windows paths without a command shell.
    const require = createRequire(import.meta.url)
    let vite
    try {
      vite = resolve(dirname(require.resolve('vite/package.json')), 'bin/vite.js')
    } catch (cause) {
      throw Object.assign(new Error('本地 Vite 不可用，请先在项目目录安装依赖后重试。', { cause }), { code: 'WEB_RUNTIME_MISSING' })
    }
    const server = spawn(process.execPath, [vite, '--host', '127.0.0.1', '--open'], {
      cwd: root,
      stdio: 'inherit',
      shell: false,
      env: { ...process.env, FORCE_COLOR: '1' },
    })
    console.log(`\n  ✦ CaILens v${version}\n`)
    server.on('error', (error) => {
      const result = errorResult(error)
      process.stderr.write(result.text)
      process.exitCode = result.exitCode
    })
    server.on('exit', (code) => { process.exitCode = code ?? 1 })
  } else if (argv.length === 0) {
    // 交互终端给人看摘要；被管道/脚本调用时保持 JSON 契约。
    if (process.stdout.isTTY) {
      process.stdout.write(helpSummary(version))
    } else {
      process.stdout.write(formatResult(await execute(parseArgs(['help']), { version })))
    }
  } else {
    const parsed = parseArgs(argv)
    const result = await execute(parsed, { version })
    process.stdout.write(formatResult(result, parsed.options.format))
  }
} catch (error) {
  const result = errorResult(error)
  process.stderr.write(result.text)
  process.exitCode = result.exitCode
}
