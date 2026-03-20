import { execFile } from "node:child_process";
import type { Dirent } from "node:fs";
import { existsSync } from "node:fs";
import { mkdir, readdir } from "node:fs/promises";
import path from "node:path";
import { promisify } from "node:util";
import {
  claimCollectorTriggers,
  markBranchScanned,
  markCollectorTriggerFailed,
  markCollectorTriggerSucceeded,
  pool,
  upsertBranch,
  upsertBranchCommitRef,
  upsertCommitEvent,
  upsertProject
} from "@git-insight/db";
import { config as loadEnv } from "dotenv";

function findEnvFile(startDir: string): string | null {
  let current = startDir;
  while (true) {
    const candidate = path.join(current, ".env");
    if (existsSync(candidate)) {
      return candidate;
    }

    const parent = path.dirname(current);
    if (parent === current) {
      return null;
    }
    current = parent;
  }
}

const envFile = findEnvFile(process.cwd());
if (envFile) {
  loadEnv({ path: envFile });
} else {
  loadEnv();
}

const execFileAsync = promisify(execFile);
const headerPrefix = "__COMMIT__\u001f";
const maxBuffer = 80 * 1024 * 1024;
const ignoredDirNames = new Set([".git", "node_modules", "dist", ".next", ".turbo"]);

type ParsedCommit = {
  sha: string;
  authorName: string;
  authorEmail: string;
  authoredAt: Date;
  message: string;
  filesChanged: number;
  additions: number;
  deletions: number;
  isMerge: boolean;
};

type BranchTarget = {
  name: string;
  ref: string;
  remoteName: string;
};

type SourceMode = "filesystem" | "gitlab" | "gitea";

type CollectorConfig = {
  source: SourceMode;
  repoRoots: string[];
  mirrorRoot: string;
  providerApiBaseUrl: string;
  providerToken: string;
  providerNamespace: string;
  providerPageSize: number;
  lookbackDays: number;
  initialBackfillDays: number;
  pollIntervalSeconds: number;
  runOnce: boolean;
  fetchBeforeScan: boolean;
  webhookOnly: boolean;
  triggerMaxRetries: number;
  triggerBaseDelaySeconds: number;
};

type RepoTarget = {
  key: string;
  name: string;
  repoUrl: string | null;
  localPath: string;
};

type ProviderRepo = {
  key: string;
  name: string;
  repoUrl: string;
};

function asBoolean(value: string | undefined, fallback: boolean) {
  if (value === undefined) {
    return fallback;
  }
  return ["1", "true", "yes", "on"].includes(value.trim().toLowerCase());
}

function normalizeSource(value: string | undefined): SourceMode {
  const lower = (value ?? "filesystem").trim().toLowerCase();
  if (lower === "gitlab" || lower === "gitea") {
    return lower;
  }
  return "filesystem";
}

function loadConfig(): CollectorConfig {
  const source = normalizeSource(process.env.COLLECTOR_SOURCE);
  const roots = (process.env.COLLECTOR_REPO_ROOTS ?? "")
    .split(",")
    .map((item) => item.trim())
    .filter((item) => item.length > 0);

  const lookbackDays = Number(process.env.COLLECTOR_LOOKBACK_DAYS ?? 1);
  const initialBackfillDays = Number(process.env.COLLECTOR_INITIAL_BACKFILL_DAYS ?? 90);
  const pollIntervalSeconds = Number(process.env.COLLECTOR_POLL_INTERVAL_SECONDS ?? 300);
  const runOnce = asBoolean(process.env.COLLECTOR_RUN_ONCE, false);
  const fetchBeforeScan = asBoolean(process.env.COLLECTOR_FETCH_BEFORE_SCAN, false);
  const webhookOnly = asBoolean(process.env.COLLECTOR_WEBHOOK_ONLY, false);
  const triggerMaxRetries = Number(process.env.COLLECTOR_TRIGGER_MAX_RETRIES ?? 5);
  const triggerBaseDelaySeconds = Number(process.env.COLLECTOR_TRIGGER_BASE_DELAY_SECONDS ?? 30);

  const mirrorRoot =
    process.env.COLLECTOR_MIRROR_ROOT?.trim() || path.resolve(process.cwd(), ".collector-mirrors");
  const providerApiBaseUrl = process.env.COLLECTOR_PROVIDER_API_BASE_URL?.trim() ?? "";
  const providerToken = process.env.COLLECTOR_PROVIDER_TOKEN?.trim() ?? "";
  const providerNamespace = process.env.COLLECTOR_PROVIDER_NAMESPACE?.trim() ?? "";
  const providerPageSize = Number(process.env.COLLECTOR_PROVIDER_PAGE_SIZE ?? 100);

  if (source === "filesystem" && roots.length === 0 && !webhookOnly) {
    throw new Error("COLLECTOR_REPO_ROOTS is required when COLLECTOR_SOURCE=filesystem");
  }

  if ((source === "gitlab" || source === "gitea") && !webhookOnly && providerApiBaseUrl.length === 0) {
    throw new Error("COLLECTOR_PROVIDER_API_BASE_URL is required when COLLECTOR_SOURCE=gitlab/gitea");
  }

  return {
    source,
    repoRoots: roots,
    mirrorRoot,
    providerApiBaseUrl,
    providerToken,
    providerNamespace,
    providerPageSize,
    lookbackDays,
    initialBackfillDays,
    pollIntervalSeconds,
    runOnce,
    fetchBeforeScan,
    webhookOnly,
    triggerMaxRetries,
    triggerBaseDelaySeconds
  };
}

async function runGit(repoPath: string, args: string[]): Promise<string> {
  const { stdout } = await execFileAsync("git", ["-C", repoPath, ...args], {
    maxBuffer
  });
  return stdout;
}

async function runGitArgs(args: string[]): Promise<string> {
  const { stdout } = await execFileAsync("git", args, {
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

function buildProjectKeyFromPath(repoPath: string): string {
  return repoPath.replace(/[:/\\\s]+/g, "_").toLowerCase();
}

function buildProjectKeyFromRepoUrl(repoUrl: string): string {
  const normalized = repoUrl
    .trim()
    .replace(/^https?:\/\//i, "")
    .replace(/^ssh:\/\//i, "")
    .replace(/^git@/i, "")
    .replace(/\.git$/i, "")
    .replace(/[:/\\]+/g, "_");

  return normalized.toLowerCase();
}

function repoNameFromUrl(repoUrl: string): string {
  const cleaned = repoUrl.trim().replace(/\.git$/i, "");
  const pieces = cleaned.split(/[/:\\]+/).filter((item) => item.length > 0);
  return pieces.length > 0 ? pieces[pieces.length - 1] : "repo";
}

function normalizeApiBaseUrl(baseUrl: string): string {
  return baseUrl.replace(/\/+$/, "");
}

function extractBranchName(ref: string | null | undefined): string | undefined {
  if (!ref) {
    return undefined;
  }
  const trimmed = ref.trim();
  if (trimmed.length === 0) {
    return undefined;
  }
  if (trimmed.startsWith("refs/heads/")) {
    return trimmed.slice("refs/heads/".length);
  }
  return trimmed;
}

function shouldKeepNamespace(fullName: string, namespace: string) {
  if (!namespace) {
    return true;
  }
  return fullName.toLowerCase().startsWith(namespace.toLowerCase());
}

async function fetchJson<T>(url: string, headers: Record<string, string>): Promise<T> {
  const response = await fetch(url, {
    method: "GET",
    headers
  });

  if (!response.ok) {
    const body = await response.text().catch(() => "");
    throw new Error(`HTTP ${response.status} ${url} ${body}`);
  }

  return (await response.json()) as T;
}

async function listGitLabRepositories(config: CollectorConfig): Promise<ProviderRepo[]> {
  const baseUrl = normalizeApiBaseUrl(config.providerApiBaseUrl);
  const headers: Record<string, string> = {};
  if (config.providerToken) {
    headers["PRIVATE-TOKEN"] = config.providerToken;
  }

  const repos: ProviderRepo[] = [];
  for (let page = 1; page < 1000; page += 1) {
    const url = `${baseUrl}/api/v4/projects?membership=true&per_page=${config.providerPageSize}&page=${page}&simple=true`;
    const items = await fetchJson<
      Array<{
        path_with_namespace?: string;
        name?: string;
        archived?: boolean;
        http_url_to_repo?: string;
        ssh_url_to_repo?: string;
      }>
    >(url, headers);

    if (items.length === 0) {
      break;
    }

    for (const item of items) {
      if (item.archived) {
        continue;
      }
      const fullName = item.path_with_namespace ?? "";
      if (!shouldKeepNamespace(fullName, config.providerNamespace)) {
        continue;
      }
      const repoUrl = (item.http_url_to_repo ?? item.ssh_url_to_repo ?? "").trim();
      if (!repoUrl) {
        continue;
      }

      repos.push({
        key: buildProjectKeyFromRepoUrl(repoUrl),
        name: item.name?.trim() || repoNameFromUrl(repoUrl),
        repoUrl
      });
    }

    if (items.length < config.providerPageSize) {
      break;
    }
  }

  return repos;
}

async function listGiteaRepositories(config: CollectorConfig): Promise<ProviderRepo[]> {
  const baseUrl = normalizeApiBaseUrl(config.providerApiBaseUrl);
  const headers: Record<string, string> = {};
  if (config.providerToken) {
    headers.Authorization = `token ${config.providerToken}`;
  }

  const repos: ProviderRepo[] = [];
  for (let page = 1; page < 1000; page += 1) {
    const url = `${baseUrl}/api/v1/user/repos?limit=${config.providerPageSize}&page=${page}`;
    const items = await fetchJson<
      Array<{
        full_name?: string;
        name?: string;
        archived?: boolean;
        clone_url?: string;
        ssh_url?: string;
      }>
    >(url, headers);

    if (items.length === 0) {
      break;
    }

    for (const item of items) {
      if (item.archived) {
        continue;
      }
      const fullName = item.full_name ?? "";
      if (!shouldKeepNamespace(fullName, config.providerNamespace)) {
        continue;
      }
      const repoUrl = (item.clone_url ?? item.ssh_url ?? "").trim();
      if (!repoUrl) {
        continue;
      }

      repos.push({
        key: buildProjectKeyFromRepoUrl(repoUrl),
        name: item.name?.trim() || repoNameFromUrl(repoUrl),
        repoUrl
      });
    }

    if (items.length < config.providerPageSize) {
      break;
    }
  }

  return repos;
}

async function listProviderRepositories(config: CollectorConfig): Promise<ProviderRepo[]> {
  if (config.source === "gitlab") {
    return listGitLabRepositories(config);
  }
  if (config.source === "gitea") {
    return listGiteaRepositories(config);
  }
  return [];
}

function mirrorPathForRepo(config: CollectorConfig, key: string): string {
  const safe = key.replace(/[^a-z0-9_\-.]/gi, "_");
  return path.join(config.mirrorRoot, safe);
}

async function ensureMirrorRepo(config: CollectorConfig, repo: { repoUrl: string; key: string }): Promise<string> {
  await mkdir(config.mirrorRoot, { recursive: true });
  const mirrorPath = mirrorPathForRepo(config, repo.key);

  if (!existsSync(mirrorPath)) {
    await runGitArgs(["clone", "--mirror", repo.repoUrl, mirrorPath]);
    return mirrorPath;
  }

  await runGit(mirrorPath, ["remote", "set-url", "origin", repo.repoUrl]);
  await runGit(mirrorPath, ["fetch", "--prune", "origin"]);
  return mirrorPath;
}

async function getRemoteUrl(repoPath: string): Promise<string | null> {
  try {
    const output = await runGit(repoPath, ["config", "--get", "remote.origin.url"]);
    const url = output.trim();
    return url.length > 0 ? url : null;
  } catch {
    return null;
  }
}

async function fetchRemote(repoPath: string): Promise<void> {
  await runGit(repoPath, ["fetch", "--prune", "origin"]);
}

async function listRemoteBranches(repoPath: string): Promise<BranchTarget[]> {
  const output = await runGit(repoPath, [
    "for-each-ref",
    "--format=%(refname:short)",
    "refs/remotes/origin"
  ]);

  return output
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter((line) => line.length > 0)
    .filter((line) => line !== "origin")
    .filter((line) => line !== "origin/HEAD")
    .map((line) => ({
      name: line.replace(/^origin\//, ""),
      ref: line,
      remoteName: "origin"
    }));
}

async function listLocalBranches(repoPath: string): Promise<BranchTarget[]> {
  const output = await runGit(repoPath, [
    "for-each-ref",
    "--format=%(refname:short)",
    "refs/heads"
  ]);

  return output
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter((line) => line.length > 0)
    .map((line) => ({
      name: line,
      ref: line,
      remoteName: "local"
    }));
}

async function listBranchesForRepo(repoPath: string): Promise<BranchTarget[]> {
  try {
    const remote = await listRemoteBranches(repoPath);
    if (remote.length > 0) {
      return remote;
    }
  } catch {
    // fallback to local refs
  }

  return listLocalBranches(repoPath);
}

function resolveSince(lastScannedAt: Date | null, config: CollectorConfig): Date {
  if (lastScannedAt) {
    const since = new Date(lastScannedAt);
    since.setUTCDate(since.getUTCDate() - config.lookbackDays);
    return since;
  }

  const since = new Date();
  since.setUTCDate(since.getUTCDate() - config.initialBackfillDays);
  return since;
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

      const parents = parts[5].trim().length === 0 ? [] : parts[5].trim().split(" ");
      const authoredAt = new Date(parts[4]);
      if (Number.isNaN(authoredAt.getTime())) {
        current = null;
        continue;
      }

      current = {
        sha: parts[1],
        authorName: parts[2],
        authorEmail: parts[3],
        authoredAt,
        message: parts[6],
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

async function resolveBranchHead(repoPath: string, ref: string): Promise<string | null> {
  try {
    const output = await runGit(repoPath, ["rev-parse", ref]);
    const sha = output.trim();
    return sha.length > 0 ? sha : null;
  } catch {
    return null;
  }
}

async function collectBranch(
  repoPath: string,
  projectId: number,
  branch: BranchTarget,
  config: CollectorConfig
): Promise<number> {
  const branchRecord = await upsertBranch({
    projectId,
    name: branch.name,
    remoteName: branch.remoteName
  });

  const since = resolveSince(branchRecord.lastScannedAt, config);
  const gitLog = await runGit(repoPath, [
    "log",
    branch.ref,
    `--since=${since.toISOString()}`,
    "--numstat",
    "--date=iso-strict",
    "--pretty=format:__COMMIT__%x1f%H%x1f%an%x1f%ae%x1f%aI%x1f%P%x1f%s"
  ]);

  const commits = parseGitLog(gitLog);
  for (const commit of commits) {
    await upsertCommitEvent({
      projectId,
      sha: commit.sha,
      authorName: commit.authorName,
      authorEmail: commit.authorEmail,
      authoredAt: commit.authoredAt,
      message: commit.message,
      filesChanged: commit.filesChanged,
      additions: commit.additions,
      deletions: commit.deletions,
      isMerge: commit.isMerge
    });

    await upsertBranchCommitRef({
      branchId: branchRecord.id,
      projectId,
      sha: commit.sha
    });
  }

  const headSha = await resolveBranchHead(repoPath, branch.ref);
  await markBranchScanned({
    branchId: branchRecord.id,
    scannedAt: new Date(),
    lastScannedSha: headSha
  });

  return commits.length;
}

function pickBranches(branches: BranchTarget[], preferredBranch?: string): BranchTarget[] {
  if (!preferredBranch) {
    return branches;
  }

  const target = preferredBranch.toLowerCase();
  const picked = branches.filter((branch) => branch.name.toLowerCase() === target);
  return picked.length > 0 ? picked : branches;
}

async function collectRepository(input: {
  repoPath: string;
  projectName: string;
  projectKey: string;
  repoUrl?: string | null;
  config: CollectorConfig;
  skipFetch?: boolean;
  preferredBranch?: string;
}): Promise<number> {
  const project = await upsertProject({
    key: input.projectKey,
    name: input.projectName,
    repoUrl: input.repoUrl ?? null
  });

  if (!input.skipFetch && input.config.fetchBeforeScan) {
    try {
      await fetchRemote(input.repoPath);
    } catch (error) {
      console.warn(`Fetch skipped for repo=${input.repoPath}`, error);
    }
  }

  const branches = pickBranches(await listBranchesForRepo(input.repoPath), input.preferredBranch);
  if (branches.length === 0) {
    console.log(`No branches found repo=${input.repoPath}`);
    return 0;
  }

  let repoCommits = 0;
  for (const branch of branches) {
    try {
      const count = await collectBranch(input.repoPath, project.id, branch, input.config);
      repoCommits += count;
      console.log(`Collected repo=${input.repoPath} branch=${branch.name} commits=${count}`);
    } catch (error) {
      console.error(`Failed repo=${input.repoPath} branch=${branch.name}`, error);
    }
  }

  return repoCommits;
}

async function processCollectorTriggers(config: CollectorConfig): Promise<number> {
  const triggers = await claimCollectorTriggers(50);
  if (triggers.length === 0) {
    return 0;
  }

  console.log(`Processing webhook triggers: ${triggers.length}`);

  let totalCommits = 0;
  for (const trigger of triggers) {
    try {
      const key = trigger.projectKey ?? buildProjectKeyFromRepoUrl(trigger.repoUrl);
      const repoPath = await ensureMirrorRepo(config, {
        key,
        repoUrl: trigger.repoUrl
      });
      const branch = extractBranchName(trigger.branch);
      const count = await collectRepository({
        repoPath,
        projectName: repoNameFromUrl(trigger.repoUrl),
        projectKey: key,
        repoUrl: trigger.repoUrl,
        config,
        skipFetch: true,
        preferredBranch: branch
      });

      totalCommits += count;
      await markCollectorTriggerSucceeded(trigger.id);
    } catch (error) {
      const message = error instanceof Error ? error.message : "unknown error";
      await markCollectorTriggerFailed({
        triggerId: trigger.id,
        errorMessage: message,
        maxRetries: config.triggerMaxRetries,
        baseDelaySeconds: config.triggerBaseDelaySeconds
      });
      console.error(`Webhook trigger failed id=${trigger.id}`, error);
    }
  }

  return totalCommits;
}

async function buildFilesystemRepoTargets(config: CollectorConfig): Promise<RepoTarget[]> {
  const repoPaths = await discoverRepositories(config.repoRoots);
  const result: RepoTarget[] = [];

  for (const repoPath of repoPaths) {
    const repoUrl = await getRemoteUrl(repoPath);
    result.push({
      key: repoUrl ? buildProjectKeyFromRepoUrl(repoUrl) : buildProjectKeyFromPath(repoPath),
      name: path.basename(repoPath),
      repoUrl,
      localPath: repoPath
    });
  }

  return result;
}

async function buildProviderRepoTargets(config: CollectorConfig): Promise<RepoTarget[]> {
  const providerRepos = await listProviderRepositories(config);
  const result: RepoTarget[] = [];

  for (const repo of providerRepos) {
    try {
      const localPath = await ensureMirrorRepo(config, repo);
      result.push({
        key: repo.key,
        name: repo.name,
        repoUrl: repo.repoUrl,
        localPath
      });
    } catch (error) {
      console.error(`Failed to mirror repo=${repo.repoUrl}`, error);
    }
  }

  return result;
}

async function runCycle(config: CollectorConfig) {
  const triggerCommits = await processCollectorTriggers(config);
  let totalCommits = triggerCommits;

  if (config.webhookOnly) {
    console.log(`Collector cycle completed (webhook-only). commits=${totalCommits}`);
    return;
  }

  const repos =
    config.source === "filesystem"
      ? await buildFilesystemRepoTargets(config)
      : await buildProviderRepoTargets(config);

  if (repos.length === 0) {
    console.log("No repositories available for this cycle.");
    return;
  }

  console.log(
    `Collector cycle started. source=${config.source}, repos=${repos.length}, overlapDays=${config.lookbackDays}, initialBackfillDays=${config.initialBackfillDays}, webhookCommits=${triggerCommits}`
  );

  for (const repo of repos) {
    try {
      const count = await collectRepository({
        repoPath: repo.localPath,
        projectName: repo.name,
        projectKey: repo.key,
        repoUrl: repo.repoUrl,
        config,
        skipFetch: config.source !== "filesystem"
      });
      totalCommits += count;
    } catch (error) {
      console.error(`Failed repo=${repo.localPath}`, error);
    }
  }

  console.log(`Collector cycle completed. totalCommits=${totalCommits}`);
}

async function main() {
  const config = loadConfig();
  console.log("Collector config:", {
    ...config,
    providerToken: config.providerToken ? "***" : ""
  });

  await runCycle(config);

  if (config.runOnce) {
    await pool.end();
    return;
  }

  setInterval(() => {
    runCycle(config).catch((error) => console.error("Collector cycle failed", error));
  }, config.pollIntervalSeconds * 1000);
}

main().catch(async (error) => {
  console.error(error);
  await pool.end();
  process.exitCode = 1;
});
