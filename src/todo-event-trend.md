# TODOs — 事件维度趋势/热力图

## 1. Data 层：`useStatsAggregation` 支持标题过滤 [DONE]
   - [x] `computeBucket` 增加可选 `titleFilter` 参数
   - [x] `computeHistory` 传递 `titleFilter`
   - [x] 新增 `useTitleStatsAggregation` hook
   - [x] TypeScript 编译通过，现有测试全部通过

## 2. 实现 EventTitleTrendChart 组件 [DONE]
   - [x] 创建 `src/components/stats/EventTitleTrendChart.tsx`
   - [x] 事件标题选择器（搜索+自动补全下拉，按频率排序）
   - [x] 趋势折线图（复用 trend- CSS 前缀）
   - [x] 统计卡片（本期/平均/峰值/记录次数）
   - [x] 空态提示「选择一个事件标题查看趋势」

## 3. 实现 EventTitleHeatmap 组件 [DONE]
   - [x] 创建 `src/components/stats/EventTitleHeatmap.tsx`
   - [x] 标题选择器（可复用，与 EventTitleTrendChart 各自独立）
   - [x] 一年热力网格，按选中事件的投入时长着色（accent 色，5 级透明度）
   - [x] 悬浮 tooltip 显示日期和时数
   - [x] 空态提示

## 4. 集成到 StatsPage [DONE]
   - [x] `RoutineViewMode` 增加 `'event'`
   - [x] `ROUTINE_VIEWS` 增加 `'event'`
   - [x] 二级 pills 增加「事件」按钮
   - [x] 读取/写入 `?eventTitle=xxx` URL 参数
   - [x] `routineView === 'event'` 时渲染 EventTitleTrendChart + EventTitleHeatmap 垂直堆叠

## 5. 打通回查链路 [DONE — 当前分类趋势 / 热力入口；旧事件标题视图已不在源码]
   - [x] 当前 `YearHeatmap` 日期格点击 / Enter / Space → 对应日期日志；未来日期禁用
   - [x] 当前 `CategoryTrendChart` 数据点按 bucket 索引取真实开始日期；日 / 周 / 月均可用，提供原生键盘日期按钮
   - [x] `/stats/log?date=...` 日期变化触发目标日滚动、聚焦和高亮；日历 fallback 保留目标日期与正确自然周
   - [x] 日期 / 周 / 月聚合均不捏造 `openEvent`；日志中明确单事件才带真实 ID 回日历
   - [x] 根据 registry 实际启用的日志路由决定目标；趋势插件关闭后热力回查退到周日历

现状核对（2026-11-23）：第 2–4 节为历史实现记录；当前不存在 `EventTitleTrendChart.tsx`、`EventTitleHeatmap.tsx` 或 `eventTitle` 子视图。本次完成现有分类趋势 / 热力回查，不将已移除的事件标题视图标为重新实现。
