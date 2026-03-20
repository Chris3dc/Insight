export type LeaderboardItem = {
  memberEmail: string;
  memberName: string;
  totalCommits: number;
  totalFiles: number;
  totalAdditions: number;
  totalDeletions: number;
  activeDays: number;
  score: number;
};

export type DailyStatItem = {
  statDate: string;
  memberEmail: string;
  memberName: string;
  commitCount: number;
  totalFiles: number;
  totalAdditions: number;
  totalDeletions: number;
};

export type ProjectItem = {
  id: number;
  key: string;
  name: string;
  repoUrl: string | null;
};

export type BranchItem = {
  id: number;
  projectId: number;
  name: string;
  remoteName: string;
  lastSeenAt: string;
  lastScannedAt: string | null;
  lastScannedSha: string | null;
};

export type ProjectStatItem = {
  projectId: number;
  projectName: string;
  totalCommits: number;
  totalFiles: number;
  totalAdditions: number;
  totalDeletions: number;
  activeMembers: number;
  activeDays: number;
  lastCommitAt: string;
};

export type EvolutionSummary = {
  totalCommits: number;
  totalFiles: number;
  totalAdditions: number;
  totalDeletions: number;
  activeMembers: number;
  activePeriods: number;
  firstCommitAt: string | null;
  lastCommitAt: string | null;
};

export type EvolutionPeriodItem = {
  period: string;
  totalCommits: number;
  totalFiles: number;
  totalAdditions: number;
  totalDeletions: number;
  activeMembers: number;
};

export type EvolutionMemberItem = {
  memberEmail: string;
  memberName: string;
  totalCommits: number;
  totalFiles: number;
  totalAdditions: number;
  totalDeletions: number;
  activePeriods: number;
};

export type EvolutionMemberPeriodItem = {
  period: string;
  memberEmail: string;
  memberName: string;
  totalCommits: number;
  totalFiles: number;
  totalAdditions: number;
  totalDeletions: number;
};

export type MemberEvolutionSummary = {
  memberEmail: string;
  memberName: string;
  totalCommits: number;
  totalFiles: number;
  totalAdditions: number;
  totalDeletions: number;
  activePeriods: number;
  firstCommitAt: string | null;
  lastCommitAt: string | null;
};

export type MemberEvolutionPeriodItem = {
  period: string;
  totalCommits: number;
  totalFiles: number;
  totalAdditions: number;
  totalDeletions: number;
};

export type RealtimeProjectItem = {
  key: string;
  name: string;
  path: string;
  remoteUrl: string | null;
};

export type RealtimeMemberItem = {
  memberEmail: string;
  memberName: string;
  totalCommits: number;
  totalFiles: number;
  totalAdditions: number;
  totalDeletions: number;
  activeDays: number;
  score: number;
};

export type RealtimeTrendItem = {
  date: string;
  commits: number;
  lines: number;
};

export type RealtimeStatsResponse = TimeRangeResponse & {
  project: RealtimeProjectItem;
  summary: {
    totalCommits: number;
    totalFiles: number;
    totalAdditions: number;
    totalDeletions: number;
    activeMembers: number;
    activeDays: number;
  };
  members: RealtimeMemberItem[];
  trend: RealtimeTrendItem[];
};

function apiBaseUrl() {
  return process.env.NEXT_PUBLIC_API_BASE_URL ?? "http://localhost:4000";
}

type TimeRangeResponse = {
  periodLabel: string;
  from: string;
  to: string;
  days: number;
};

type LeaderboardResponse = TimeRangeResponse & {
  leaderboard: LeaderboardItem[];
};

type DailyResponse = TimeRangeResponse & {
  rows: DailyStatItem[];
};

type ProjectResponse = {
  projects: ProjectItem[];
};

type BranchResponse = {
  branches: BranchItem[];
};

type ProjectStatsResponse = TimeRangeResponse & {
  projects: ProjectStatItem[];
};

type EvolutionResponse = TimeRangeResponse & {
  groupBy: "daily" | "weekly" | "monthly" | "yearly";
  summary: EvolutionSummary;
  periods: EvolutionPeriodItem[];
  members: EvolutionMemberItem[];
  memberPeriods: EvolutionMemberPeriodItem[];
};

type MemberEvolutionResponse = TimeRangeResponse & {
  groupBy: "daily" | "weekly" | "monthly" | "yearly";
  rank: number | null;
  score: number | null;
  summary: MemberEvolutionSummary;
  periods: MemberEvolutionPeriodItem[];
};

type RealtimeProjectsResponse = {
  projects: RealtimeProjectItem[];
};

async function requestJson<T>(path: string): Promise<T> {
  const response = await fetch(`${apiBaseUrl()}${path}`, {
    method: "GET",
    cache: "no-store"
  });

  if (!response.ok) {
    const body = await response.text().catch(() => "");
    throw new Error(`API ${response.status}: ${body || response.statusText}`);
  }

  return (await response.json()) as T;
}

export async function fetchProjects(): Promise<ProjectItem[]> {
  const payload = await requestJson<ProjectResponse>("/projects");
  return payload.projects;
}

export async function fetchBranches(args: {
  projectId?: number;
}): Promise<BranchItem[]> {
  const query = new URLSearchParams();
  if (args.projectId !== undefined) {
    query.set("projectId", String(args.projectId));
  }
  const path = query.size > 0 ? `/branches?${query.toString()}` : "/branches";
  const payload = await requestJson<BranchResponse>(path);
  return payload.branches.map((branch) => ({
    ...branch,
    id: Number(branch.id),
    projectId: Number(branch.projectId)
  }));
}

export async function fetchLeaderboard(args: {
  days?: number;
  from?: string | Date;
  to?: string | Date;
  projectId?: number;
  branchId?: number;
  full?: boolean;
}): Promise<LeaderboardResponse> {
  const query = new URLSearchParams();
  if (args.days !== undefined) {
    query.set("days", String(args.days));
  }
  if (args.from !== undefined) {
    const from = args.from instanceof Date ? args.from : new Date(args.from);
    query.set("from", from.toISOString());
  }
  if (args.to !== undefined) {
    const to = args.to instanceof Date ? args.to : new Date(args.to);
    query.set("to", to.toISOString());
  }
  if (args.projectId !== undefined) {
    query.set("projectId", String(args.projectId));
  }
  if (args.branchId !== undefined) {
    query.set("branchId", String(args.branchId));
  }
  if (args.full !== undefined) {
    query.set("full", String(args.full));
  }

  return requestJson<LeaderboardResponse>(`/stats/leaderboard?${query.toString()}`);
}

export async function fetchDailyStats(args: {
  days: number;
  projectId?: number;
  branchId?: number;
  full?: boolean;
}): Promise<DailyResponse> {
  const query = new URLSearchParams();
  query.set("days", String(args.days));
  if (args.projectId !== undefined) {
    query.set("projectId", String(args.projectId));
  }
  if (args.branchId !== undefined) {
    query.set("branchId", String(args.branchId));
  }
  if (args.full !== undefined) {
    query.set("full", String(args.full));
  }

  return requestJson<DailyResponse>(`/stats/daily?${query.toString()}`);
}

export async function fetchProjectStats(args: {
  days: number;
  projectId?: number;
  branchId?: number;
  full?: boolean;
}): Promise<ProjectStatsResponse> {
  const query = new URLSearchParams();
  query.set("days", String(args.days));
  if (args.projectId !== undefined) {
    query.set("projectId", String(args.projectId));
  }
  if (args.branchId !== undefined) {
    query.set("branchId", String(args.branchId));
  }
  if (args.full !== undefined) {
    query.set("full", String(args.full));
  }
  return requestJson<ProjectStatsResponse>(`/stats/projects?${query.toString()}`);
}

export async function fetchEvolutionStats(args: {
  projectId: number;
  days?: number;
  branchId?: number;
  groupBy?: "daily" | "weekly" | "monthly" | "yearly";
  full?: boolean;
}): Promise<EvolutionResponse> {
  const query = new URLSearchParams();
  query.set("projectId", String(args.projectId));
  if (args.days !== undefined) {
    query.set("days", String(args.days));
  }
  if (args.branchId !== undefined) {
    query.set("branchId", String(args.branchId));
  }
  if (args.groupBy !== undefined) {
    query.set("groupBy", args.groupBy);
  }
  if (args.full !== undefined) {
    query.set("full", String(args.full));
  }
  return requestJson<EvolutionResponse>(`/stats/evolution?${query.toString()}`);
}

export async function fetchMemberEvolutionStats(args: {
  projectId: number;
  memberEmail: string;
  days?: number;
  branchId?: number;
  groupBy?: "daily" | "weekly" | "monthly" | "yearly";
  full?: boolean;
}): Promise<MemberEvolutionResponse> {
  const query = new URLSearchParams();
  query.set("projectId", String(args.projectId));
  query.set("memberEmail", args.memberEmail);
  if (args.days !== undefined) {
    query.set("days", String(args.days));
  }
  if (args.branchId !== undefined) {
    query.set("branchId", String(args.branchId));
  }
  if (args.groupBy !== undefined) {
    query.set("groupBy", args.groupBy);
  }
  if (args.full !== undefined) {
    query.set("full", String(args.full));
  }
  return requestJson<MemberEvolutionResponse>(`/stats/member-evolution?${query.toString()}`);
}

export async function fetchRealtimeProjects(): Promise<RealtimeProjectItem[]> {
  const payload = await requestJson<RealtimeProjectsResponse>("/realtime/projects");
  return payload.projects;
}

export async function fetchRealtimeMemberStats(args: {
  projectKey: string;
  days: number;
}): Promise<RealtimeStatsResponse> {
  const query = new URLSearchParams();
  query.set("projectKey", args.projectKey);
  query.set("days", String(args.days));
  return requestJson<RealtimeStatsResponse>(`/realtime/member-stats?${query.toString()}`);
}
