export type ProjectRecord = {
  id: number;
  key: string;
  name: string;
  repoUrl: string | null;
};

export type BranchRecord = {
  id: number;
  projectId: number;
  name: string;
  remoteName: string;
  lastSeenAt: Date;
  lastScannedAt: Date | null;
  lastScannedSha: string | null;
};

export type CommitEventInput = {
  projectId: number;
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

export type BranchCommitRefInput = {
  branchId: number;
  projectId: number;
  sha: string;
};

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

export type EvolutionPeriodItem = {
  period: string;
  totalCommits: number;
  totalFiles: number;
  totalAdditions: number;
  totalDeletions: number;
  activeMembers: number;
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

export type EvolutionMemberTotalItem = {
  memberEmail: string;
  memberName: string;
  totalCommits: number;
  totalFiles: number;
  totalAdditions: number;
  totalDeletions: number;
  activePeriods: number;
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

export type EvolutionStats = {
  summary: EvolutionSummary;
  periods: EvolutionPeriodItem[];
  memberPeriods: EvolutionMemberPeriodItem[];
  members: EvolutionMemberTotalItem[];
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

export type MemberEvolutionStats = {
  summary: MemberEvolutionSummary;
  periods: MemberEvolutionPeriodItem[];
};

export type CollectorTriggerRecord = {
  id: number;
  provider: string;
  projectKey: string | null;
  repoUrl: string;
  branch: string | null;
  eventName: string | null;
  payload: unknown | null;
  status: "pending" | "processing" | "processed" | "failed";
  attemptCount: number;
  nextAttemptAt: Date;
  errorMessage: string | null;
  createdAt: Date;
  processedAt: Date | null;
};

export type CollectorTriggerInput = {
  provider: string;
  projectKey?: string | null;
  repoUrl: string;
  branch?: string | null;
  eventName?: string | null;
  payload?: unknown;
};
