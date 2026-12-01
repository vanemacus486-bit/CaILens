// Android 外壳冒烟测试（无需真机）：
//   node android/smoke.mjs
// 在 jsdom 里加载 dist 入口，并用 fetch 模拟 MainActivity.shouldInterceptRequest 的
// 「https://cailens.local → assets」映射，确认无 Tauri 运行时也能首屏渲染。
// 退出码 0 = 首屏有内容。
import { JSDOM, VirtualConsole } from 'jsdom'
import { readFileSync } from 'node:fs'
import { readFile } from 'node:fs/promises'
import { pathToFileURL } from 'node:url'
import { resolve } from 'node:path'

import { dirname } from 'node:path'
import { fileURLToPath } from 'node:url'

// 仓库根目录（本文件在 android/ 下）
const root = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const html = readFileSync(resolve(root, 'dist/index.html'), 'utf8')
const entry = html.match(/src="\.\/(assets\/index-[^"]+\.js)"/)[1]

const errors = []
const vc = new VirtualConsole()
vc.on('jsdomError', (e) => errors.push('jsdomError: ' + (e.stack || e.message)))
vc.on('error', (...a) => errors.push('console.error: ' + a.join(' ')))

const dom = new JSDOM(html.replace(/<script[^>]*><\/script>/g, ''), {
  url: 'https://cailens.local/index.html',
  runScripts: 'outside-only',
  pretendToBeVisual: true,
  virtualConsole: vc,
})

const w = dom.window
// 把 jsdom window 上缺的构造器/API 全部透到 globalThis（React 19 会直接摸全局）
for (const key of Object.getOwnPropertyNames(w)) {
  if (key in globalThis) continue
  try {
    const v = w[key]
    if (typeof v === 'function' || (v && typeof v === 'object')) {
      Object.defineProperty(globalThis, key, { value: v, configurable: true, writable: true })
    }
  } catch {}
}
globalThis.window = w
globalThis.document = w.document
Object.defineProperty(globalThis, 'navigator', { value: w.navigator, configurable: true })
Object.defineProperty(globalThis, 'location', { value: w.location, configurable: true })
globalThis.HTMLElement = w.HTMLElement
globalThis.HTMLAnchorElement = w.HTMLAnchorElement
globalThis.Element = w.Element
globalThis.Node = w.Node
globalThis.Event = w.Event
globalThis.CustomEvent = w.CustomEvent
globalThis.MouseEvent = w.MouseEvent
globalThis.KeyboardEvent = w.KeyboardEvent
globalThis.getComputedStyle = w.getComputedStyle
globalThis.requestAnimationFrame = w.requestAnimationFrame.bind(w)
globalThis.cancelAnimationFrame = w.cancelAnimationFrame.bind(w)
globalThis.matchMedia = w.matchMedia = (q) => ({
  matches: /min-width|pointer|hover/.test(q) ? false : true,
  media: q, onchange: null,
  addListener() {}, removeListener() {},
  addEventListener() {}, removeEventListener() {}, dispatchEvent: () => false,
})
class RO { observe() {} unobserve() {} disconnect() {} }
w.ResizeObserver = globalThis.ResizeObserver = RO
w.IntersectionObserver = globalThis.IntersectionObserver = class { observe() {} unobserve() {} disconnect() {} takeRecords() { return [] } }
w.scrollTo = () => {}
w.addEventListener('error', (e) => errors.push('window.error: ' + (e.error?.stack || e.message)))
w.addEventListener('unhandledrejection', (e) => errors.push('unhandled: ' + e.reason))

const { indexedDB, IDBKeyRange } = await import('fake-indexeddb')
w.indexedDB = globalThis.indexedDB = indexedDB
w.IDBKeyRange = globalThis.IDBKeyRange = IDBKeyRange

// 模拟 APK 里的 shouldInterceptRequest：把 https://cailens.local/* 映射到 dist/*
globalThis.fetch = w.fetch = async (input) => {
  const url = new URL(String(input), 'https://cailens.local/')
  if (url.host !== 'cailens.local') throw new Error('blocked external: ' + url)
  const file = resolve(root, 'dist', url.pathname.replace(/^\//, ''))
  const buf = await readFile(file)
  const type = file.endsWith('.js') ? 'text/javascript'
    : file.endsWith('.css') ? 'text/css'
    : file.endsWith('.svg') ? 'image/svg+xml'
    : 'application/octet-stream'
  return new Response(buf, { status: 200, headers: { 'content-type': type } })
}

await import(pathToFileURL(resolve(root, 'dist', entry)).href)

await new Promise((r) => setTimeout(r, 2500))

const rootEl = w.document.getElementById('root')
const splashGone = !w.document.getElementById('splash-screen')
const text = (rootEl?.textContent || '').replace(/\s+/g, ' ').slice(0, 160)

console.log('--- result ---')
console.log('root html length :', rootEl ? rootEl.innerHTML.length : 'no root')
console.log('splash removed   :', splashGone)
console.log('visible text     :', text || '(empty)')
console.log('errors           :', errors.length ? '\n  ' + errors.slice(0, 8).join('\n  ') : 'none')
process.exit(rootEl && rootEl.innerHTML.length > 500 ? 0 : 1)
