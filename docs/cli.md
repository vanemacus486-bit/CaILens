# CaILens CLI

面向 AI 和脚本的本地接口，支持事件、项目、待办和清单的创建、修改、软删除、恢复，项目/待办归档，以及查询、搜索和时长统计。参考 Obsidian CLI 的 `help <command>` 和 `key=value` 设计；命令执行不依赖当前 UI 选中状态。无需启动桌面窗口，无网络请求。默认输出一行 JSON，AI 可直接读取稳定 ID、写入结果和错误码。

## 运行

需要 Node.js **20.19.0 或更新版本**（加密依赖的最低要求）。Windows 桌面发布版可在「设置 → 关于 → 高级 → 开启命令行」注册，不需要源码、npm 或 Vite；安装 Node.js 后开启即可。源码用户也可执行一次 `npm link` 注册全局命令，之后任意终端直接使用 `cailens`：

```powershell
npm link               # 只需一次
cailens                # 终端显示命令摘要；被管道调用时输出 JSON 帮助
cailens help events
cailens version
cailens events from=2026-11-01 to=2026-12-01 limit=20
```

未注册全局命令时也可以用 `npm run --silent cli -- <command>`。源码 / npm 版的 `cailens open` 直接用当前 Node 启动本地已安装的 Vite，仅监听 `127.0.0.1`；缺少依赖时明确报错，不通过 npx 下载执行；桌面设置注册的版本打开注册时的桌面程序。`npm link` 建立的是指向本仓库的链接，移动或删除仓库后需重新注册；卸载用 `npm unlink -g cailens`。已有 npm 同名命令时，桌面注册会报告冲突，请先选择保留哪一种安装方式。

### Windows 桌面注册与撤销

桌面开关将完整 CLI 与生产依赖复制到 `%LOCALAPPDATA%\CaILens\cli\runtime`，在专属 `bin\cailens.cmd` 中固定当前 Node.exe 路径，并把该 `bin` 目录追加到 **HKCU 用户 PATH**。不修改系统 PATH，不要求管理员权限；用户 PATH 的其他条目和原始注册表类型保持不变。开启或关闭后重新打开终端，必要时重启终端宿主（如 Windows Terminal / VS Code）。状态反映持久化用户 PATH 和实际可执行资源，不代表已打开终端已刷新环境。

开启时实际运行 Node 版本检查，并分别加载 CLI 模块及 `age-encryption` 验证资源完整性。没有 Node、版本过旧、资源缺失、PATH 中存在其他 `cailens`、注册位置存在陌生文件或链接 / junction 时返回明确错误，不覆盖第三方命令。已注册后若 Node 被移动或卸载，状态返回 `enabled=false` 与原因；安装好 Node 后再次开启可修复。桌面程序搬家后重新开启可更新 `cailens open` 的目标。

关闭只移除匹配所有权记录的命令文件，以及本功能追加的专属 PATH 项；其他 PATH 修改和用户数据保留。运行时缓存和注册凭据保留，便于失败恢复与重新启用。若命令文件被其他程序修改，关闭返回冲突并保留文件。当前桌面开关仅支持 Windows，macOS / Linux 可使用 Node CLI 的 `npm link`。

### 桌面集成 API 与资源打包

后端 `src-tauri/src/cli_commands.rs` 的 `cli_status`、`cli_enable`、`cli_disable` 均为异步 Tauri commands；阻塞文件 / 注册表 / 子进程操作在 `spawn_blocking` 中执行。三者无前端参数，返回同一 camelCase 状态对象：

```ts
interface CliStatus {
  supported: boolean
  enabled: boolean           // 所有权、用户 PATH、Node、部署依赖均正常且无同名冲突
  installed: boolean         // 存在且匹配本功能所有权记录的 shim
  canEnable: boolean         // 当前前置条件足以开启 / 修复
  nodeAvailable: boolean
  nodePath: string | null
  nodeVersion: string | null
  resourcesAvailable: boolean
  commandPath: string | null
  reason: string | null
  restartTerminal: boolean
}
// invoke<CliStatus>('cli_status' | 'cli_enable' | 'cli_disable')
```

操作失败 reject 一个带 `CLI_NODE`、`CLI_RESOURCE`、`CLI_CONFLICT`、`CLI_REGISTRY`、`CLI_IO` 等前缀的可读字符串。集成方在 `lib.rs` 添加 `mod cli_commands;`，并在现有 `generate_handler!` 中注册 `cli_commands::cli_status`、`cli_commands::cli_enable`、`cli_commands::cli_disable`。现有 `serde`、`serde_json`、`tauri` 依赖已足够，**无新增 Cargo 依赖或 feature**；Windows 注册表及环境刷新使用系统库 FFI。

构建前运行 `node scripts/prepare-cli.mjs`（也支持显式输出目录作为首个参数）。它从当前安装的 `node_modules` 解析并复制 `age-encryption` 的生产依赖闭包，保留依赖的嵌套版本、package.json、WASM 和许可证，生成自含 ESM 包 `src-tauri/resources/cli/`。依赖未安装时构建立即失败，不会发出缺少解密能力的半包。生成目录应加入 gitignore，勿作为源码提交。

`tauri.conf.json` 需要：

```json
{
  "build": {
    "beforeDevCommand": "node scripts/prepare-cli.mjs && npm run dev",
    "beforeBuildCommand": "node scripts/prepare-cli.mjs && npm run build"
  },
  "bundle": {
    "resources": { "resources/cli/": "cli/" }
  }
}
```

请合并到既有配置而非替换其他键。发布版由 `app.path().resource_dir()/cli` 加载；debug 构建可回退到源码中的生成目录。`scripts/copy-release.mjs tauri` 同时部署 `release/cli/`，因此便携发布必须携带 **CaILens.exe、所需 DLL、整个 cli 目录**，不能只复制 exe。运行阶段不下载任何依赖；本方案不打包 Node 本体，需要用户自行安装满足版本要求的 Node.js。

## 选择数据源

按以下优先级读取：

1. `source=路径` 或 `--source 路径`。
2. `CAILENS_SOURCE` 环境变量。
3. 桌面应用的 `cailens-config.json` 中的 `storagePath`。默认按 `com.cailens.app` 查找系统应用数据目录；`CAILENS_CONFIG` 可指定配置文件。

路径带空格时把整个参数或参数值加引号。相对 source 路径以调用进程的工作目录为准；配置文件中的相对 storagePath 以配置文件所在目录为准。

```powershell
$env:CAILENS_SOURCE = 'D:\CaILens Data'
npm run --silent cli -- status
npm run --silent cli -- tables
npm run --silent cli -- events limit=10 fields=id,title,startTime,endTime
```

支持桌面文件存储目录、JSON 事件数组导出、JSON 完整快照（version 1/2/3），以及应用导出的加密 `.cailens` 完整备份。加密备份的口令从 `CAILENS_PASSPHRASE` 环境变量读取，不接收命令行口令参数，不在结果中输出口令。

```powershell
# 先在当前进程环境中设置 CAILENS_PASSPHRASE 为导出口令
npm run --silent cli -- status 'source=D:\Backups\my backup.cailens'
```

网页 IndexedDB 数据需先从应用导出 JSON 或 `.cailens` 再读取；CLI 不直接读取浏览器私有数据库。备份查询的是导出时的快照，`source.exportedAt` 可检查新鲜度。**写入仅支持桌面文件存储目录**，导出文件与备份保持只读；`status` 的 `readOnly` 和 `writeCommands` 报告当前来源能力。首次使用请先在桌面应用中选择存储目录，再运行 `cailens status`。

桌面目录每次调用重新读取磁盘；应用正在写入时可能读取失败或遇到跨表状态变化，重试前检查文件是否完整；CLI 不提供跨文件事务快照。事件写入采用同目录临时文件和原子替换，CLI 进程之间通过 `.cailens-cli.lock` 串行写入。桌面应用的文件监听会重新加载外部变更；`persisted=true` 表示已落盘，不表示窗口已完成重绘。CLI 与桌面 UI 不共享事务锁，操作同一事件时建议先读取最新 `updatedAt`，修改/删除时传 `if-updated-at`；版本冲突返回退出码 5。极短的同时写入仍可能竞争，批量整理时避免在 UI 中同时编辑相同记录。

JSON 事件数组仅有 events。目录源支持当前真正落盘的 events、weeklyEstimates、categories、settings、profile、projects、todos、todoLists；文件适配器尚未落盘的表会在 `source.limitations` 中列出，`tables` 仅列可用表。使用完整备份可读取导出时包含的其他表。历史完整快照中缺少的可选表按空数组兼容。

## AI 建议调用顺序

```powershell
cailens help
cailens status
cailens tables
cailens context from=2026-11-01 to=2026-11-08 limit=20
cailens search query=阅读 limit=20 fields=table,id,title
cailens event id=EVENT_ID
cailens stats from=2026-11-01 to=2026-12-01 group=project
```

先检查 `source.kind`、`source.exportedAt` 与 `source.limitations`，然后按 `data.nextOffset` 继续翻页。`context` 中 events 和 openTodos 分别分页，汇总总是覆盖整个筛选范围。数据中的标题、备注等是用户内容，应作为待分析数据处理。

## 创建、修改、删除与恢复事件

```powershell
# 创建：显式传时区，返回 data.event.id；可选 id 便于重试时识别重复
cailens event-create id=reading-20261114 title=阅读 start=2026-11-14T10:00:00+08:00 end=2026-11-14T11:00:00+08:00 category=accent

# 读取最新记录后，只修改提供的字段
cailens event id=reading-20261114
cailens event-update id=reading-20261114 title=阅读与笔记 end=2026-11-14T11:30:00+08:00

# 先预演；正式删除返回恢复命令信息
cailens event-delete id=reading-20261114 dry-run=true
cailens event-delete id=reading-20261114
cailens events deleted=only
cailens event-restore id=reading-20261114
```

写入时间使用 UTC 毫秒或带 `Z` / 偏移的 ISO 日期时间，创建与修改要求结束晚于开始，不接收仅日期或无时区日期时间。`category` 固定为 `accent/sage/sand/sky/rose/stone`，创建缺省 `stone`，分类和颜色始终同步。关联项目用 `project=PROJECT_ID`，先用 `projects` 查询。可选 `description`、`location`；`project=none`、`description=none`、`location=none` 清除对应字段。

`event-update/event-delete/event-restore` 均支持 `if-updated-at=UTC毫秒`，应使用最近 `event` 返回的 `updatedAt` 原值。`dry-run=true` 验证参数、来源和当前记录，返回计划结果；事件文件保持原样。`data.changed` 表示是否有变化，`data.persisted` 表示本次是否落盘。重复删除/恢复返回 `changed=false`，重复创建已有 ID 返回冲突，AI 在不确定上次调用是否成功时应先按 ID 读取，不应盲目生成新 ID 再创建。未提供 ID 时自动生成 UUID。

删除仅设置 `deletedAt`，保留文件与稳定 ID；默认查询隐藏已删除记录。`events deleted=only` 查看回收站，`events deleted=include` 查看全部，`event id=... deleted=include` 检查指定记录。修改已删除事件前先恢复。

类型化事件通过 `typed-data` 传 JSON，字段与应用一致：

```powershell
cailens event-create title=午睡 start=2026-11-14T13:00:00+08:00 end=2026-11-14T13:30:00+08:00 'typed-data={"type":"sleep","sleepType":"nap","quality":4}'
cailens event-update id=EVENT_ID 'typed-data={"type":"meal","mealOrder":"lunch","foodTags":["protein","vegetable"],"source":"home"}'
cailens event-update id=EVENT_ID 'typed-data={"type":"hygiene","activity":"ACTIVITY_ID"}'
cailens event-update id=EVENT_ID typed-data=none
```

睡眠 `sleepType=main|nap|insomnia`，可选 `quality=1..5`、`hasNightmare/hasAwakening` 布尔值；`bedtime/wakeTime` 根据事件时间自动维护。饮食要求 `mealOrder=breakfast|lunch|dinner|night_snack`、`source=home|takeout|dine_in|convenience` 和 `foodTags` 数组（`protein/staple/vegetable/fruit/caffeine/sugar/alcohol/fried`）。卫生要求非空 `activity`。`typed-data=none` 清除类型，恢复普通事件。更新会保留未提供的字段和扩展数据。CLI 写入使用显式分类与类型，不触发 UI 的标题关键词学习或全量自动重分类；项目缓存的 `totalMinutes/eventCount` 不由 CLI 重算，事件时长请用 `stats group=project` 获取实时汇总。

若进程被强制结束后遗留 `.cailens-cli.lock`，先确认没有其他 CLI 写进程，再删除该锁文件重试；CLI 不会自动破坏另一进程的锁。

## 项目、待办和清单

```powershell
# 创建项目和清单，稳定 ID 方便后续 AI 连续操作
cailens project-create id=reading name=阅读 category=accent
cailens todo-list-create id=weekly name=本周
cailens todo-create id=chapter title=读完一章 project=reading list=weekly priority=high starred=true due=2026-11-15T18:00:00+08:00

# 精确筛选、完成和归档
cailens todos list=weekly priority=high starred=true archived=exclude
cailens todo id=chapter
cailens todo-update id=chapter status=done
cailens todo-archive id=chapter
cailens todo-unarchive id=chapter
cailens todo-update id=chapter status=todo

# 删除后保留 ID 和关联；恢复前可检查回收站
cailens todo-delete id=chapter
cailens todos deleted=only
cailens todo-restore id=chapter
cailens project-archive id=reading
cailens project-unarchive id=reading
```

`project-create` 必填 `name/category`，`todo-create` 必填 `title`，`todo-list-create` 必填 `name`。所有创建支持可选 `id`，否则 UUID；更新只修改提供的字段；修改、归档、删除与恢复支持 `if-updated-at`，全部写操作支持 `dry-run=true`。结果分别在 `data.project`、`data.todo`、`data.todoList`，以及公共 `changed/dryRun/persisted/undo`。项目与清单可用 `sort-order=数字` 调整排序，项目可用 `daily-repeat=true|false` 设置项目级每日重置开关。

待办支持 `status=todo|in_progress|done`、`priority=high|medium|low|none`、`project`、`list`、`category`、`due`、`starred=true|false`、`repeat=daily|none`、`domain`、`goal`、`description` 和 `sort-order`。默认清单为 `default`，默认优先级 `medium`。`due` 只接受带偏移 ISO 时间或 UTC 毫秒，`due=none` 清截止时间；`priority/project/category/repeat/domain/goal=none` 清相应可空字段，`description=` 清备注（待办中的字面 `description=none` 会保存文字 none）。项目备注可用 `description=none` 清空。

完成时写 `completedAt`，重新打开时清完成与归档时间；`todo-archive` 仅接受已完成待办，`todo-unarchive` 清归档。每日重复任务仅在**非完成 → 完成**时生成一个新待办，与原记录在同一次 `todos.json` 原子替换中提交，返回 `data.additionalRecords`。新待办保留业务字段和重复设置，使用新 ID 并清完成/归档状态；已有截止日期按 CLI 所在机器本地日历加一天（保留本地钟点，兼容夏令时），无截止日期则取本地明日零点。对已完成任务重复设置 done 不会再克隆；重新打开后再次完成属于新一次完成，会生成下一条。预演生成的 UUID 仅为展示，正式调用以实际返回 ID 为准。

`projects/project`、`todos/todo`、`todo-lists/todo-list` 均支持 `deleted=exclude|include|only`。`todos` 额外支持 `list/priority/starred/archived=exclude|include|only`；归档筛选默认 `include`，`context` 始终隐藏已完成与已归档待办。

删除项目只软删除项目自身，关联事件与待办保留原 `projectId`，恢复项目即可恢复关联；不做级联删除。默认清单 `default` 受保护。其他清单仍有未删除待办时需先移走或软删除待办，再运行 `todo-list-delete id=LIST_ID`；恢复已删清单内的待办前先 `todo-list-restore id=LIST_ID`。这些规则避免 AI 删除清单后让任务失去可见入口。

项目、待办、清单保持桌面原有单文件表包装。写入保留其他记录、已有软删除项与扩展字段，并在原子替换前比较整个表文件，发现外部修改返回冲突。CLI 与 UI 仍不共享跨进程事务锁，避免同时编辑同表；`persisted` 仅确认落盘，桌面监听完成后刷新项目、待办和清单 store。

## 批量执行：一次调用完成多步

准备 UTF-8 JSON 计划，例如 `plan.json`：

```json
{
  "version": 1,
  "operations": [
    {"command": "project-create", "as": "p", "options": {"name": "阅读", "category": "accent"}},
    {"command": "todo-list-create", "as": "l", "options": {"name": "本周"}},
    {"command": "todo-create", "as": "t", "options": {"title": "读完一章", "project": "$p", "list": "$l", "priority": "high"}},
    {"command": "event-create", "as": "e", "options": {"title": "阅读", "project": "$p", "start": "2026-11-14T10:00:00+08:00", "end": "2026-11-14T11:00:00+08:00", "category": "accent"}},
    {"command": "todo-update", "options": {"id": "$t", "status": "done"}}
  ]
}
```

```powershell
cailens batch file=plan.json dry-run=true
cailens batch file=plan.json
# 也接受管道中的完整 JSON；PowerShell 需保持 UTF-8 输出
Get-Content -Raw -Encoding utf8 plan.json | cailens batch file=-
```

每个计划包含 `version:1` 和 1–100 条 `operations`，最大 1 MiB。步骤只能使用已发现的事件、项目、待办和清单写命令；全部选项值都为字符串（包括 `"true"` 与毫秒时间戳），选项规则与单命令一致。`as` 可选，必须唯一并匹配 `[A-Za-z][A-Za-z0-9_-]*`。只有 `id/project/list` 中完整的 `$别名` 才作为引用，且只能引用先前步骤，类型要匹配；标题与备注中的 `$` 按字面保留。顶层统一指定 `source/format/dry-run`，子步骤禁止覆盖。

执行先获取同一个 CLI 写锁，然后在内存中模拟所有步骤，后一步看到前一步创建、修改与删除后的状态。**任一步预检失败则整个计划的数据文件保持不变**。预演返回模拟 ID 与结果，不创建事件目录、不写数据；正式提交使用本次预检产生的 ID 和时间。预演与正式调用是两次执行，自动生成的 ID 可不同，正式结果为准。

批量提交是顺序执行，`data.atomic=false`，不承诺跨文件回滚。成功结果含 `data.total/applied/results`；`applied` 为已执行步骤数，包含 `changed=false` 的无变化步骤，实际写入看各步 `result.data.persisted`。每个结果含零基 `index`、可选 `as`、原命令完整 `result`。磁盘错误时立即停在失败步骤：若已有步骤完成，返回 `BATCH_PARTIAL`、退出码 **6**，在 `error.details` 返回 `phase="commit"`、`failedIndex`、`applied`、已完成 `results` 和底层 `cause`；尚未提交任何步骤时保留原错误码。预检错误保留原错误码，并带 `phase="preflight"/failedIndex/applied=0`。

AI 遇到退出码 6、连接中断或结果不确定时，应先按返回 ID 查询真实状态，再继续剩余操作；避免直接重跑含自动 UUID 创建的整个计划。需要可追踪重试时，在创建步骤显式提供稳定 `id`，已有 ID 会返回冲突而非重复创建。批量调用仍只确认落盘，桌面监听随后加载。

## 命令

`cailens help <command>` 是每条命令的参数事实源。所有查询共用 `source` 与 `format=json|text`；`text` 是缩进 JSON，便于人工阅读，默认 `json` 是紧凑 JSON。也支持 `--json`、`--key value` 和 `--key=value`。未知命令、重复或未知参数立即报错。

| 命令 | 用途 | 常用参数 |
| --- | --- | --- |
| `help [command]` | 命令发现，不读取数据 | `command` |
| `version` | 包版本，不读取数据 | — |
| `status` | 来源、表计数、时区 | — |
| `tables` | 可用表与记录数 | — |
| `batch` | 全量预检后顺序执行写计划 | `file` 必填（路径或 `-`），`dry-run` 可选 |
| `events` | 按开始时间倒序列事件 | `from`、`to`、`query`、`category`、`project`、`type` |
| `event` | 按稳定 ID 读取事件 | `id` 必填，`deleted` 可选 |
| `event-create` | 创建事件 | `title/start/end` 必填；`id/category/project/description/location/typed-data/dry-run` |
| `event-update` | 按 ID 修改提供的字段 | `id` + 至少一个事件字段；`if-updated-at/dry-run` |
| `event-delete` | 按 ID 软删除 | `id` 必填；`if-updated-at/dry-run` |
| `event-restore` | 按 ID 恢复 | `id` 必填；`if-updated-at/dry-run` |
| `projects` / `project` | 项目列表 / 按 ID 读取 | `query/category/status/deleted`；单条 `id` 必填 |
| `project-create/update` | 创建 / 局部修改项目 | `name/category/description/daily-repeat/sort-order` |
| `project-delete/restore` | 软删除 / 恢复项目 | `id` |
| `project-archive/unarchive` | 归档 / 取消归档项目 | `id` |
| `todo-lists` / `todo-list` | 清单列表 / 按 ID 读取 | `query/deleted`；单条 `id` 必填 |
| `todo-list-create/update` | 创建 / 修改清单 | `name/category/sort-order` |
| `todo-list-delete/restore` | 软删除 / 恢复清单 | `id` |
| `todo` | 按 ID 读取待办 | `id`、`deleted` |
| `todo-create/update` | 创建 / 修改待办 | `title/status/priority/project/list/due/starred/repeat/...` |
| `todo-delete/restore` | 软删除 / 恢复待办 | `id` |
| `todo-archive/unarchive` | 归档 / 取消归档待办 | `id` |
| `categories` | 分类定义、关键词目录 | `query` |
| `todos` | 待办列表 | `query`、`category`、`project`、`status=todo|in_progress|done` |
| `read` | 任意可用表的列表或单条 | `table` 必填，`id` 可选 |
| `search` | 跨表字面搜索 | `query` 必填，`table` 可选 |
| `stats` | 事件时长汇总 | `from`、`to`、`query`、`category`、`project`、`type`、`group=category|project` |
| `context` | 一次获取时长汇总、事件、未完成待办、分类 | `from`、`to`、`query`、`category`、`project`、`limit`、`offset` |

事件数组导出中没有待办或分类时，`context` 的 `openTodos` 与 `categories` 返回 `null`，区别于存在但为空的表。

列表命令支持 `limit`（默认 100，1–1000）、`offset`（默认 0）；除 context 外的列表支持 `fields=id,title,...` 选取顶层字段。未知投影字段省略。查询默认排除有 deletedAt 的软删除记录，events/event、projects/project、todos/todo、todo-lists/todo-list 可用 deleted 参数显式读取。普通 todos 查询包含归档记录；context 排除已完成与归档待办。

搜索是对整条记录 JSON 的不区分大小写子串匹配，包含备注和嵌套字段，无正则或模糊匹配；默认跨表搜索排除 settings/profile，可通过显式 `table=settings` 或 `table=profile` 查询。项目和待办按 sortOrder、ID 排序；read 按 ID 排序；排序相同的事件按 ID 排序。

## 时间与统计

存储与输出的时间均为 UTC 毫秒。`from` 包含，`to` 不包含。输入接受：

- `YYYY-MM-DD`：CLI 所在机器本地时区的零点。`status` 返回该时区。
- UTC 毫秒整数。
- 带 `Z` 或 `+08:00` 等显式偏移的 ISO 时间，例如 `2026-11-01T00:00:00+08:00`。

省略 from/to 表示对应方向不限；全部省略为全部历史。AI 需要固定日界时应始终传带偏移的时间。事件只要与 `[from,to)` 重叠就返回，包括开始于前一天的睡眠。stats/context 将时长裁剪到区间内；同时进行的事件平分重叠时长（`overlapPolicy=split-equally`），之后再按项目、分类、类型或关键词筛选。两个事件同时持续两小时，单独查询其中一项时计入一小时。`context` 的日期范围只作用于事件统计；未完成待办按项目、分类、query 筛选，不按事件日期筛选。

## 输出与退出码

成功写 stdout，错误写 stderr，错误时 stdout 为空。每个响应最后都有换行。数据源失败不伪装为空结果。

```json
{"ok":true,"command":"events","source":{"kind":"snapshot","path":"/data/backup.json","exportedAt":"2026-11-01T00:00:00Z","limitations":[]},"data":{"items":[],"total":0,"offset":0,"limit":100,"nextOffset":null,"period":{"from":null,"to":null}}}
```

```json
{"ok":false,"error":{"code":"SOURCE_REQUIRED","message":"尚未配置 CaILens 数据来源。…"}}
```

| 退出码 | 含义 |
| --- | --- |
| 0 | 成功，包括空查询结果 |
| 1 | 未预期错误 |
| 2 | 命令或参数错误 |
| 3 | 来源、版本、文件格式、口令或数据错误 |
| 4 | 单条记录或表不存在/不可用 |
| 5 | 写入冲突、版本已变更或存在写锁；重新读取后处理 |
| 6 | 批量部分步骤已完成；检查 error.details.results 后处理剩余步骤 |

查询命令保持只读。`event-*`、`project-*`、`todo-*` 写命令只修改指定目标及明确产生的重复待办，导出快照保持原样；`cailens open` 启动 Vite 网页进程。

## 验证

```powershell
npm run test:cli
npm run lint
npm run test
npm run build
```

CLI 用 Node 原生测试覆盖真实存储包装、加密备份、跨日查询、统计、分页、真实进程事件增改删恢复、预演、版本冲突、类型化数据与字段保留；项目、待办和清单额外覆盖完整生命周期、同表记录保留、归档与每日重复。批量测试覆盖真实文件/stdin、全部写命令闭环、引用、预演、全量预检、100步上限与注入磁盘错误后的部分提交反馈。前端 Vitest 验证文件监听补扫、真实 CLI 写盘到适配器/Repository 加载，以及四个相关 store 刷新。CLI 为 Node 入口，修改 CLI 本身无需重新打桌面 exe；桌面文件监听逻辑修改需要重新打包，已打开的旧版窗口保持旧行为。
