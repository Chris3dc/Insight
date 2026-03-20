import { pool } from "./client.js";
import type {
  BranchCommitRefInput,
  BranchRecord,
  CollectorTriggerInput,
  CollectorTriggerRecord,
  CommitEventInput,
  DailyStatItem,
  EvolutionStats,
  LeaderboardItem,
  MemberEvolutionStats,
  ProjectRecord,
  ProjectStatItem
} from "./types.js";

function toDate(value: string | Date | null): Date | null {
  if (!value) {
    return null;
  }
  if (value instanceof Date) {
    return value;
  }
  return new Date(value);
}

export async function upsertProject(input: {
  key: string;
  name: string;
  repoUrl?: string | null;
}): Promise<ProjectRecord> {
  if (input.repoUrl) {
    const existingByRepoUrl = await pool.query<{
      id: number;
      key: string;
      name: string;
      repo_url: string | null;
    }>(
      `
        SELECT id, key, name, repo_url
        FROM projects
        WHERE repo_url = $1
        LIMIT 1
      `,
      [input.repoUrl]
    );

    if (existingByRepoUrl.rows.length > 0) {
      const existing = existingByRepoUrl.rows[0];
      try {
        const updated = await pool.query<{
          id: number;
          key: string;
          name: string;
          repo_url: string | null;
        }>(
          `
            UPDATE projects
            SET key = $2,
                name = $3,
                repo_url = $4
            WHERE id = $1
            RETURNING id, key, name, repo_url
          `,
          [existing.id, input.key, input.name, input.repoUrl]
        );

        const row = updated.rows[0];
        return {
          id: Number(row.id),
          key: row.key,
          name: row.name,
          repoUrl: row.repo_url
        };
      } catch (error) {
        const code =
          typeof error === "object" && error !== null && "code" in error
            ? String((error as { code?: unknown }).code ?? "")
            : "";
        if (code !== "23505") {
          throw error;
        }
        // Fallback to key-based upsert below if key uniqueness collides.
      }
    }
  }

  const result = await pool.query<{
    id: number;
    key: string;
    name: string;
    repo_url: string | null;
  }>(
    `
      INSERT INTO projects (key, name, repo_url)
      VALUES ($1, $2, $3)
      ON CONFLICT (key) DO UPDATE
      SET name = EXCLUDED.name,
          repo_url = EXCLUDED.repo_url
      RETURNING id, key, name, repo_url
    `,
    [input.key, input.name, input.repoUrl ?? null]
  );

  const row = result.rows[0];
  return {
    id: Number(row.id),
    key: row.key,
    name: row.name,
    repoUrl: row.repo_url
  };
}

export async function upsertBranch(input: {
  projectId: number;
  name: string;
  remoteName?: string;
}): Promise<BranchRecord> {
  const result = await pool.query<{
    id: number;
    project_id: number;
    name: string;
    remote_name: string;
    last_seen_at: string | Date;
    last_scanned_at: string | Date | null;
    last_scanned_sha: string | null;
  }>(
    `
      INSERT INTO branches (
        project_id,
        name,
        remote_name,
        last_seen_at
      )
      VALUES ($1, $2, $3, NOW())
      ON CONFLICT (project_id, name) DO UPDATE
      SET remote_name = EXCLUDED.remote_name,
          last_seen_at = NOW()
      RETURNING id, project_id, name, remote_name, last_seen_at, last_scanned_at, last_scanned_sha
    `,
    [input.projectId, input.name, input.remoteName ?? "origin"]
  );

  const row = result.rows[0];
  return {
    id: Number(row.id),
    projectId: Number(row.project_id),
    name: row.name,
    remoteName: row.remote_name,
    lastSeenAt: toDate(row.last_seen_at) ?? new Date(),
    lastScannedAt: toDate(row.last_scanned_at),
    lastScannedSha: row.last_scanned_sha
  };
}

export async function markBranchScanned(input: {
  branchId: number;
  scannedAt: Date;
  lastScannedSha?: string | null;
}): Promise<void> {
  await pool.query(
    `
      UPDATE branches
      SET last_scanned_at = $2,
          last_scanned_sha = COALESCE($3, last_scanned_sha),
          last_seen_at = NOW()
      WHERE id = $1
    `,
    [input.branchId, input.scannedAt, input.lastScannedSha ?? null]
  );
}

export async function upsertBranchCommitRef(input: BranchCommitRefInput): Promise<void> {
  await pool.query(
    `
      INSERT INTO branch_commit_refs (branch_id, project_id, sha)
      VALUES ($1, $2, $3)
      ON CONFLICT (branch_id, sha) DO NOTHING
    `,
    [input.branchId, input.projectId, input.sha]
  );
}

export async function upsertCommitEvent(input: CommitEventInput): Promise<void> {
  await pool.query(
    `
      INSERT INTO commit_events (
        project_id,
        sha,
        author_name,
        author_email,
        authored_at,
        message,
        files_changed,
        additions,
        deletions,
        is_merge
      )
      VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10)
      ON CONFLICT (project_id, sha) DO NOTHING
    `,
    [
      input.projectId,
      input.sha,
      input.authorName,
      input.authorEmail,
      input.authoredAt,
      input.message,
      input.filesChanged,
      input.additions,
      input.deletions,
      input.isMerge
    ]
  );
}

export async function listProjects(): Promise<ProjectRecord[]> {
  const result = await pool.query<{
    id: number;
    key: string;
    name: string;
    repo_url: string | null;
  }>(
    `
      SELECT id, key, name, repo_url
      FROM projects
      ORDER BY name ASC
    `
  );

  return result.rows.map((row) => ({
    id: Number(row.id),
    key: row.key,
    name: row.name,
    repoUrl: row.repo_url
  }));
}

export async function listBranches(args: {
  projectId?: number;
}): Promise<BranchRecord[]> {
  const result = await pool.query<{
    id: number;
    project_id: number;
    name: string;
    remote_name: string;
    last_seen_at: string | Date;
    last_scanned_at: string | Date | null;
    last_scanned_sha: string | null;
  }>(
    `
      SELECT
        id,
        project_id,
        name,
        remote_name,
        last_seen_at,
        last_scanned_at,
        last_scanned_sha
      FROM branches
      WHERE ($1::bigint IS NULL OR project_id = $1)
      ORDER BY name ASC
    `,
    [args.projectId ?? null]
  );

  return result.rows.map((row) => ({
    id: Number(row.id),
    projectId: Number(row.project_id),
    name: row.name,
    remoteName: row.remote_name,
    lastSeenAt: toDate(row.last_seen_at) ?? new Date(),
    lastScannedAt: toDate(row.last_scanned_at),
    lastScannedSha: row.last_scanned_sha
  }));
}

export async function listMembers(args: {
  from: Date;
  to: Date;
  projectId?: number;
  branchId?: number;
}): Promise<Array<{ memberEmail: string; memberName: string }>> {
  const result = await pool.query<{
    member_email: string;
    member_name: string;
  }>(
    `
      SELECT
        ce.author_email AS member_email,
        MAX(ce.author_name) AS member_name
      FROM commit_events ce
      WHERE ce.authored_at >= $1
        AND ce.authored_at < $2
        AND ce.is_merge = FALSE
        AND ($3::bigint IS NULL OR ce.project_id = $3)
        AND (
          $4::bigint IS NULL
          OR EXISTS (
            SELECT 1
            FROM branch_commit_refs bcr
            WHERE bcr.project_id = ce.project_id
              AND bcr.sha = ce.sha
              AND bcr.branch_id = $4
          )
        )
      GROUP BY ce.author_email
      ORDER BY member_email ASC
    `,
    [args.from, args.to, args.projectId ?? null, args.branchId ?? null]
  );

  return result.rows.map((row) => ({
    memberEmail: row.member_email,
    memberName: row.member_name
  }));
}

export async function queryDailyStats(args: {
  from: Date;
  to: Date;
  projectId?: number;
  branchId?: number;
}): Promise<DailyStatItem[]> {
  const result = await pool.query<{
    stat_date: string;
    member_email: string;
    member_name: string;
    commit_count: number;
    total_files: number;
    total_additions: number;
    total_deletions: number;
  }>(
    `
      SELECT
        DATE(ce.authored_at)::text AS stat_date,
        ce.author_email AS member_email,
        MAX(ce.author_name) AS member_name,
        COUNT(*)::int AS commit_count,
        COALESCE(SUM(ce.files_changed), 0)::int AS total_files,
        COALESCE(SUM(ce.additions), 0)::int AS total_additions,
        COALESCE(SUM(ce.deletions), 0)::int AS total_deletions
      FROM commit_events ce
      WHERE ce.authored_at >= $1
        AND ce.authored_at < $2
        AND ce.is_merge = FALSE
        AND ($3::bigint IS NULL OR ce.project_id = $3)
        AND (
          $4::bigint IS NULL
          OR EXISTS (
            SELECT 1
            FROM branch_commit_refs bcr
            WHERE bcr.project_id = ce.project_id
              AND bcr.sha = ce.sha
              AND bcr.branch_id = $4
          )
        )
      GROUP BY DATE(ce.authored_at), ce.author_email
      ORDER BY stat_date DESC, member_email ASC
    `,
    [args.from, args.to, args.projectId ?? null, args.branchId ?? null]
  );

  return result.rows.map((row) => ({
    statDate: row.stat_date,
    memberEmail: row.member_email,
    memberName: row.member_name,
    commitCount: row.commit_count,
    totalFiles: row.total_files,
    totalAdditions: row.total_additions,
    totalDeletions: row.total_deletions
  }));
}

export async function queryLeaderboard(args: {
  from: Date;
  to: Date;
  projectId?: number;
  branchId?: number;
}): Promise<LeaderboardItem[]> {
  const result = await pool.query<{
    member_email: string;
    member_name: string;
    total_commits: number;
    total_files: number;
    total_additions: number;
    total_deletions: number;
    active_days: number;
    score: number;
  }>(
    `
      WITH base AS (
        SELECT
          ce.author_email AS member_email,
          MAX(ce.author_name) AS member_name,
          COUNT(*)::float AS total_commits,
          COALESCE(SUM(ce.files_changed), 0)::float AS total_files,
          COALESCE(SUM(ce.additions), 0)::float AS total_additions,
          COALESCE(SUM(ce.deletions), 0)::float AS total_deletions,
          COUNT(DISTINCT DATE(ce.authored_at))::float AS active_days
        FROM commit_events ce
        WHERE ce.authored_at >= $1
          AND ce.authored_at < $2
          AND ce.is_merge = FALSE
          AND ($3::bigint IS NULL OR ce.project_id = $3)
          AND (
            $4::bigint IS NULL
            OR EXISTS (
              SELECT 1
              FROM branch_commit_refs bcr
              WHERE bcr.project_id = ce.project_id
                AND bcr.sha = ce.sha
                AND bcr.branch_id = $4
            )
          )
        GROUP BY ce.author_email
      ),
      normalized AS (
        SELECT
          member_email,
          member_name,
          total_commits,
          total_files,
          total_additions,
          total_deletions,
          active_days,
          MAX(total_commits) OVER () AS max_commits,
          MAX(total_files) OVER () AS max_files,
          MAX(total_additions + total_deletions) OVER () AS max_changes,
          MAX(active_days) OVER () AS max_active_days
        FROM base
      )
      SELECT
        member_email,
        member_name,
        total_commits::int,
        total_files::int,
        total_additions::int,
        total_deletions::int,
        active_days::int,
        ROUND(
          (
            100 * (
              0.35 * COALESCE(active_days / NULLIF(max_active_days, 0), 0) +
              0.30 * COALESCE((total_additions + total_deletions) / NULLIF(max_changes, 0), 0) +
              0.20 * COALESCE(total_files / NULLIF(max_files, 0), 0) +
              0.15 * COALESCE(total_commits / NULLIF(max_commits, 0), 0)
            )
          )::numeric,
          2
        ) AS score
      FROM normalized
      ORDER BY score DESC, member_email ASC
    `,
    [args.from, args.to, args.projectId ?? null, args.branchId ?? null]
  );

  return result.rows.map((row) => ({
    memberEmail: row.member_email,
    memberName: row.member_name,
    totalCommits: row.total_commits,
    totalFiles: row.total_files,
    totalAdditions: row.total_additions,
    totalDeletions: row.total_deletions,
    activeDays: row.active_days,
    score: Number(row.score)
  }));
}

export async function queryProjectStats(args: {
  from: Date;
  to: Date;
  projectId?: number;
  branchId?: number;
}): Promise<ProjectStatItem[]> {
  const result = await pool.query<{
    project_id: number | string;
    project_name: string;
    total_commits: number;
    total_files: number;
    total_additions: number;
    total_deletions: number;
    active_members: number;
    active_days: number;
    last_commit_at: string;
  }>(
    `
      SELECT
        p.id AS project_id,
        p.name AS project_name,
        COUNT(*)::int AS total_commits,
        COALESCE(SUM(ce.files_changed), 0)::int AS total_files,
        COALESCE(SUM(ce.additions), 0)::int AS total_additions,
        COALESCE(SUM(ce.deletions), 0)::int AS total_deletions,
        COUNT(DISTINCT ce.author_email)::int AS active_members,
        COUNT(DISTINCT DATE(ce.authored_at))::int AS active_days,
        MAX(ce.authored_at)::text AS last_commit_at
      FROM commit_events ce
      JOIN projects p ON p.id = ce.project_id
      WHERE ce.authored_at >= $1
        AND ce.authored_at < $2
        AND ce.is_merge = FALSE
        AND ($3::bigint IS NULL OR ce.project_id = $3)
        AND (
          $4::bigint IS NULL
          OR EXISTS (
            SELECT 1
            FROM branch_commit_refs bcr
            WHERE bcr.project_id = ce.project_id
              AND bcr.sha = ce.sha
              AND bcr.branch_id = $4
          )
        )
      GROUP BY p.id, p.name
      ORDER BY total_commits DESC, project_name ASC
    `,
    [args.from, args.to, args.projectId ?? null, args.branchId ?? null]
  );

  return result.rows.map((row) => ({
    projectId: Number(row.project_id),
    projectName: row.project_name,
    totalCommits: row.total_commits,
    totalFiles: row.total_files,
    totalAdditions: row.total_additions,
    totalDeletions: row.total_deletions,
    activeMembers: row.active_members,
    activeDays: row.active_days,
    lastCommitAt: row.last_commit_at
  }));
}

function periodBucketSql(groupBy: "daily" | "weekly" | "monthly" | "yearly"): string {
  if (groupBy === "yearly") {
    return "TO_CHAR(DATE_TRUNC('year', ce.authored_at), 'YYYY')";
  }
  if (groupBy === "monthly") {
    return "TO_CHAR(DATE_TRUNC('month', ce.authored_at), 'YYYY-MM')";
  }
  if (groupBy === "weekly") {
    return "TO_CHAR(DATE_TRUNC('week', ce.authored_at), 'IYYY-\"W\"IW')";
  }
  return "TO_CHAR(DATE(ce.authored_at), 'YYYY-MM-DD')";
}

export async function queryEvolutionStats(args: {
  from: Date;
  to: Date;
  groupBy: "daily" | "weekly" | "monthly" | "yearly";
  projectId?: number;
  branchId?: number;
}): Promise<EvolutionStats> {
  const bucketExpr = periodBucketSql(args.groupBy);
  const params = [args.from, args.to, args.projectId ?? null, args.branchId ?? null];
  const baseFilter = `
      ce.authored_at >= $1
      AND ce.authored_at < $2
      AND ce.is_merge = FALSE
      AND ($3::bigint IS NULL OR ce.project_id = $3)
      AND (
        $4::bigint IS NULL
        OR EXISTS (
          SELECT 1
          FROM branch_commit_refs bcr
          WHERE bcr.project_id = ce.project_id
            AND bcr.sha = ce.sha
            AND bcr.branch_id = $4
        )
      )
  `;

  const summaryResult = await pool.query<{
    total_commits: number;
    total_files: number;
    total_additions: number;
    total_deletions: number;
    active_members: number;
    active_periods: number;
    first_commit_at: string | null;
    last_commit_at: string | null;
  }>(
    `
      SELECT
        COUNT(*)::int AS total_commits,
        COALESCE(SUM(ce.files_changed), 0)::int AS total_files,
        COALESCE(SUM(ce.additions), 0)::int AS total_additions,
        COALESCE(SUM(ce.deletions), 0)::int AS total_deletions,
        COUNT(DISTINCT ce.author_email)::int AS active_members,
        COUNT(DISTINCT ${bucketExpr})::int AS active_periods,
        MIN(ce.authored_at)::text AS first_commit_at,
        MAX(ce.authored_at)::text AS last_commit_at
      FROM commit_events ce
      WHERE ${baseFilter}
    `,
    params
  );

  const periodsResult = await pool.query<{
    period: string;
    total_commits: number;
    total_files: number;
    total_additions: number;
    total_deletions: number;
    active_members: number;
  }>(
    `
      SELECT
        ${bucketExpr} AS period,
        COUNT(*)::int AS total_commits,
        COALESCE(SUM(ce.files_changed), 0)::int AS total_files,
        COALESCE(SUM(ce.additions), 0)::int AS total_additions,
        COALESCE(SUM(ce.deletions), 0)::int AS total_deletions,
        COUNT(DISTINCT ce.author_email)::int AS active_members
      FROM commit_events ce
      WHERE ${baseFilter}
      GROUP BY period
      ORDER BY period ASC
    `,
    params
  );

  const memberPeriodsResult = await pool.query<{
    period: string;
    member_email: string;
    member_name: string;
    total_commits: number;
    total_files: number;
    total_additions: number;
    total_deletions: number;
  }>(
    `
      SELECT
        ${bucketExpr} AS period,
        ce.author_email AS member_email,
        MAX(ce.author_name) AS member_name,
        COUNT(*)::int AS total_commits,
        COALESCE(SUM(ce.files_changed), 0)::int AS total_files,
        COALESCE(SUM(ce.additions), 0)::int AS total_additions,
        COALESCE(SUM(ce.deletions), 0)::int AS total_deletions
      FROM commit_events ce
      WHERE ${baseFilter}
      GROUP BY period, ce.author_email
      ORDER BY period ASC, total_commits DESC
    `,
    params
  );

  const membersResult = await pool.query<{
    member_email: string;
    member_name: string;
    total_commits: number;
    total_files: number;
    total_additions: number;
    total_deletions: number;
    active_periods: number;
  }>(
    `
      SELECT
        ce.author_email AS member_email,
        MAX(ce.author_name) AS member_name,
        COUNT(*)::int AS total_commits,
        COALESCE(SUM(ce.files_changed), 0)::int AS total_files,
        COALESCE(SUM(ce.additions), 0)::int AS total_additions,
        COALESCE(SUM(ce.deletions), 0)::int AS total_deletions,
        COUNT(DISTINCT ${bucketExpr})::int AS active_periods
      FROM commit_events ce
      WHERE ${baseFilter}
      GROUP BY ce.author_email
      ORDER BY total_commits DESC, member_email ASC
    `,
    params
  );

  const summaryRow = summaryResult.rows[0] ?? {
    total_commits: 0,
    total_files: 0,
    total_additions: 0,
    total_deletions: 0,
    active_members: 0,
    active_periods: 0,
    first_commit_at: null,
    last_commit_at: null
  };

  return {
    summary: {
      totalCommits: summaryRow.total_commits,
      totalFiles: summaryRow.total_files,
      totalAdditions: summaryRow.total_additions,
      totalDeletions: summaryRow.total_deletions,
      activeMembers: summaryRow.active_members,
      activePeriods: summaryRow.active_periods,
      firstCommitAt: summaryRow.first_commit_at,
      lastCommitAt: summaryRow.last_commit_at
    },
    periods: periodsResult.rows.map((row) => ({
      period: row.period,
      totalCommits: row.total_commits,
      totalFiles: row.total_files,
      totalAdditions: row.total_additions,
      totalDeletions: row.total_deletions,
      activeMembers: row.active_members
    })),
    memberPeriods: memberPeriodsResult.rows.map((row) => ({
      period: row.period,
      memberEmail: row.member_email,
      memberName: row.member_name,
      totalCommits: row.total_commits,
      totalFiles: row.total_files,
      totalAdditions: row.total_additions,
      totalDeletions: row.total_deletions
    })),
    members: membersResult.rows.map((row) => ({
      memberEmail: row.member_email,
      memberName: row.member_name,
      totalCommits: row.total_commits,
      totalFiles: row.total_files,
      totalAdditions: row.total_additions,
      totalDeletions: row.total_deletions,
      activePeriods: row.active_periods
    }))
  };
}

export async function queryMemberEvolutionStats(args: {
  from: Date;
  to: Date;
  groupBy: "daily" | "weekly" | "monthly" | "yearly";
  memberEmail: string;
  projectId?: number;
  branchId?: number;
}): Promise<MemberEvolutionStats> {
  const bucketExpr = periodBucketSql(args.groupBy);
  const params = [args.from, args.to, args.projectId ?? null, args.branchId ?? null, args.memberEmail];
  const baseFilter = `
      ce.authored_at >= $1
      AND ce.authored_at < $2
      AND ce.is_merge = FALSE
      AND ($3::bigint IS NULL OR ce.project_id = $3)
      AND (
        $4::bigint IS NULL
        OR EXISTS (
          SELECT 1
          FROM branch_commit_refs bcr
          WHERE bcr.project_id = ce.project_id
            AND bcr.sha = ce.sha
            AND bcr.branch_id = $4
        )
      )
      AND ce.author_email = $5
  `;

  const summaryResult = await pool.query<{
    member_email: string;
    member_name: string;
    total_commits: number;
    total_files: number;
    total_additions: number;
    total_deletions: number;
    active_periods: number;
    first_commit_at: string | null;
    last_commit_at: string | null;
  }>(
    `
      SELECT
        ce.author_email AS member_email,
        MAX(ce.author_name) AS member_name,
        COUNT(*)::int AS total_commits,
        COALESCE(SUM(ce.files_changed), 0)::int AS total_files,
        COALESCE(SUM(ce.additions), 0)::int AS total_additions,
        COALESCE(SUM(ce.deletions), 0)::int AS total_deletions,
        COUNT(DISTINCT ${bucketExpr})::int AS active_periods,
        MIN(ce.authored_at)::text AS first_commit_at,
        MAX(ce.authored_at)::text AS last_commit_at
      FROM commit_events ce
      WHERE ${baseFilter}
      GROUP BY ce.author_email
    `,
    params
  );

  const periodsResult = await pool.query<{
    period: string;
    total_commits: number;
    total_files: number;
    total_additions: number;
    total_deletions: number;
  }>(
    `
      SELECT
        ${bucketExpr} AS period,
        COUNT(*)::int AS total_commits,
        COALESCE(SUM(ce.files_changed), 0)::int AS total_files,
        COALESCE(SUM(ce.additions), 0)::int AS total_additions,
        COALESCE(SUM(ce.deletions), 0)::int AS total_deletions
      FROM commit_events ce
      WHERE ${baseFilter}
      GROUP BY period
      ORDER BY period ASC
    `,
    params
  );

  const summaryRow = summaryResult.rows[0] ?? {
    member_email: args.memberEmail,
    member_name: args.memberEmail,
    total_commits: 0,
    total_files: 0,
    total_additions: 0,
    total_deletions: 0,
    active_periods: 0,
    first_commit_at: null,
    last_commit_at: null
  };

  return {
    summary: {
      memberEmail: summaryRow.member_email,
      memberName: summaryRow.member_name,
      totalCommits: summaryRow.total_commits,
      totalFiles: summaryRow.total_files,
      totalAdditions: summaryRow.total_additions,
      totalDeletions: summaryRow.total_deletions,
      activePeriods: summaryRow.active_periods,
      firstCommitAt: summaryRow.first_commit_at,
      lastCommitAt: summaryRow.last_commit_at
    },
    periods: periodsResult.rows.map((row) => ({
      period: row.period,
      totalCommits: row.total_commits,
      totalFiles: row.total_files,
      totalAdditions: row.total_additions,
      totalDeletions: row.total_deletions
    }))
  };
}

type CollectorTriggerRow = {
  id: number;
  provider: string;
  project_key: string | null;
  repo_url: string;
  branch: string | null;
  event_name: string | null;
  payload: unknown | null;
  status: "pending" | "processing" | "processed" | "failed";
  attempt_count: number;
  next_attempt_at: string | Date;
  error_message: string | null;
  created_at: string | Date;
  processed_at: string | Date | null;
};

function toCollectorTriggerRecord(row: CollectorTriggerRow): CollectorTriggerRecord {
  return {
    id: Number(row.id),
    provider: row.provider,
    projectKey: row.project_key,
    repoUrl: row.repo_url,
    branch: row.branch,
    eventName: row.event_name,
    payload: row.payload,
    status: row.status,
    attemptCount: Number(row.attempt_count),
    nextAttemptAt: toDate(row.next_attempt_at) ?? new Date(),
    errorMessage: row.error_message,
    createdAt: toDate(row.created_at) ?? new Date(),
    processedAt: toDate(row.processed_at)
  };
}

export async function enqueueCollectorTrigger(input: CollectorTriggerInput): Promise<CollectorTriggerRecord> {
  const result = await pool.query<CollectorTriggerRow>(
    `
      INSERT INTO collector_triggers (
        provider,
        project_key,
        repo_url,
        branch,
        event_name,
        payload,
        status
      )
      VALUES ($1, $2, $3, $4, $5, $6::jsonb, 'pending')
      RETURNING
        id,
        provider,
        project_key,
        repo_url,
        branch,
        event_name,
        payload,
        status,
        attempt_count,
        next_attempt_at,
        error_message,
        created_at,
        processed_at
    `,
    [
      input.provider,
      input.projectKey ?? null,
      input.repoUrl,
      input.branch ?? null,
      input.eventName ?? null,
      JSON.stringify(input.payload ?? null)
    ]
  );

  return toCollectorTriggerRecord(result.rows[0]);
}

export async function claimCollectorTriggers(limit = 30): Promise<CollectorTriggerRecord[]> {
  const result = await pool.query<CollectorTriggerRow>(
    `
      WITH picked AS (
        SELECT id
        FROM collector_triggers
        WHERE status = 'pending'
          AND next_attempt_at <= NOW()
        ORDER BY created_at ASC
        LIMIT $1
        FOR UPDATE SKIP LOCKED
      )
      UPDATE collector_triggers t
      SET status = 'processing'
      FROM picked
      WHERE t.id = picked.id
      RETURNING
        t.id,
        t.provider,
        t.project_key,
        t.repo_url,
        t.branch,
        t.event_name,
        t.payload,
        t.status,
        t.attempt_count,
        t.next_attempt_at,
        t.error_message,
        t.created_at,
        t.processed_at
    `,
    [limit]
  );

  return result.rows.map(toCollectorTriggerRecord);
}

export async function markCollectorTriggerSucceeded(triggerId: number): Promise<void> {
  await pool.query(
    `
      UPDATE collector_triggers
      SET status = 'processed',
          error_message = NULL,
          processed_at = NOW()
      WHERE id = $1
    `,
    [triggerId]
  );
}

export async function markCollectorTriggerFailed(input: {
  triggerId: number;
  errorMessage: string;
  maxRetries: number;
  baseDelaySeconds: number;
}): Promise<void> {
  const maxRetries = Math.max(1, input.maxRetries);
  const baseDelay = Math.max(1, input.baseDelaySeconds);

  await pool.query(
    `
      UPDATE collector_triggers
      SET
        attempt_count = attempt_count + 1,
        error_message = $2,
        status = CASE
          WHEN attempt_count + 1 >= $3 THEN 'failed'
          ELSE 'pending'
        END,
        next_attempt_at = CASE
          WHEN attempt_count + 1 >= $3 THEN NOW()
          ELSE NOW() + (($4 * POWER(2, GREATEST(attempt_count, 0))) * INTERVAL '1 second')
        END,
        processed_at = CASE
          WHEN attempt_count + 1 >= $3 THEN NOW()
          ELSE NULL
        END
      WHERE id = $1
    `,
    [input.triggerId, input.errorMessage, maxRetries, baseDelay]
  );
}
