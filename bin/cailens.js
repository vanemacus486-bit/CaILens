#!/usr/bin/env node

// 裸敲 `cailens`：终端显示命令摘要，管道/脚本得到 JSON 帮助。`cailens open` 启动网页版。
import { execute, parseArgs, formatResult, errorResult, helpSummary } from './cli.js'
import { spawn } from 'node:child_process'
import { fileURLToPath } from 'node:url'
import { dirname, resolve } from 'node:path'
import { readFileSync } from 'node:fs'

const __dirname = dirname(fileURLToPath(import.meta.url))
const root = resolve(__dirname, '..')

const argv = process.argv.slice(2)
try {
  const { version } = JSON.parse(readFileSync(resolve(root, 'package.json'), 'utf-8'))
  if (argv.length === 1 && argv[0] === 'open') {
    const server = spawn('npx', ['vite', '--host', '0.0.0.0', '--open'], {
      cwd: root,
      stdio: 'inherit',
      shell: true,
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
