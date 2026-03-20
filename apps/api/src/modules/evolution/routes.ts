import { execFile } from "node:child_process";
import type { Dirent } from "node:fs";
import { readdir } from "node:fs/promises";
import path from "node:path";
import { promisify } from "node:util";
import type { FastifyInstance } from "fastify";
import { z } from "zod";

const execFileAsync = promisify(execFile);
const headerPrefix = "__COMMIT__\u001f";
const maxBuffer = 120 * 1024 * 1024;
const ignoredDirNames = new Set([".git", "node_modules", "dist", ".next", ".turbo"]);
const repoCacheTtlMs = 60 * 1000;

type RepoItem = {
  key: string;
  name: string;
  path: string;
  remoteUrl: string | null;
};

type FileChange = {
  path: string;
  additions: number;
  deletions: number;
};

type ParsedCommit = {
  sha: string;
  authorName: string;
  authorEmail: string;
  authoredAt: Date;
  authoredAtIso: string;
  message: string;
  isMerge: boolean;
  filesChanged: number;
  additions: number;
  deletions: number;
  fileChanges: FileChange[];
};

type MemberAggregate = {
  memberEmail: string;
  memberName: string;
  totalCommits: number;
  totalFiles: number;
  totalAdditions: number;
  totalDeletions: number;
  activePeriods: Set<string>;
};

type PeriodAggregate = {
  period: string;
  totalCommits: number;
  totalFiles: number;
  totalAdditions: number;
  totalDeletions: number;
  activeMembers: Set<string>;
};

type MemberPeriodAggregate = {
  period: string;
  memberEmail: string;
  memberName: string;
  totalCommits: number;
  totalFiles: number;
  totalAdditions: number;
  totalDeletions: number;
};

type FileAggregate = {
  path: string;
  touches: number;
  additions: number;
  deletions: number;
};

let repoCache: { expiresAt: number; repos: RepoItem[] } | null = null;

const projectEvolutionQuerySchema = z.object({
  projectKey: z.string().min(1),
  branch: z.string().min(1).optional(),
  from: z.coerce.date().optional(),
  to: z.coerce.date().optional(),
  groupBy: z.enum(["daily", "weekly", "monthly", "yearly"]).optional(),
  includeMerges: z.coerce.boolean().optional(),
  topFiles: z.coerce.number().int().min(1).max(200).optional(),
  format: z.enum(["json", "csv"]).optional()
});

const allProjectsQuerySchema = z.object({
  from: z.coerce.date().optional(),
  to: z.coerce.date().optional(),
  includeMerges: z.coerce.boolean().optional(),
  topMembers: z.coerce.number().int().min(1).max(100).optional()
});

function getRepoRoots(): string[] {
  const value = process.env.REALTIME_REPO_ROOTS ?? process.env.COLLECTOR_REPO_ROOTS ?? "";
  return value
    .split(",")
    .map((item) => item.trim())
    .filter((item) => item.length > 0);
}

function buildProjectKey(repoPath: string): string {
  return repoPath.replace(/[:/\\\s]+/g, "_").toLowerCase();
}

async function runGit(repoPath: string, args: string[]): Promise<string> {
  const { stdout } = await execFileAsync("git", ["-C", repoPath, ...args], {
    maxBuffer
  });
  return stdout;
}

async function discoverRepositories(roots: string[], maxDepth = 4): Promise<string[]> {
  const found = new Set<string>();

  async function walk(currentPath: string, depth: number): Promise<void> {
    if (depth > maxDepth) {
      return;
    }

    let entries: Dirent<string>[] | null = null;
    try {
      entries = await readdir(currentPath, { withFileTypes: true, encoding: "utf8" });
    } catch {
      return;
    }

    if (!entries) {
      return;
    }

    const hasDotGit = entries.some((entry) => entry.isDirectory() && entry.name === ".git");
    if (hasDotGit) {
      found.add(currentPath);
      return;
    }

    await Promise.all(
      entries
        .filter((entry) => entry.isDirectory() && !ignoredDirNames.has(entry.name))
        .map((entry) => walk(path.join(currentPath, entry.name), depth + 1))
    );
  }

  for (const root of roots) {
    await walk(root, 0);
  }

  return [...found];
}

async function getRemoteUrl(repoPath: string): Promise<string | null> {
  try {
    const output = await runGit(repoPath, ["config", "--get", "remote.origin.url"]);
    const trimmed = output.trim();
    return trimmed.length > 0 ? trimmed : null;
  } catch {
    return null;
  }
}

async function listEvolutionRepos(): Promise<RepoItem[]> {
  const now = Date.now();
  if (repoCache && repoCache.expiresAt > now) {
    return repoCache.repos;
  }

  const roots = getRepoRoots();
  if (roots.length === 0) {
    return [];
  }

  const repoPaths = await discoverRepositories(roots);
  const repos = await Promise.all(
    repoPaths.map(async (repoPath) => {
      const remoteUrl = await getRemoteUrl(repoPath);
      return {
        key: buildProjectKey(repoPath),
        name: path.basename(repoPath),
        path: repoPath,
        remoteUrl
      };
    })
  );

  repos.sort((a, b) => a.name.localeCompare(b.name));
  repoCache = {
    expiresAt: now + repoCacheTtlMs,
    repos
  };

  return repos;
}

function buildGitLogArgs(input: { from?: Date; to?: Date; ref?: string }): string[] {
  const args = ["log"];
  if (input.ref) {
    args.push(input.ref);
  }
  if (input.from) {
    args.push(`--since=${input.from.toISOString()}`);
  }
  if (input.to) {
    args.push(`--until=${input.to.toISOString()}`);
  }
  args.push(
    "--numstat",
    "--date=iso-strict",
    "--pretty=format:__COMMIT__%x1f%H%x1f%an%x1f%ae%x1f%aI%x1f%P%x1f%s"
  );
  return args;
}

async function resolveBranchRef(repoPath: string, branchName: string): Promise<string> {
  const trimmed = branchName.trim();
  if (trimmed.length === 0) {
    throw new Error("branch is empty");
  }

  const candidates = [`origin/${trimmed}`, trimmed];
  for (const candidate of candidates) {
    try {
      await runGit(repoPath, ["rev-parse", "--verify", candidate]);
      return candidate;
    } catch {
      // try next candidate
    }
  }

  throw new Error(`Branch not found: ${branchName}`);
}

function parseGitLog(raw: string): ParsedCommit[] {
  const lines = raw.split(/\r?\n/);
  const commits: ParsedCommit[] = [];
  let current: ParsedCommit | null = null;

  for (const line of lines) {
    if (line.startsWith(headerPrefix)) {
      if (current) {
        commits.push(current);
      }

      const parts = line.split("\u001f");
      if (parts.length < 7) {
        current = null;
        continue;
      }

      const authoredAt = new Date(parts[4]);
      if (Number.isNaN(authoredAt.getTime())) {
        current = null;
        continue;
      }

      const parents = parts[5].trim().length === 0 ? [] : parts[5].trim().split(" ");
      current = {
        sha: parts[1],
        authorName: parts[2],
        authorEmail: parts[3],
        authoredAt,
        authoredAtIso: parts[4],
        message: parts[6],
        isMerge: parents.length > 1,
        filesChanged: 0,
        additions: 0,
        deletions: 0,
        fileChanges: []
      };
      continue;
    }

    if (!current) {
      continue;
    }

    const match = /^(\d+|-)\s+(\d+|-)\s+(.+)$/.exec(line);
    if (!match) {
      continue;
    }

    const additions = match[1] === "-" ? 0 : Number(match[1]);
    const deletions = match[2] === "-" ? 0 : Number(match[2]);
    const filePath = match[3];

    current.filesChanged += 1;
    current.additions += additions;
    current.deletions += deletions;
    current.fileChanges.push({
      path: filePath,
      additions,
      deletions
    });
  }

  if (current) {
    commits.push(current);
  }

  return commits;
}

function getIsoWeekBucket(date: Date): string {
  const utcDate = new Date(Date.UTC(date.getUTCFullYear(), date.getUTCMonth(), date.getUTCDate()));
  const dayNum = utcDate.getUTCDay() || 7;
  utcDate.setUTCDate(utcDate.getUTCDate() + 4 - dayNum);
  const isoYear = utcDate.getUTCFullYear();
  const yearStart = new Date(Date.UTC(isoYear, 0, 1));
  const weekNo = Math.ceil(((utcDate.getTime() - yearStart.getTime()) / 86400000 + 1) / 7);
  return `${isoYear}-W${String(weekNo).padStart(2, "0")}`;
}

function getPeriodBucket(date: Date, groupBy: "daily" | "weekly" | "monthly" | "yearly"): string {
  if (groupBy === "yearly") {
    return `${date.getUTCFullYear()}`;
  }
  if (groupBy === "monthly") {
    return `${date.getUTCFullYear()}-${String(date.getUTCMonth() + 1).padStart(2, "0")}`;
  }
  if (groupBy === "weekly") {
    return getIsoWeekBucket(date);
  }
  return date.toISOString().slice(0, 10);
}

function validateRange(from?: Date, to?: Date): string | null {
  if (from && to && from.getTime() > to.getTime()) {
    return "`from` must be earlier than `to`";
  }
  return null;
}

function asNumber(value: number): number {
  return Number.isFinite(value) ? value : 0;
}

function escapeCsvCell(value: string | number): string {
  const text = String(value);
  if (text.includes(",") || text.includes("\"") || text.includes("\n")) {
    return `"${text.replaceAll("\"", "\"\"")}"`;
  }
  return text;
}

function rowsToCsv(rows: Array<Record<string, string | number>>): string {
  if (rows.length === 0) {
    return "";
  }

  const headers = Object.keys(rows[0]);
  const lines = [
    headers.join(","),
    ...rows.map((row) => headers.map((header) => escapeCsvCell(row[header] ?? "")).join(","))
  ];
  return `${lines.join("\n")}\n`;
}

function buildEvolutionFromCommits(input: {
  commits: ParsedCommit[];
  groupBy: "daily" | "weekly" | "monthly" | "yearly";
  topFiles: number;
}) {
  const membersMap = new Map<string, MemberAggregate>();
  const periodsMap = new Map<string, PeriodAggregate>();
  const memberPeriodsMap = new Map<string, MemberPeriodAggregate>();
  const filesMap = new Map<string, FileAggregate>();

  let firstCommitAt: string | null = null;
  let lastCommitAt: string | null = null;
  let totalCommits = 0;
  let totalFiles = 0;
  let totalAdditions = 0;
  let totalDeletions = 0;

  for (const commit of input.commits) {
    totalCommits += 1;
    totalFiles += commit.filesChanged;
    totalAdditions += commit.additions;
    totalDeletions += commit.deletions;

    if (!firstCommitAt || commit.authoredAtIso < firstCommitAt) {
      firstCommitAt = commit.authoredAtIso;
    }
    if (!lastCommitAt || commit.authoredAtIso > lastCommitAt) {
      lastCommitAt = commit.authoredAtIso;
    }

    const bucket = getPeriodBucket(commit.authoredAt, input.groupBy);
    const member =
      membersMap.get(commit.authorEmail) ??
      ({
        memberEmail: commit.authorEmail,
        memberName: commit.authorName,
        totalCommits: 0,
        totalFiles: 0,
        totalAdditions: 0,
        totalDeletions: 0,
        activePeriods: new Set<string>()
      } satisfies MemberAggregate);
    member.totalCommits += 1;
    member.totalFiles += commit.filesChanged;
    member.totalAdditions += commit.additions;
    member.totalDeletions += commit.deletions;
    member.activePeriods.add(bucket);
    membersMap.set(commit.authorEmail, member);

    const period =
      periodsMap.get(bucket) ??
      ({
        period: bucket,
        totalCommits: 0,
        totalFiles: 0,
        totalAdditions: 0,
        totalDeletions: 0,
        activeMembers: new Set<string>()
      } satisfies PeriodAggregate);
    period.totalCommits += 1;
    period.totalFiles += commit.filesChanged;
    period.totalAdditions += commit.additions;
    period.totalDeletions += commit.deletions;
    period.activeMembers.add(commit.authorEmail);
    periodsMap.set(bucket, period);

    const memberPeriodKey = `${bucket}||${commit.authorEmail}`;
    const memberPeriod =
      memberPeriodsMap.get(memberPeriodKey) ??
      ({
        period: bucket,
        memberEmail: commit.authorEmail,
        memberName: commit.authorName,
        totalCommits: 0,
        totalFiles: 0,
        totalAdditions: 0,
        totalDeletions: 0
      } satisfies MemberPeriodAggregate);
    memberPeriod.totalCommits += 1;
    memberPeriod.totalFiles += commit.filesChanged;
    memberPeriod.totalAdditions += commit.additions;
    memberPeriod.totalDeletions += commit.deletions;
    memberPeriodsMap.set(memberPeriodKey, memberPeriod);

    for (const fileChange of commit.fileChanges) {
      const file =
        filesMap.get(fileChange.path) ??
        ({
          path: fileChange.path,
          touches: 0,
          additions: 0,
          deletions: 0
        } satisfies FileAggregate);
      file.touches += 1;
      file.additions += fileChange.additions;
      file.deletions += fileChange.deletions;
      filesMap.set(fileChange.path, file);
    }
  }

  const members = [...membersMap.values()]
    .map((member) => ({
      memberEmail: member.memberEmail,
      memberName: member.memberName,
      totalCommits: member.totalCommits,
      totalFiles: member.totalFiles,
      totalAdditions: member.totalAdditions,
      totalDeletions: member.totalDeletions,
      activePeriods: member.activePeriods.size
    }))
    .sort(
      (a, b) =>
        b.totalCommits - a.totalCommits ||
        b.totalAdditions + b.totalDeletions - (a.totalAdditions + a.totalDeletions)
    );

  const periods = [...periodsMap.values()]
    .map((period) => ({
      period: period.period,
      totalCommits: period.totalCommits,
      totalFiles: period.totalFiles,
      totalAdditions: period.totalAdditions,
      totalDeletions: period.totalDeletions,
      activeMembers: period.activeMembers.size
    }))
    .sort((a, b) => a.period.localeCompare(b.period));

  const memberPeriods = [...memberPeriodsMap.values()]
    .map((item) => ({
      period: item.period,
      memberEmail: item.memberEmail,
      memberName: item.memberName,
      totalCommits: item.totalCommits,
      totalFiles: item.totalFiles,
      totalAdditions: item.totalAdditions,
      totalDeletions: item.totalDeletions
    }))
    .sort((a, b) => a.period.localeCompare(b.period) || b.totalCommits - a.totalCommits);

  const topFiles = [...filesMap.values()]
    .map((file) => ({
      path: file.path,
      touches: file.touches,
      additions: file.additions,
      deletions: file.deletions,
      changedLines: file.additions + file.deletions
    }))
    .sort((a, b) => b.changedLines - a.changedLines || b.touches - a.touches)
    .slice(0, input.topFiles);

  return {
    summary: {
      totalCommits: asNumber(totalCommits),
      totalFiles: asNumber(totalFiles),
      totalAdditions: asNumber(totalAdditions),
      totalDeletions: asNumber(totalDeletions),
      activeMembers: members.length,
      activePeriods: periods.length,
      firstCommitAt,
      lastCommitAt
    },
    members,
    periods,
    memberPeriods,
    topFiles
  };
}

export async function registerEvolutionRoutes(app: FastifyInstance) {
  app.get("/evolution/projects", async () => {
    const projects = await listEvolutionRepos();
    return {
      projects
    };
  });

  app.get("/evolution/project", async (request, reply) => {
    const parsed = projectEvolutionQuerySchema.safeParse(request.query);
    if (!parsed.success) {
      reply.status(400);
      return {
        error: "Invalid query params",
        details: parsed.error.flatten()
      };
    }

    const rangeError = validateRange(parsed.data.from, parsed.data.to);
    if (rangeError) {
      reply.status(400);
      return { error: rangeError };
    }

    const repos = await listEvolutionRepos();
    const project = repos.find((repo) => repo.key === parsed.data.projectKey);
    if (!project) {
      reply.status(404);
      return { error: `Project not found: ${parsed.data.projectKey}` };
    }

    let resolvedRef: string | undefined;
    if (parsed.data.branch) {
      try {
        resolvedRef = await resolveBranchRef(project.path, parsed.data.branch);
      } catch (error) {
        reply.status(400);
        return {
          error: error instanceof Error ? error.message : "Invalid branch"
        };
      }
    }

    const gitLog = await runGit(
      project.path,
      buildGitLogArgs({
        from: parsed.data.from,
        to: parsed.data.to,
        ref: resolvedRef
      })
    );
    const includeMerges = parsed.data.includeMerges ?? false;
    const commits = parseGitLog(gitLog).filter((commit) => includeMerges || !commit.isMerge);
    const groupBy = parsed.data.groupBy ?? "daily";
    const topFiles = parsed.data.topFiles ?? 30;
    const evolution = buildEvolutionFromCommits({
      commits,
      groupBy,
      topFiles
    });

    if (parsed.data.format === "csv") {
      const csv = rowsToCsv(
        evolution.memberPeriods.map((item) => ({
          period: item.period,
          member_email: item.memberEmail,
          member_name: item.memberName,
          commits: item.totalCommits,
          files: item.totalFiles,
          additions: item.totalAdditions,
          deletions: item.totalDeletions,
          net_changes: item.totalAdditions - item.totalDeletions
        }))
      );

      reply.header("Content-Type", "text/csv; charset=utf-8");
      reply.header(
        "Content-Disposition",
        `attachment; filename=\"evolution-${project.name}-${groupBy}.csv\"`
      );
      return csv;
    }

    return {
      project,
      filters: {
        from: parsed.data.from?.toISOString() ?? null,
        to: parsed.data.to?.toISOString() ?? null,
        branch: parsed.data.branch ?? null,
        groupBy,
        includeMerges,
        topFiles
      },
      ...evolution
    };
  });

  app.get("/evolution/all-projects", async (request, reply) => {
    const parsed = allProjectsQuerySchema.safeParse(request.query);
    if (!parsed.success) {
      reply.status(400);
      return {
        error: "Invalid query params",
        details: parsed.error.flatten()
      };
    }

    const rangeError = validateRange(parsed.data.from, parsed.data.to);
    if (rangeError) {
      reply.status(400);
      return { error: rangeError };
    }

    const includeMerges = parsed.data.includeMerges ?? false;
    const topMembers = parsed.data.topMembers ?? 10;
    const repos = await listEvolutionRepos();
    const output: Array<{
      projectKey: string;
      projectName: string;
      remoteUrl: string | null;
      summary: {
        totalCommits: number;
        totalFiles: number;
        totalAdditions: number;
        totalDeletions: number;
        activeMembers: number;
        firstCommitAt: string | null;
        lastCommitAt: string | null;
      };
      topMembers: Array<{
        memberEmail: string;
        memberName: string;
        totalCommits: number;
        totalFiles: number;
        totalAdditions: number;
        totalDeletions: number;
      }>;
    }> = [];

    for (const repo of repos) {
      const gitLog = await runGit(
        repo.path,
        buildGitLogArgs({
          from: parsed.data.from,
          to: parsed.data.to
        })
      );
      const commits = parseGitLog(gitLog).filter((commit) => includeMerges || !commit.isMerge);
      const evolution = buildEvolutionFromCommits({
        commits,
        groupBy: "monthly",
        topFiles: 1
      });

      output.push({
        projectKey: repo.key,
        projectName: repo.name,
        remoteUrl: repo.remoteUrl,
        summary: {
          totalCommits: evolution.summary.totalCommits,
          totalFiles: evolution.summary.totalFiles,
          totalAdditions: evolution.summary.totalAdditions,
          totalDeletions: evolution.summary.totalDeletions,
          activeMembers: evolution.summary.activeMembers,
          firstCommitAt: evolution.summary.firstCommitAt,
          lastCommitAt: evolution.summary.lastCommitAt
        },
        topMembers: evolution.members.slice(0, topMembers).map((member) => ({
          memberEmail: member.memberEmail,
          memberName: member.memberName,
          totalCommits: member.totalCommits,
          totalFiles: member.totalFiles,
          totalAdditions: member.totalAdditions,
          totalDeletions: member.totalDeletions
        }))
      });
    }

    output.sort((a, b) => b.summary.totalCommits - a.summary.totalCommits);

    return {
      filters: {
        from: parsed.data.from?.toISOString() ?? null,
        to: parsed.data.to?.toISOString() ?? null,
        includeMerges,
        topMembers
      },
      projects: output
    };
  });
}
