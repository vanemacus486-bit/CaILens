// 注入 shim 的回归测试（无需真机）：
//   node android/shim-smoke.mjs
// 从 MainActivity.java 里取出 SHIM 常量，在 jsdom 里模拟一次 <a download> Blob 下载，
// 断言它被改写成 CailensHost.saveBase64(文件名, MIME, base64)。
import { JSDOM } from 'jsdom'
import { readFileSync } from 'node:fs'
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const here = dirname(fileURLToPath(import.meta.url))
const java = readFileSync(resolve(here, 'src/com/vanemacus/cailens/MainActivity.java'), 'utf8')
const m = java.match(/private static final String SHIM =([\s\S]*?);\n\n/)
const parts = [...m[1].matchAll(/"((?:[^"\\]|\\.)*)"/g)].map(x => JSON.parse('"' + x[1] + '"'))
const shim = parts.join('')
console.log('shim length:', shim.length)

const dom = new JSDOM('<!doctype html><html><body></body></html>', { url: 'https://cailens.local/', runScripts: 'outside-only' })
const w = dom.window
const calls = []
w.CailensHost = {
  saveBase64: (n, t, b) => { calls.push(['saveBase64', n, t, b]); return n },
  setDarkMode: (v) => calls.push(['setDarkMode', v]),
  toast: (s) => calls.push(['toast', s]),
}
w.fetch = async () => ({ blob: async () => new w.Blob(['{"a":1}'], { type: 'application/json' }) })
w.eval(shim)
w.eval(shim) // 幂等性：重复注入不应重复打补丁

const a = w.document.createElement('a')
a.setAttribute('download', 'cailens-export.json')
a.href = 'blob:https://cailens.local/abc'
a.click()

await new Promise(r => setTimeout(r, 300))
w.document.documentElement.classList.add('dark')
await new Promise(r => setTimeout(r, 50))

const b64 = Buffer.from('{"a":1}').toString('base64')
const save = calls.find(c => c[0] === 'saveBase64')
console.log('calls        :', JSON.stringify(calls))
console.log('save ok      :', !!save && save[1] === 'cailens-export.json' && save[2] === 'application/json' && save[3] === b64)
process.exit(save && save[3] === b64 ? 0 : 1)
