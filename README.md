<div align="center">

<img src="public/favicon.svg" width="88" alt="CaILens logo">

# CaILens

**记录每一小时，而非每一秒。**

本地优先的时间统计工具 —— 不是日历，不是待办，而是一本你一小时一小时写出来的书。
没有账号，没有服务器，没有数据上报。

[English](./README.en.md) · [更新日志](./CHANGELOG.md) · [隐私政策](./PRIVACY.md)

![version](https://img.shields.io/badge/version-4.0.0-c47a5a?style=flat-square)
![tests](https://img.shields.io/badge/tests-1077_frontend_%2B_213_CLI-2D7D46?style=flat-square)
![platform](https://img.shields.io/badge/platform-Windows_·_Web-3A5A80?style=flat-square)
![typescript](https://img.shields.io/badge/TypeScript-strict-3178C6?style=flat-square)
![license](https://img.shields.io/badge/license-AGPL--3.0-3A5A80?style=flat-square)

</div>

<div align="center">

### 立即开始

```bash
npx cailens open
```

一行命令运行 npm 已发布版本的网页应用（无需全局安装，需 Node 20+）。本仓库的 CLI 支持 AI 与脚本查询本地数据，管理事件、项目、待办和清单，并批量执行关联操作；终端输入 `cailens` 查看命令摘要。使用仓库最新 CLI 请按下方说明从源码运行。

[![Windows](https://img.shields.io/badge/Windows-.exe-c47a5a?style=for-the-badge)](https://github.com/vanemacus486-bit/CaILens/releases/latest)
[![GitHub](https://img.shields.io/badge/GitHub-source-1C1814?style=for-the-badge&logo=github&logoColor=white)](https://github.com/vanemacus486-bit/CaILens)

</div>

> **版本来源：** GitHub 源码、npm 包与 Releases 桌面安装包分别发布，功能以各自版本为准。体验本仓库最新功能请从源码运行或构建；推送 GitHub 不会自动发布 npm 包。
> **平台：** Windows 桌面 + Web + Android。Android 是同一份前端的 WebView 外壳（`android/`），构建与限制见 [android/README.md](./android/README.md)。

---

<!-- 截图待补：把图片放进 docs/screenshots/ 后取消下面注释即可（.gitignore 已放行该目录的 png）。
<p align="center">
  <img src="docs/screenshots/hero-week.png" alt="CaILens 周视图：24 小时 × 7 天一屏可见" width="860">
</p>
-->

## 为什么是它

市面上几乎所有日历工具都在解决「把未来安排进格子里」——提醒你开会、收邀请、设闹钟。但**理解自己的时间去向**，是完全不同的命题。

柳比歇夫从 26 岁起记录每天的每一小时，持续 56 年直至去世。这不是效率表演，而是一种真正看清生命如何被度过的工具。CaILens 是这个工具在今天的一次尝试。

- **记录，不规划。** 这里没有日程。你记录的是已经发生的事，不是对明天的承诺。先看见，再判断。
- **本地优先。** 数据全部存在你设备的 IndexedDB 里。没有账号、没有服务器、不联网、不上报。你的时间日记只属于你。
- **安静的设计。** 暖中性色调，衬线标题，克制的焦橙主色。应用不催促、不评价、不打扰——唯一持续动起来的，是代表「现在」的当前时间红线。
- **代码质量优先于功能数量。** TypeScript 严格模式，前端与 CLI 独立回归测试，单向依赖分层。

---

## 三个主域

应用按域组织，域下面再拆成可独立开关的插件：

| 域 | 路径 | 内容 |
|---|---|---|
| **日历** | `/week` | 主体独占。周视图 / 日视图 / 月视图，记录与编辑都在这里发生 |
| **规划** | `/action` | 规划插件。TODO 四态、优先级、截止日期分组，以及项目与 SOP |
| **复盘** | `/stats` | 复盘域外壳 + 五个子视图插件：趋势 / 热力 / 睡眠 / 饮食 / 卫生 |

---

## 核心功能

### 周视图记录
- **24 小时 × 7 天一屏可见**，横轴一周、纵轴一天，不滚动。
- **点击空白即创建**——事件就地展开为内联编辑卡片，不弹窗、不抢焦点；填完标题按 Enter，焦点自然流入描述。
- **拖拽就是编辑**——基于原生 Pointer Events 手写的连续分钟轴坐标系，拖动可跨越午夜，拽住边缘即改时长。
- **跨天事件**——睡眠等跨午夜记录自动连续显示，悬浮浮现快读预览。
- **周 / 月切换**——`M` 键在周视图与月视图之间来回，月视图给出整月的密度概览。

### 快速记录
- **任意页面按 `N`**（默认 `Ctrl+Alt+N`）唤出极简输入流：事件名、分类、备注，Tab 切字段、Enter 保存。
- **自动接续时间**——开始时间自动接上一段的结束，无需手动设。
- **自动补全 + 最近使用**，保存后可一键撤销。

### 日视图日记
- 衬线小标题 + 正文段落，描述支持 **Markdown** 渲染（加粗 / 斜体 / 列表 / 链接）。
- 活动类型切换处自动出现分隔线——记录读起来像叙事，而非报表。

### 复盘看板
复盘域拆成五个可单独关闭的子视图，任一格关掉，其余照旧：

- **趋势**——日 / 周 / 月粒度多线折线，叠加每周预算基准线。
- **热力**——年度热力图，GitHub 贡献图范式，按分类切换，看全年节律。
- **睡眠**——日历格式 Y 轴，月 / 季 / 年三级，就寝 + 起床散点，配合睡眠中位数、标准差、漂移速度等稳态指标。
- **饮食**——饮食记录日历、频次矩阵与习惯趋势。
- **卫生**——卫生活动的日历、频次矩阵与习惯趋势。

### 规划 · 项目 · 档案
- **规划页**——TODO 三态管理（待办 / 进行中 / 已完成）+ 归档、优先级、截止日期分组，与「记录」清晰分工。
- **项目与 SOP**——事件可归属到项目，形成「事件 → 项目 → 分类」三层模型；每个项目可附带版本化的标准操作流程。
- **个人档案**——身高 / 体重 / 体脂 / 心率 / 血压时序，与睡眠基线对照。

### 体验细节
- **6 个固定分类**（主要矛盾 / 次要矛盾 / 庶务时间 / 个人提升 / 休息娱乐 / 睡眠时长），名称与每周预算可改。
- **暖纸底视觉风格**（`graphite`）+ 浅 / 深模式。
- **全局搜索**（`Ctrl+K`）、**近 30 个可自定义快捷键**、**中 / 英 i18n**。
- **应用内自动更新**（Windows）——检查、下载、校验、安装、重启，全程在设置页内完成。

### 数据自由
- 导出 **CSV / JSON / 加密 `.cailens`**（age 加密 + gzip），导入 CSV / JSON。
- **ICS 导入**——解析 RFC 5545，按事件名聚合并智能预填分类。
- 一切都在本地，随时带走，永不锁定。

---

## AI / 脚本 CLI

参考 Obsidian CLI 的命令发现与 `key=value` 参数，提供本地查询与事件、项目、待办管理，默认输出 JSON：

```powershell
cailens            # 终端摘要
cailens help
cailens status
cailens events from=2026-11-01 to=2026-12-01 limit=20
cailens search query=阅读
cailens stats group=project
cailens event-create title=阅读 start=2026-11-14T10:00:00+08:00 end=2026-11-14T11:00:00+08:00
cailens event-delete id=EVENT_ID
cailens event-restore id=EVENT_ID
cailens project-create id=reading name=阅读 category=accent
cailens todo-list-create id=weekly name=本周
cailens todo-create title=读完一章 project=reading list=weekly priority=high
cailens todo-update id=TODO_ID status=done
cailens batch file=plan.json dry-run=true  # 一次预检多步计划
cailens batch file=plan.json               # 正式执行，支持前步 ID 引用
```

自动读取桌面配置的数据目录，也支持 `source=路径` / `CAILENS_SOURCE` 指定 JSON 导出或加密 `.cailens` 备份。提供事件、项目、待办、清单的增改删恢复和项目/待办归档，以及分类、跨表搜索、时间汇总和一次性上下文查询；支持分页、字段选择、预演、版本检查和明确错误码；批量计划支持前步 ID 引用、全量预检和部分提交反馈。写入面向桌面存储目录，导出文件保持只读。网页数据请先导出再读取。完整参数、数据源和时间语义见 [CLI 文档](./docs/cli.md)。

从源码使用（Node.js 20+）：

```powershell
git clone https://github.com/vanemacus486-bit/CaILens.git
cd CaILens
npm ci
npm link
cailens help
cailens help batch
```

`npm link` 将全局命令链接到该源码目录；也可直接运行 `npm run --silent cli -- ...`。`cailens open` 启动网页版。首次写入前，在桌面应用中选好存储目录，再执行 `cailens status` 核对来源；CLI 不直接写浏览器 IndexedDB。

批量计划使用 `version:1` 和 `operations`，最多 100 步。步骤可通过 `as` 声明别名，后续 `id/project/list` 使用 `$别名` 引用；完整 JSON 示例见 [批量执行说明](./docs/cli.md#批量执行一次调用完成多步)。所有步骤先在内存中预检，`dry-run=true` 保持数据原样。正式提交逐步落盘；退出码 `6` 表示部分完成，请先检查 `error.details.results`，再继续剩余操作。

---

## 技术亮点

> 这是一个**纯前端、本地优先、无后端**的应用，却要承载日历交互、统计引擎和桌面打包。几个有意思的工程决策：

- **单向依赖分层架构** —— `use-cases → domain → data → stores → features`，严禁反向依赖。`domain/` 层零副作用（不碰 React、不碰 IndexedDB），纯逻辑可独立测试；CLI 另有真实进程与桌面存储集成回归。
- **手写周视图，不用日历库** —— 重叠事件并排布局、拖拽移动 / 改时长全部自实现。核心是一个**分钟轴坐标系**（0..7×1440），跨天拖拽退化为简单加减法，ghost 浮层用 `requestAnimationFrame` 直接操作 DOM。
- **纯函数统计引擎** —— 周统计、时段聚合、睡眠稳态指标（线性回归算漂移）、饮食与卫生频次、数据成熟度判定，全部是可测试的纯函数。
- **插件化主域** —— 规划与复盘不是硬编码页面，而是插件。复盘域拆成「外壳 + 五个子视图插件」，每格可单独关闭；主体只按 `domain` / `domainViews` 契约分派，不 import 插件内部。
- **一套代码，双端交付** —— 同一份 React 应用通过 Vite 出 Web 包、Tauri 打 Windows 桌面 exe。
- **工程纪律** —— TypeScript strict，禁用 `any` / `as unknown as` / `@ts-ignore`；组件只通过 Zustand store 访问数据，从不直接调 Repository。

### 技术栈

| 层 | 选型 |
|---|---|
| UI | React 19 + TypeScript 6（strict）、Tailwind CSS v4、Radix UI |
| 状态 / 存储 | Zustand v5 · Dexie v4 (IndexedDB)，本地优先无后端 |
| 路由 / 图表 / 时间 | react-router-dom v7（HashRouter）· Recharts 3 · date-fns v4 |
| 构建 / 测试 | Vite 8 · Vitest 4 + Testing Library + fake-indexeddb（1025 测试 / 80 文件） |
| 桌面 | Tauri v2（Windows exe + 应用内自动更新） |
| 加密 / 字体 / 图标 | age-encryption · Inter / Source Serif 4 / JetBrains Mono / LXGW 文楷 · lucide-react |

### 架构

```
use-cases/  ──→  domain/  ──→  data/  ──→  stores/  ──→  features/ + components/ + pages/
(编排)         (纯逻辑)       (Repo+Dexie)  (Zustand)      (UI)
```

`domain/` 不得 import React / Dexie / 浏览器 API。数据流单向，组件经 store 读写，store 包装 Repository，Repository 是唯一触碰 IndexedDB 的地方。

---

## Roadmap

项目核心功能已基本完成，后续重心是向外拓展：

- [ ] **图表深化** —— 更多关联维度、可自定义的复盘视图。
- [ ] **第三方插件通道** —— 目前插件必须随应用一起编译（Tauri CSP 与 Capacitor WebView 都不允许运行时加载远程代码）。设置页已按「核心 / 第三方」分组预留位置，将来接外部插件只需补 `origin` 与 `PLUGIN_GROUPS`。
- [ ] **端到端同步** —— 桌面 ↔ 移动的本地优先同步（仍坚持无中心服务器的隐私原则）。
- [x] **Android 外壳** —— 同一份前端跑在 Android WebView 里，Web 与桌面共享全部业务代码（见 `android/`）。
- [x] **应用内自动更新** —— 检查、下载、校验、安装、重启全流程。

已完成的里程碑见 [CHANGELOG](./CHANGELOG.md)。

---

## 本地运行

需要 **Node 20+** 和 npm。

```bash
git clone https://github.com/vanemacus486-bit/CaILens.git
cd CaILens
npm install
npm run dev          # 启动开发服务器（默认 http://localhost:5173）
```

| 命令 | 作用 |
|---|---|
| `npm run dev` | 开发服务器（热更新） |
| `npm run build` | 类型检查 + 生产构建（输出 `dist/` 网页包，**不更新桌面 exe**） |
| `npm run test` | 跑一次单元测试（1025 个） |
| `npm run lint` | ESLint |
| `npm run tauri:dev` | 桌面窗口 + 热更新（迭代期用这个） |
| `npm run tauri:build` | 重打 Windows 桌面 exe → `release/` |
| `npm run android:build` | 出网页包 + 打 Android APK → `android/build/` |

> **`npm run build` ≠ 出新版桌面程序。** 它只生成网页包；桌面 exe 是内嵌某次 `tauri:build` 时刻的 `dist/` 的冻结快照，必须用 `tauri:build` 重打，且重打前要先关掉正在运行的 App。

---

## Android

手机版不引入 Capacitor 或 Tauri Android（两者都要 Rust/NDK/Gradle 的完整工具链），而是一层极薄的 WebView 外壳：`dist/` 装进 APK 的 assets，数据继续落在本机 IndexedDB。

```bash
npm run android:build   # 需要 JDK 17+ 与 Android SDK（android.jar）
```

产物在 `android/build/CaILens-<版本>-android.apk`。导出文件会写到手机 `下载/CaILens/`。细节、签名与已知限制见 [android/README.md](./android/README.md)。

---

## 支持这个项目

CaILens 永久免费、本地优先、不含任何广告或追踪。如果它帮你看清了时间，欢迎请作者喝杯咖啡 —— 国内可用 **爱发电**，海外可用 **Gumroad**：

<!-- TODO: 把下面两个占位链接换成你真实的赞助主页（见 src/lib/sponsor.ts） -->
[![Afdian](https://img.shields.io/badge/Afdian-Sponsor-946ce6?style=flat-square)](https://afdian.com/a/REPLACE_ME)
[![Gumroad](https://img.shields.io/badge/Gumroad-Sponsor-ff90e8?style=flat-square)](https://REPLACE_ME.gumroad.com)

---

## 许可

[GNU AGPL-3.0](./LICENSE) — Copyright © 2025–2026 vanemacus486-bit。

自由使用、学习、修改、再分发；但**任何衍生作品、或基于本项目对外提供的网络服务，都必须以 AGPL-3.0 开源其完整源代码**。如需在闭源 / 商业产品中集成，请联系作者获取商业授权。完整条款见 LICENSE。

<div align="center">
<sub>一本你一小时一小时写出来的书。</sub>
</div>

