/**
 * 深色主题契约测试。
 *
 * 这些断言把「深色好看」拆成可核对的不变量，而不是靠肉眼：
 *  1. 海拔顺序：凹陷 < 底色 < 抬升面 < 悬停/浮层（更浅的永远在上面）。
 *  2. 文字与强调按钮的 WCAG 对比度。
 *  3. `color-scheme` 与启动屏色值跟正文一致（避免首帧闪一下浅色/另一个炭色）。
 *  4. 旧别名（--paper / --surface / --ink）必须引用新变量，不能再写死 hex 造成漂移。
 *  5. 不再有硬编码的纯白描边/高光——深色下它们会像一道发光塑料边。
 */
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { describe, expect, it } from 'vitest'

const read = (rel: string) => readFileSync(resolve(process.cwd(), rel), 'utf8')

/** 收集某选择器下所有声明的并集（同选择器出现多次时后者覆盖前者）。 */
function collectRule(css: string, selector: string): Record<string, string> {
  const out: Record<string, string> = {}
  let from = 0
  for (;;) {
    const at = css.indexOf(selector, from)
    if (at < 0) break
    from = at + selector.length
    // 选择器后面必须紧跟空白 + `{`（排除 `.dark[data-style="…"]`）
    const after = css.slice(from, from + 200)
    const braceRel = after.search(/\S/)
    if (braceRel < 0 || after[braceRel] !== '{') continue
    const start = from + braceRel
    let depth = 0
    let end = start
    for (let i = start; i < css.length; i++) {
      if (css[i] === '{') depth++
      else if (css[i] === '}') { depth--; if (depth === 0) { end = i; break } }
    }
    // 注释里可能带冒号/分号，先剥掉再按声明切分，否则键名会把注释一起吞进去
    const body = css.slice(start + 1, end).replace(/\/\*[\s\S]*?\*\//g, '')
    for (const line of body.split(';')) {
      const idx = line.indexOf(':')
      if (idx < 0) continue
      const key = line.slice(0, idx).trim()
      const value = line.slice(idx + 1).trim()
      if (key) out[key] = value
    }
  }
  return out
}

type Rgb = [number, number, number]

function toRgb(value: string): Rgb | null {
  const hex = value.trim().match(/^#([0-9a-f]{6})$/i)
  if (!hex) return null
  const n = Number.parseInt(hex[1], 16)
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255]
}

function channelLum(c: number): number {
  const s = c / 255
  return s <= 0.03928 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4
}

function luminance(value: string): number {
  const rgb = toRgb(value)
  if (!rgb) throw new Error(`需要 #rrggbb 形式的颜色，收到: ${value}`)
  const [r, g, b] = rgb
  return 0.2126 * channelLum(r) + 0.7152 * channelLum(g) + 0.0722 * channelLum(b)
}

function contrast(a: string, b: string): number {
  const la = luminance(a)
  const lb = luminance(b)
  const [hi, lo] = la > lb ? [la, lb] : [lb, la]
  return (hi + 0.05) / (lo + 0.05)
}

const indexCss = read('src/index.css')
const tokensCss = read('src/styles/tokens.css')
const splashHtml = read('index.html')

const light = collectRule(indexCss, ':root')
const dark = collectRule(indexCss, '.dark')
const legacyDark = collectRule(tokensCss, '.dark')

describe('深色海拔: 越靠上层越浅', () => {
  it('凹陷面 < 底色 < 抬升面 < 悬停/浮层，且抬升面不是纯黑', () => {
    const order = [
      ['--surface-sunken', dark['--surface-sunken']],
      ['--surface-base', dark['--surface-base']],
      ['--surface-raised', dark['--surface-raised']],
      ['--surface-hover', dark['--surface-hover']],
    ] as const

    for (const [name, value] of order) {
      expect(value, `${name} 未定义`).toBeTruthy()
    }
    expect(dark['--surface-raised'].toLowerCase()).not.toBe('#000000')

    const lums = order.map(([, v]) => luminance(v))
    for (let i = 1; i < lums.length; i++) {
      expect(
        lums[i] - lums[i - 1],
        `${order[i][0]} 必须比 ${order[i - 1][0]} 更浅`,
      ).toBeGreaterThan(0.0025)
    }
  })

  it('浮层面比抬升面更浅（弹窗/菜单浮在卡片之上）', () => {
    expect(luminance(dark['--surface-overlay'])).toBeGreaterThanOrEqual(
      luminance(dark['--surface-raised']) + 0.008,
    )
  })

  it('浅色模式海拔逻辑不变，避免改深色时把浅色带歪', () => {
    expect(light['--surface-base']).toBeTruthy()
    expect(luminance(light['--surface-raised'])).toBeGreaterThan(luminance(light['--surface-base']))
    expect(luminance(light['--surface-sunken'])).toBeGreaterThanOrEqual(luminance(light['--surface-base']))
  })
})

describe('深色文字与强调色对比度', () => {
  it('正文/次要/三级文字在底色与抬升面上都达标', () => {
    const base = dark['--surface-base']
    const raised = dark['--surface-raised']

    expect(contrast(dark['--text-primary'], base)).toBeGreaterThanOrEqual(12)
    expect(contrast(dark['--text-primary'], raised)).toBeGreaterThanOrEqual(10)
    expect(contrast(dark['--text-secondary'], base)).toBeGreaterThanOrEqual(6.5)
    expect(contrast(dark['--text-secondary'], raised)).toBeGreaterThanOrEqual(5.5)
    expect(contrast(dark['--text-tertiary'], base)).toBeGreaterThanOrEqual(4.5)
    expect(contrast(dark['--text-tertiary'], raised)).toBeGreaterThanOrEqual(4.0)
  })

  it('强调色既能当文字（对底色）又能当实心按钮（白字反色）', () => {
    expect(contrast(dark['--accent'], dark['--surface-base'])).toBeGreaterThanOrEqual(5.5)
    expect(
      contrast(dark['--accent-solid'], dark['--accent-contrast']),
    ).toBeGreaterThanOrEqual(4.5)
    // 本次只重做深色：浅色实心按钮必须与原来的 --accent 完全一致，不能被顺手改掉
    expect(light['--accent-solid']).toBe(light['--accent'])
  })

  it('分类色在抬升面上作为图形元素达到 3:1', () => {
    const raised = dark['--surface-raised']
    for (const name of ['accent', 'sage', 'sand', 'sky', 'rose', 'stone']) {
      const fill = dark[`--event-${name}-fill`]
      expect(fill, `--event-${name}-fill 未定义`).toBeTruthy()
      expect(contrast(fill, raised), `${name} 分类色太暗`).toBeGreaterThanOrEqual(3)
    }
  })
})

describe('深色模式边界', () => {
  it('声明 color-scheme: dark，原生滚动条与表单控件才跟主题走', () => {
    expect(dark['color-scheme']).toBe('dark')
    expect(light['color-scheme']).toBe('light')
  })

  it('启动屏色值与正文一致，首帧不闪另一种颜色', () => {
    const splashDark = collectRule(splashHtml, '.dark')
    expect(splashDark['--splash-bg']?.toLowerCase()).toBe(dark['--surface-base'].toLowerCase())
    expect(splashDark['--splash-text']?.toLowerCase()).toBe(dark['--text-primary'].toLowerCase())
    expect(splashDark['--splash-accent']?.toLowerCase()).toBe(dark['--accent'].toLowerCase())

    const splashLight = collectRule(splashHtml, ':root')
    expect(splashLight['--splash-bg']?.toLowerCase()).toBe(light['--surface-base'].toLowerCase())
    expect(splashLight['--splash-text']?.toLowerCase()).toBe(light['--text-primary'].toLowerCase())
  })

  it('旧别名（paper/surface/ink/line）引用新变量，不再各写一份 hex', () => {
    for (const key of ['--paper', '--surface', '--ink', '--ink-2', '--ink-3', '--line']) {
      expect(legacyDark[key], `${key} 仍是写死的颜色`).toMatch(/^var\(/)
    }
  })

  it('tokens.css 的 :root 不再抢声明 surface 层级（同特异性 + 后加载会顶掉深色值）', () => {
    const legacyLight = collectRule(tokensCss, ':root')
    for (const key of ['--surface-base', '--surface-raised', '--surface-sunken', '--surface-hover', '--surface-overlay']) {
      expect(legacyLight[key], `${key} 只能由 index.css 定义`).toBeUndefined()
    }
    // 旧别名允许存在，但必须引用新变量
    for (const key of ['--paper', '--surface']) {
      if (legacyLight[key]) expect(legacyLight[key]).toMatch(/^var\(/)
    }
  })

  it('深色下事件块自带色相底，不与画布同色', () => {
    for (const name of ['accent', 'sage', 'sand', 'sky', 'rose', 'stone']) {
      const bg = dark[`--event-${name}-bg`]
      expect(bg, `--event-${name}-bg 未定义`).toBeTruthy()
      expect(bg).toMatch(/color-mix\(/i)
      expect(bg).not.toMatch(/--surface-base\b/)
    }
  })
})

describe('不再有硬编码的纯白描边/高光', () => {
  const whiteEdge = /rgba\(\s*255\s*,\s*255\s*,\s*255|rgb\(\s*255\s+255\s+255|in srgb,\s*white\b/

  it('index.css 用 --edge-highlight / --surface-lit 代替纯白', () => {
    const offenders = indexCss
      .split('\n')
      .map((line, i) => [i + 1, line] as const)
      .filter(([, line]) => whiteEdge.test(line))
      .map(([n, line]) => `${n}: ${line.trim()}`)
    expect(offenders).toEqual([])
  })

  it('组件层没有把纯白当边框/内阴影', () => {
    const offenders: string[] = []
    const files = [
      'src/features/week-view/EventDetailCard.tsx',
      'src/components/calendar/EventBlock.tsx',
      'src/components/ui/hover-card.tsx',
      'src/components/ui/hover-menu.tsx',
      'src/components/ui/dialog.tsx',
      'src/components/ui/context-menu.tsx',
      'src/components/ui/popover.tsx',
    ]
    for (const file of files) {
      read(file).split('\n').forEach((line, i) => {
        if (whiteEdge.test(line) && !line.includes('boxShadow: \'0 2px 8px rgba(0,0,0')) {
          offenders.push(`${file}:${i + 1}: ${line.trim()}`)
        }
      })
    }
    expect(offenders).toEqual([])
  })
})
