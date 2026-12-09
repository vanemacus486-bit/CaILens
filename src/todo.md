# TODOs — 日志 Tab 重构

## 1. Create domain/log.ts — daily aggregation data model & pure functions [DONE]
   - [x] Define `DayTimeline` type (aggregates events, done todos, meal summary, sleep status per day)
   - [x] Define `WeekTimeline` type (7 days + weekly summary)
   - [x] Define `computeWeekTimeline()` pure function
   - [x] Define `computeDaySummary()` pure function
   - [x] Write 12 tests for the pure functions (all pass)

## 2. Refactor ActionPage log tab — from 7-column grid to vertical flow list [DONE]
   - [x] Added event store + category store loading
   - [x] Added event loading for the log tab's current week via `loadRange`
   - [x] Replaced `groupTodosByWeekDays` with `computeWeekTimeline` (events + done todos)
   - [x] Replaced `DayCard` grid with `DayTimelineCard` vertical flow list
   - [x] Added empty state that shows when both events and todos are absent

## 3. Implement DayTimelineCard component [DONE]
   - [x] Created `src/features/week-view/DayTimelineCard.tsx`
   - [x] Section: Day summary (total hours + category stack bar + labels)
   - [x] Section: Event timeline (compact event list with time, color bar, title, category tag, duration)
   - [x] Section: Done todos (compact list with strikethrough)
   - [x] Section: Life context (meal summary with short labels like 早·午·晚)
   - [x] Empty state: gray italic "··· 无记录 ···"
   - [x] Click event → navigate to week view with openEvent param

## 4. Enhance WeekNavigation component [DONE]
   - [x] Added `weekTotalHours` prop
   - [x] Show week total hours next to the week label
   - [x] Enhanced completionStats type with optional `totalMs` for tooltips
   - [x] Dot matrix tooltips now show per-day hours

## 5. Connect stats → log navigation [DONE — 当前分类趋势 / 热力入口]
   - [x] `YearHeatmap` 日期格、`CategoryTrendChart` 数据点与键盘日期按钮回查 `/stats/log?date=...`
   - [x] `StatsDateLog` 按 URL 日期加载自然周；同周换日不重复查询，跨周屏蔽旧结果，加载失败可重试
   - [x] 目标日期日志滚动到可见区域、接收焦点并高亮；前后一天与日期输入同步 URL
   - [x] 日期聚合不构造 `openEvent`；只有点击明确的日志事件才传真实事件 ID，并使用事件实际开始日期所在周
   - [x] 日志路由随趋势插件启停；路由不可用时回退 `/week?date=...&week=...&view=week`
   - 当前源码已无旧 `ActionPage` 日志页、`DayTimelineCard` 和 `domain/log.ts`；第 1–4、6 节为历史记录，不代表这些旧文件仍存在。新实现位于 `components/stats/StatsDateLog.tsx`，不向现有 `/action` 规划看板写入失效的 `tab=log`。

## 6. Clean up old code [DONE]
   - [x] Removed `DayCard.tsx` (no longer imported anywhere)
   - [x] Removed `handleDropOnDay` callback (no longer used)
   - [x] Removed unused imports and constants from DayTimelineCard
   - [x] All lint/tsc/test/build pass clean
