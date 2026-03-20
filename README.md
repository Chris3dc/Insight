# Git Insight Monorepo

A branch-aware Git analytics platform for **full project lifecycle evolution**.

## What this project focuses on

- Project-centric lifecycle dashboard (not task board)
- Filter by **project + branch**
- Time granularity: **daily / weekly / monthly / yearly**
- Member contribution metrics and workload score
- Full initialization + continuous incremental ingestion
- Optional Git platform connectors (GitLab/Gitea API + webhook triggers)

## Monorepo structure

```text
apps/
  web/        Next.js + React dashboard
  api/        Fastify API service
  collector/  ingestion worker (filesystem or Git provider)
packages/
  db/         PostgreSQL access + SQL migrations
docs/
  PRD.zh-CN.md
  IMPLEMENTATION_PLAN.zh-CN.md
```

## Core architecture

1. Run one-time historical backfill into PostgreSQL.
2. Keep ingesting incrementally (overlap window to avoid misses).
3. Query project lifecycle views in API.
4. Render dashboard in web app.
5. (Optional) receive webhook events to trigger fast incremental scans.

## Quick start

1. Install dependencies

```bash
pnpm install
```

2. Create env file

```bash
cp .env.example .env
```

3. Configure at least:

- `DATABASE_URL`
- `COLLECTOR_REPO_ROOTS` (filesystem mode)
- `NEXT_PUBLIC_API_BASE_URL`

4. Run DB migrations

```bash
pnpm db:migrate
```

5. Initial historical backfill (example: 10 years)

```bash
# PowerShell
$env:COLLECTOR_INITIAL_BACKFILL_DAYS=3650
$env:COLLECTOR_RUN_ONCE=true
pnpm --filter @git-insight/collector exec tsx src/index.ts
```

6. Start all apps

```bash
pnpm dev
```

- Web: `http://localhost:3000`
- API: `http://localhost:4000`

## Dashboard APIs

- `GET /projects`
- `GET /branches?projectId=<id>`
- `GET /stats/leaderboard?projectId=<id>&branchId=<id>&full=true`
- `GET /stats/evolution?projectId=<id>&branchId=<id>&groupBy=yearly&full=true`
- `GET /stats/member-evolution?projectId=<id>&memberEmail=<email>&groupBy=monthly&full=true`

`/stats/evolution` supports `groupBy=daily|weekly|monthly|yearly`.

## Collector modes

### 1) Filesystem mode (default)

- `COLLECTOR_SOURCE=filesystem`
- `COLLECTOR_REPO_ROOTS=C:/repos,D:/mirror`

### 2) GitLab mode

- `COLLECTOR_SOURCE=gitlab`
- `COLLECTOR_PROVIDER_API_BASE_URL=https://gitlab.example.com`
- `COLLECTOR_PROVIDER_TOKEN=<token>`
- `COLLECTOR_MIRROR_ROOT=C:/git-mirrors`

### 3) Gitea mode

- `COLLECTOR_SOURCE=gitea`
- `COLLECTOR_PROVIDER_API_BASE_URL=https://gitea.example.com`
- `COLLECTOR_PROVIDER_TOKEN=<token>`
- `COLLECTOR_MIRROR_ROOT=C:/git-mirrors`

Optional filters:

- `COLLECTOR_PROVIDER_NAMESPACE=<group-or-owner-prefix>`
- `COLLECTOR_PROVIDER_PAGE_SIZE=100`
- `COLLECTOR_WEBHOOK_ONLY=true` (only process webhook-triggered repos)
- `COLLECTOR_TRIGGER_MAX_RETRIES=5`
- `COLLECTOR_TRIGGER_BASE_DELAY_SECONDS=30`

## Webhook integration (GitLab / Gitea)

Webhook lets Git platform push events trigger incremental collection immediately, instead of waiting for the next poll cycle.

### Endpoints

- GitLab: `POST /integrations/webhook/gitlab`
- Gitea: `POST /integrations/webhook/gitea`

### How it works

1. Git platform sends push event payload to API webhook endpoint.
2. API verifies token/signature and writes a row into `collector_triggers`.
3. Collector consumes pending triggers first, then runs targeted repo/branch scan.
4. If trigger processing fails, collector retries with exponential backoff.

### Required env vars

- `GITLAB_WEBHOOK_SECRET`:
  - validated from request header `x-gitlab-token`.
- `GITEA_WEBHOOK_SECRET`:
  - validated from `x-gitea-token` (or `x-gitea-signature` HMAC path).
- `COLLECTOR_WEBHOOK_ONLY=true|false`:
  - `true`: process webhook-triggered repos only.
  - `false`: process webhooks + normal periodic scan.
- `COLLECTOR_TRIGGER_MAX_RETRIES` and `COLLECTOR_TRIGGER_BASE_DELAY_SECONDS`:
  - control retry count and retry delay base.

### GitLab setup (project-level webhook)

1. Open GitLab project.
2. Go to `Settings > Webhooks`.
3. Add webhook:
   - URL: `http(s)://<your-api-host>:4000/integrations/webhook/gitlab`
   - Secret token: same value as local `GITLAB_WEBHOOK_SECRET`
   - Trigger: enable `Push events` (recommended minimum)
4. Save webhook.
5. Use GitLab "Test" on `Push events`.

Notes:

- URL must be reachable by GitLab server. `localhost` only works if GitLab runs on the same machine.
- For self-managed internal networks, ensure firewall and reverse proxy allow inbound webhook traffic.
- If both group and project webhooks point to same endpoint, one push can generate duplicate calls.

### Gitea setup (project webhook)

1. Open repository in Gitea.
2. Go to `Settings > Webhooks`.
3. Add webhook:
   - Target URL: `http(s)://<your-api-host>:4000/integrations/webhook/gitea`
   - Secret: same value as local `GITEA_WEBHOOK_SECRET`
   - Event: `Push` (recommended minimum)
4. Save and send test delivery.

### Permission requirements

- In GitLab:
  - project webhook usually requires `Maintainer` or higher on project.
  - group webhook usually requires `Owner` on group.
- For collection itself, collector still needs repository read permission (SSH key or token) to fetch/clone.

### Quick verification checklist

1. API and collector are running.
2. Trigger one push (or use webhook test send).
3. API logs show incoming `POST /integrations/webhook/gitlab` or `/gitea`.
4. Collector logs show `Processing webhook triggers: <n>`.
5. Dashboard data updates for target project/branch.

### Optional manual test (without Git platform UI)

GitLab-style quick test:

```bash
curl -X POST "http://localhost:4000/integrations/webhook/gitlab" \
  -H "Content-Type: application/json" \
  -H "x-gitlab-token: <GITLAB_WEBHOOK_SECRET>" \
  -H "x-gitlab-event: Push Hook" \
  -d "{\"ref\":\"refs/heads/main\",\"project\":{\"path_with_namespace\":\"group/repo\",\"git_http_url\":\"https://gitlab.example.com/group/repo.git\"},\"commits\":[]}"
```

### Common failure cases

- `403 Invalid gitlab webhook token`:
  - webhook secret in Git platform does not match local env.
- `Missing repository url in payload`:
  - provider payload does not contain clone URL fields expected by endpoint.
- Trigger created but no data update:
  - collector not running, mirror/fetch permission denied, or target branch has no new commits.
- Delayed update:
  - retry backoff is active due to previous failures; inspect collector logs.

## Troubleshooting

### `Cannot find module './594.js'` (or other `.next` cache errors)

```bash
pnpm web:clean
pnpm --filter @git-insight/web dev
```

or

```bash
pnpm web:reset
```

### No data on dashboard

1. Ensure collector has run at least once.
2. Verify `COLLECTOR_REPO_ROOTS` or provider config.
3. Query `GET /projects` and `GET /branches?projectId=<id>` first.
4. For full lifecycle views, use `full=true`.
