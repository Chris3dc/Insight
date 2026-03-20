# Git Insight PRD (项目完整周期看板)

## 1. 目标

构建一套围绕“**项目完整演进周期**”的代码活动分析系统，支持：

- 按项目、分支查看完整历史周期
- 按日/周/月/年观察演进趋势
- 从成员维度查看贡献量与评分
- 自动增量采集，保证看板持续更新

## 2. 不做的事情

- 不做工单/需求管理
- 不做绩效结论系统（评分仅用于趋势观察）
- 不在 v1 做复杂质量分析（如缺陷密度、代码复杂度）

## 3. 用户场景

1. 项目负责人：查看某项目某分支在完整生命周期内的演进状态。
2. 团队管理者：按成员观察贡献分布与活跃度变化。
3. 技术负责人：识别关键节点（高峰期、低谷期、成员变化期）。

## 4. 核心指标

- commits
- files changed
- additions / deletions
- lines changed (additions + deletions)
- active days / active periods
- active members
- workload score (0-100)

## 5. 时间维度

- daily
- weekly
- monthly
- yearly

支持 `full=true` 查看完整周期；也支持按最近 N 天窗口查询。

## 6. 数据架构

1. `projects`: 项目元数据。
2. `branches`: 项目分支。
3. `commit_events`: 提交事实表（按 `project_id + sha` 去重）。
4. `branch_commit_refs`: 分支与提交关系。
5. `collector_triggers`: webhook 增量触发队列。

## 7. 采集策略

- 首次：全量回填（例如 3650 天）。
- 增量：按 `last_scanned_at` 游标 + overlap days 回看。
- 触发：Webhook 写入 trigger，collector 优先消费。

## 8. API 范围

- 项目与分支
  - `GET /projects`
  - `GET /branches?projectId=<id>`
- 看板统计
  - `GET /stats/leaderboard`
  - `GET /stats/evolution`
- 触发接入
  - `POST /integrations/webhook/gitlab`
  - `POST /integrations/webhook/gitea`

## 9. 前端看板范围

- 项目 + 分支 + 粒度 + 完整周期筛选
- 项目演进趋势图（改动行数 + 提交）
- 成员贡献占比图
- 成员贡献演进图
- 成员评分榜
- 周期明细表

## 10. 验收标准

1. 选择任一项目和分支，可展示完整周期数据。
2. 日/周/月/年切换后图表与表格同步变化。
3. 触发 webhook 后 collector 可消费 trigger 并完成增量更新。
4. 页面无运行时报错，API 核心接口可稳定返回。
