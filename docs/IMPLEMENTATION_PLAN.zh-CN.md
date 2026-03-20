# Git Insight Implementation Plan (终态)

## Phase 1 - 数据与查询底座

1. PostgreSQL 模型
   - projects / branches / commit_events / branch_commit_refs
2. 统计查询
   - leaderboard
   - evolution (daily/weekly/monthly/yearly)
3. 接口稳定化
   - 参数校验
   - full cycle 查询

## Phase 2 - 采集链路

1. 首次全量回填
   - `COLLECTOR_INITIAL_BACKFILL_DAYS`
2. 持续增量
   - `last_scanned_at` 游标
   - overlap days
3. 分支级采集
   - 分支发现
   - 分支提交映射

## Phase 3 - 项目完整周期看板

1. 过滤器
   - project
   - branch
   - groupBy (day/week/month/year)
   - full cycle toggle
2. 可视化
   - 项目演进趋势图
   - 成员贡献占比图
   - 成员贡献演进图
3. 表格
   - 成员评分榜
   - 周期明细

## Phase 4 - Git 平台连接器与 webhook

1. Provider 模式
   - filesystem
   - gitlab
   - gitea
2. Mirror 同步
   - clone --mirror
   - fetch --prune
3. Webhook 队列
   - API 入队 `collector_triggers`
   - Collector 消费 trigger 并增量扫描

## Phase 5 - 稳定性与可观测性

1. 失败重试与失败标记
2. 扫描日志与错误追踪
3. 性能优化（索引/聚合）

## 当前完成状态

- [x] Branch-aware 数据模型与查询
- [x] 完整周期 evolution API
- [x] 前端完整周期看板（项目/成员/日周月年）
- [x] GitLab/Gitea provider 模式采集
- [x] GitLab/Gitea webhook -> trigger -> collector 消费链路
- [x] 构建与类型检查通过

## 推荐上线步骤

1. `pnpm db:migrate`
2. 执行首次全量回填
3. 启动 `pnpm dev`
4. 验证 `/stats/evolution` 与首页看板
5. 配置 webhook 并观察 trigger 消费
