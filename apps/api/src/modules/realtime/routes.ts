import { execFile } from "node:child_process";
import type { Dirent } from "node:fs";
import { readdir } from "node:fs/promises";
import path from "node:path";
import { promisify } from "node:util";
import type { FastifyInstance } from "fastify";
import { z } from "zod";

const execFileAsync = promisify(execFile);
const headerPrefix = "__COMMIT__\u001f";
const maxBuffer = 80 * 1024 * 1024;
const ignoredDirNames = new Set([".git", "node_modules", "dist", ".next", ".turbo"]);
const repoCacheTtlMs = 60 * 1000;

type RepoItem = {
  key: string;
  name: string;
  path: string;
  remoteUrl: string | null;
};

type ParsedCommit = {
  authorName: string;
  authorEmail: string;
  authoredAtIso: string;
  authoredDate: string;
  filesChanged: number;
  additions: number;
  deletions: number;
  isMerge: boolean;
};

let repoCache: { expiresAt: number; repos: RepoItem[] } | null = null;

const memberStatsQuerySchema = z.object({
  projectKey: z.string().min(1),
  days: z.coerce.number().int().min(1).max(3650).optional(),
  includeMerges: z.coerce.boolean().optional()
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

async function listRealtimeRepos(): Promise<RepoItem[]> {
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
      if (parts.length < 6) {
        current = null;
        continue;
      }

      const authoredAtIso = parts[4];
      const authoredDate = authoredAtIso.slice(0, 10);
      const parents = parts[5].trim().length === 0 ? [] : parts[5].trim().split(" ");
      current = {
        authorName: parts[2],
        authorEmail: parts[3],
        authoredAtIso,
        authoredDate,
        filesChanged: 0,
        additions: 0,
        deletions: 0,
        isMerge: parents.length > 1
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

    current.filesChanged += 1;
    current.additions += match[1] === "-" ? 0 : Number(match[1]);
    current.deletions += match[2] === "-" ? 0 : Number(match[2]);
  }

  if (current) {
    commits.push(current);
  }

  return commits;
}

type MemberAggregate = {
  memberEmail: string;
  memberName: string;
  totalCommits: number;
  totalFiles: number;
  totalAdditions: number;
  totalDeletions: number;
  activeDates: Set<string>;
  score: number;
};

function calculateMemberScores(members: MemberAggregate[]) {
  if (members.length === 0) {
    return;
  }

  const maxCommits = Math.max(...members.map((member) => member.totalCommits), 0);
  const maxFiles = Math.max(...members.map((member) => member.totalFiles), 0);
  const maxChanges = Math.max(
    ...members.map((member) => member.totalAdditions + member.totalDeletions),
    0
  );
  const maxActiveDays = Math.max(...members.map((member) => member.activeDates.size), 0);

  for (const member of members) {
    const activeDaysNorm = maxActiveDays > 0 ? member.activeDates.size / maxActiveDays : 0;
    const changesNorm =
      maxChanges > 0 ? (member.totalAdditions + member.totalDeletions) / maxChanges : 0;
    const filesNorm = maxFiles > 0 ? member.totalFiles / maxFiles : 0;
    const commitsNorm = maxCommits > 0 ? member.totalCommits / maxCommits : 0;
    const score =
      100 * (0.35 * activeDaysNorm + 0.3 * changesNorm + 0.2 * filesNorm + 0.15 * commitsNorm);
    member.score = Math.round(score * 100) / 100;
  }
}

export async function registerRealtimeRoutes(app: FastifyInstance) {
  app.get("/realtime/projects", async () => {
    const repos = await listRealtimeRepos();
    return {
      projects: repos
    };
  });

  app.get("/realtime/member-stats", async (request, reply) => {
    const parsed = memberStatsQuerySchema.safeParse(request.query);
    if (!parsed.success) {
      reply.status(400);
      return {
        error: "Invalid query params",
        details: parsed.error.flatten()
      };
    }

    const days = parsed.data.days ?? 7;
    const includeMerges = parsed.data.includeMerges ?? false;
    const to = new Date();
    const from = new Date(to);
    from.setUTCDate(from.getUTCDate() - days);

    const repos = await listRealtimeRepos();
    const project = repos.find((repo) => repo.key === parsed.data.projectKey);
    if (!project) {
      reply.status(404);
      return {
        error: `Project not found: ${parsed.data.projectKey}`
      };
    }

    const gitLog = await runGit(project.path, [
      "log",
      `--since=${from.toISOString()}`,
      "--numstat",
      "--date=iso-strict",
      "--pretty=format:__COMMIT__%x1f%H%x1f%an%x1f%ae%x1f%aI%x1f%P%x1f%s"
    ]);
    const commits = parseGitLog(gitLog).filter((commit) => includeMerges || !commit.isMerge);

    const membersMap = new Map<string, MemberAggregate>();
    const trendMap = new Map<string, { date: string; commits: number; lines: number }>();
    let totalFiles = 0;
    let totalAdditions = 0;
    let totalDeletions = 0;

    for (const commit of commits) {
      const member =
        membersMap.get(commit.authorEmail) ??
        ({
          memberEmail: commit.authorEmail,
          memberName: commit.authorName,
          totalCommits: 0,
          totalFiles: 0,
          totalAdditions: 0,
          totalDeletions: 0,
          activeDates: new Set<string>(),
          score: 0
        } satisfies MemberAggregate);

      member.totalCommits += 1;
      member.totalFiles += commit.filesChanged;
      member.totalAdditions += commit.additions;
      member.totalDeletions += commit.deletions;
      member.activeDates.add(commit.authoredDate);
      membersMap.set(commit.authorEmail, member);

      totalFiles += commit.filesChanged;
      totalAdditions += commit.additions;
      totalDeletions += commit.deletions;

      const trend =
        trendMap.get(commit.authoredDate) ??
        ({
          date: commit.authoredDate,
          commits: 0,
          lines: 0
        } satisfies { date: string; commits: number; lines: number });
      trend.commits += 1;
      trend.lines += commit.additions + commit.deletions;
      trendMap.set(commit.authoredDate, trend);
    }

    const members = [...membersMap.values()];
    calculateMemberScores(members);
    members.sort((a, b) => b.score - a.score || b.totalCommits - a.totalCommits);

    const summaryActiveDays = new Set<string>();
    for (const member of members) {
      for (const date of member.activeDates) {
        summaryActiveDays.add(date);
      }
    }

    return {
      periodLabel: `最近 ${days} 天`,
      from: from.toISOString(),
      to: to.toISOString(),
      days,
      project,
      summary: {
        totalCommits: commits.length,
        totalFiles,
        totalAdditions,
        totalDeletions,
        activeMembers: members.length,
        activeDays: summaryActiveDays.size
      },
      members: members.map((member) => ({
        memberEmail: member.memberEmail,
        memberName: member.memberName,
        totalCommits: member.totalCommits,
        totalFiles: member.totalFiles,
        totalAdditions: member.totalAdditions,
        totalDeletions: member.totalDeletions,
        activeDays: member.activeDates.size,
        score: member.score
      })),
      trend: [...trendMap.values()].sort((a, b) => a.date.localeCompare(b.date))
    };
  });
}
