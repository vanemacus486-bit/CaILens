# CaILens — 开发入口

本地优先的时间记录工具，维护 Windows 桌面与 Web。本文只保留开发边界、事实源和必须执行的错题记录流程；详细踩坑查询错题本，不重复展开。

## 错题查询与记录（必须执行）

开工前、遇到失败或准备交付时，先查 [AI 错题查询路由表](docs/错题路由表.md)，按症状或任务定位编号，再读 [错题本](docs/错题本.md) 对应条目、来源章节与当前实现。结果不确定先读回，禁止盲目重试。不要把历史已修复问题当当前 bug，也不要把项目记录都说成自己亲历的错误。

**以后开发、排障或交付中出现实际错误，必须在本次任务结束前完成“查错 → 处理 → 验证 → 记错 → 更新路由 → 验证可检索”的闭环；不能只修代码或只在聊天里道歉。**

技术栈（版本见 `package.json`）：React + Vite + TypeScript(strict) + Zustand + Dexie + react-router-dom(HashRouter) + Vitest + lucide-react；桌面 Tauri v2，Android 为 WebView 外壳（`android/`，不走 Capacitor / Gradle）。

1. **先查已有教训**：保留实际症状、错误信息、命令与必要环境，按路由定位已有编号并核对当前实现，不能仅凭相似现象认定根因。
2. **处理并验证**：记录错误行为、影响、已确认根因、无效尝试、最终处理步骤、验证方法与实际结果。未解决或未验证也必须记录，明确标注状态、已排除原因和下一步，不得编造解决方案或宣称通过。
3. **必须更新错题本**：使用路由表中的案例模板，注明日期和可核对出处。同类错误补充到已有编号的案例中；新类型分配未使用编号。反复犯同一错误时追加复发条件和预防检查，不复制成多条，不覆盖历史事实。
4. **必须同步修改错题路由表**：新增或完善“用户说法 / 报错关键词 / 涉及任务 → 错题编号 → 下一步检查或解决入口”；新编号同步更新分类覆盖。即使复用旧编号，也要把本次新增的检索线索或验证入口补进对应路由，不只更新日期或计数。详细解决步骤保存在错题本，路由指向它，避免维护两份答案。
5. **确认下次查得到、照着能验证**：用本次真实症状或报错关键词重新检索路由，确认能找到正确编号，再定位到错题本中的原因、处理步骤和验证方法；检查编号唯一、引用有效、来源可核对。只写“已修复”“注意避免”不算合格记录。
6. **交付时说明闭环结果**：简要指出补充的编号、两份文档的更新和实际验证结论；仍有问题时明确剩余项。

记录不得包含真实凭据、未经证实的责任归属或虚构经历。用户明确要求只读或禁止修改文档时，遵守该边界，在回复中提供待补记录和路由内容并说明未落盘；除此之外，上述记录和路由更新是处理错误的必做步骤，无需等用户再次提醒。

```bash
npm run dev          # Vite dev server (:5173)
npm run build        # tsc -b && vite build → 只出网页包 dist/，不更新桌面 .exe
npm run lint         # eslint .
npm run test         # vitest run
npm run test:watch   # vitest (watch)
npm run preview      # vite preview
npm run tauri:dev    # 桌面窗口 + 热更新（迭代期用这个，别每次重打 exe）
npm run tauri:build  # ★重打桌面 .exe → release/CaILens.exe
npm run android:build# 出 dist + 打 APK（aapt/javac/d8/apksigner，无 Gradle）
```

## 事实源与常用文档

| 要查什么 | 入口 |
| --- | --- |
| 项目介绍与本地运行 | [README.md](README.md)、[README.en.md](README.en.md) |
| 命令、依赖和发行版本 | `package.json`；桌面配置见 `src-tauri/tauri.conf.json` |
| 路由与启动 | `src/App.tsx`、`src/main.tsx` |
| 快捷键 | `src/domain/shortcuts.ts` 的 `SHORTCUT_REGISTRY` |
| 数据表与迁移 | `src/data/db.ts` |
| 设计变量与分类 | `src/styles/tokens.css`、`src/index.css`、`src/domain/event.ts`、`src/domain/category.ts` |
| 插件契约与注册 | `src/plugins/types.ts`、`src/plugins/registry.ts`、`src/plugins/index.ts` |
| CLI 操作与写入约定 | [docs/cli.md](docs/cli.md) |
| 发版、签名与自动更新 | [RELEASE.md](RELEASE.md) |
| 历史版本、隐私 | [CHANGELOG.md](CHANGELOG.md)、[PRIVACY.md](PRIVACY.md) |

## 开发边界

- 修改前读取实际文件与工作区状态，只改任务相关内容，不覆盖他人改动；新增文件先检查目标目录。实际 shell 决定命令语法，不照搬旧机器配置。
- `domain/` 仅放纯类型与纯函数，无 React、数据库或浏览器副作用；持久化集中在 `data/`，组件经 store 访问 Repository，底层不得反向依赖 UI。
- 时间存 UTC 毫秒；默认预设为六类；分类 ID 稳定且与显示颜色分离，颜色支持预定义 key 与六位 hex；分类增删与预设切换必须保留历史引用，饮食卫生与睡眠依赖的 sand/stone 不删除；迁移版本单调增加。删除用 `deletedAt` 软删除，普通查询过滤删除项，恢复保留原 ID。
- 插件随应用编译，通过契约与 registry 接入；主体不访问插件内部、不按插件 id 硬编码业务，插件不反向依赖主体业务 UI。表统一在 `data/db.ts` 声明，`tables` 仅声明归属。
- 关闭插件隐藏入口和路由、保留数据；开关遵循用户覆盖值与默认值。区分主域与子视图，导航按启用状态生成，公共数据由宿主页统一加载。
- 使用函数组件与 hooks，不新增 `any`、`as unknown as`、`@ts-ignore`。错误必须可见，store 的 error 要有消费者；不静默吞异常，失败时复位 loading/saving，保存防重入，删除可撤销或确认。
- Tauri 命令使用异步入口，阻塞 I/O 放现有阻塞任务，不能只加 async 关键字。
- 沿用当前 graphite 风格和语义 token，验证浅/深色；不在 `index.html` 加覆盖全局的非分层选择器。不随意增加视觉风格、日历库、依赖、抽象或名言装饰。
- 复盘默认以图表为主体（用户2026-11-29明确要求）：不增加顶部指标卡、数字概览、旁侧排行榜、重复说明或装饰。仅保留必要的坐标/图例、分类和日期切换；明细按需查看。必须验证桌面实际显示，运行时样式使用外部CSS导入，不以Web效果或开窗代替原生验收。
- domain 纯函数测试覆盖边界；IndexedDB 测试使用 `fake-indexeddb`，Repository 使用可注入的测试时钟和 ID。异步失败、跨日、恢复与并发等检查按变更范围选择。

## 构建与交付

- 开发使用 `npm run dev` 或 `npm run tauri:dev`；`npm run build` 只生成 Web 包，不能当作更新桌面 exe。
- 用户要求桌面打包时使用 `npm run tauri:build`，先保存并关闭运行中的应用。保留 `prepare-cli.mjs` 的生产资源准备链；便携交付须含 exe、所需 DLL 和完整 `cli/` 目录。
- 依据实际退出码、检查结果和本次文件核验完成状态，不凭警告、工具成功提示、旧时间戳或历史测试数推断成功。发版签名和更新验证按 RELEASE 文档执行。
- 代码修改按任务执行 lint、相关测试和类型/构建检查；CLI 修改增加 `npm run test:cli`，桌面行为需验证对应原生场景。纯文档修改检查内容、引用与检索即可。
- 不擅自提交、推送或发布。规则变化同步本文；错误机制与案例只维护在错题本，症状检索只维护在路由表，不复制动态清单和计数。
