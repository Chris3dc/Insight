"use client";

import { useEffect, useMemo, useState } from "react";
import {
  type BranchItem,
  type EvolutionMemberItem,
  type EvolutionMemberPeriodItem,
  type EvolutionPeriodItem,
  type EvolutionSummary,
  fetchBranches,
  fetchEvolutionStats,
  fetchLeaderboard,
  fetchMemberEvolutionStats,
  fetchProjects,
  type LeaderboardItem,
  type MemberEvolutionPeriodItem as MemberEvolutionSeriesPeriodItem,
  type MemberEvolutionSummary,
  type ProjectItem
} from "../lib/api";
import { ContributionDonut, EvolutionLineChart, MemberTrendChart } from "../components/evolution-charts";

const quickDays = [30, 90, 180, 365, 730] as const;
const scoreQuickDays = [7, 14, 30, 90] as const;
const memberSeriesColors = ["#8ad8ff", "#f9b870", "#8df7b3", "#f3a6ff", "#ff8f9c", "#b9b2ff"];

type GroupBy = "daily" | "weekly" | "monthly" | "yearly";

function formatNumber(value: number) {
  return Intl.NumberFormat("zh-CN").format(value);
}

function formatDate(value: string | null) {
  if (!value) {
    return "-";
  }
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) {
    return value;
  }
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, "0")}-${String(
    date.getDate()
  ).padStart(2, "0")}`;
}

function sumChangedLines(item: { totalAdditions: number; totalDeletions: number }) {
  return item.totalAdditions + item.totalDeletions;
}

function normalizeMemberName(name: string, email: string) {
  const safeName = name.trim();
  return safeName.length > 0 ? safeName : email;
}

export default function HomePage() {
  const [projects, setProjects] = useState<ProjectItem[]>([]);
  const [branches, setBranches] = useState<BranchItem[]>([]);
  const [projectId, setProjectId] = useState<string>("");
  const [branchId, setBranchId] = useState<string>("all");
  const [groupBy, setGroupBy] = useState<GroupBy>("monthly");
  const [fullCycle, setFullCycle] = useState<boolean>(true);
  const [days, setDays] = useState<number>(365);
  const [scoreWindowDays, setScoreWindowDays] = useState<number>(30);

  const [loading, setLoading] = useState<boolean>(true);
  const [error, setError] = useState<string>("");
  const [periodLabel, setPeriodLabel] = useState<string>("完整周期");
  const [scorePeriodLabel, setScorePeriodLabel] = useState<string>("最近 30 天");

  const [summary, setSummary] = useState<EvolutionSummary | null>(null);
  const [periods, setPeriods] = useState<EvolutionPeriodItem[]>([]);
  const [members, setMembers] = useState<EvolutionMemberItem[]>([]);
  const [memberPeriods, setMemberPeriods] = useState<EvolutionMemberPeriodItem[]>([]);
  const [leaderboard, setLeaderboard] = useState<LeaderboardItem[]>([]);
  const [selectedMemberEmail, setSelectedMemberEmail] = useState<string>("");
  const [memberDetailLoading, setMemberDetailLoading] = useState<boolean>(false);
  const [memberDetailError, setMemberDetailError] = useState<string>("");
  const [memberDetailSummary, setMemberDetailSummary] = useState<MemberEvolutionSummary | null>(null);
  const [memberDetailPeriods, setMemberDetailPeriods] = useState<MemberEvolutionSeriesPeriodItem[]>([]);
  const [memberDetailScore, setMemberDetailScore] = useState<number | null>(null);
  const [memberDetailRank, setMemberDetailRank] = useState<number | null>(null);

  useEffect(() => {
    let cancelled = false;

    async function loadProjects() {
      try {
        const list = await fetchProjects();
        if (cancelled) {
          return;
        }
        setProjects(list);
        if (!projectId && list.length > 0) {
          setProjectId(String(list[0].id));
        }
      } catch (loadError) {
        if (cancelled) {
          return;
        }
        setError(loadError instanceof Error ? loadError.message : "项目加载失败");
      }
    }

    loadProjects().catch(() => undefined);
    return () => {
      cancelled = true;
    };
  }, []);

  useEffect(() => {
    let cancelled = false;

    async function loadBranches() {
      if (!projectId) {
        setBranches([]);
        setBranchId("all");
        return;
      }

      try {
        const list = await fetchBranches({
          projectId: Number(projectId)
        });
        if (cancelled) {
          return;
        }
        setBranches(list);
        setBranchId((prev) =>
          prev !== "all" && list.some((branch) => String(branch.id) === prev) ? prev : "all"
        );
      } catch {
        if (cancelled) {
          return;
        }
        setBranches([]);
        setBranchId("all");
      }
    }

    loadBranches().catch(() => undefined);
    return () => {
      cancelled = true;
    };
  }, [projectId]);

  useEffect(() => {
    let cancelled = false;

    async function loadDashboard() {
      if (!projectId) {
        return;
      }

      setLoading(true);
      setError("");

      try {
        const selectedProjectId = Number(projectId);
        const selectedBranchId = branchId === "all" ? undefined : Number(branchId);
        const scoreTo = new Date();
        const scoreFrom = new Date(scoreTo);
        scoreFrom.setUTCDate(scoreFrom.getUTCDate() - scoreWindowDays);

        const [evolution, board] = await Promise.all([
          fetchEvolutionStats({
            projectId: selectedProjectId,
            branchId: selectedBranchId,
            groupBy,
            full: fullCycle,
            days: fullCycle ? undefined : days
          }),
          fetchLeaderboard({
            from: scoreFrom,
            to: scoreTo,
            projectId: selectedProjectId,
            branchId: selectedBranchId,
            full: false
          })
        ]);

        if (cancelled) {
          return;
        }

        setPeriodLabel(evolution.periodLabel);
        setSummary(evolution.summary);
        setPeriods(evolution.periods);
        setMembers(evolution.members);
        setMemberPeriods(evolution.memberPeriods);
        setLeaderboard(board.leaderboard);
        setScorePeriodLabel(
          `${scoreFrom.toISOString().slice(0, 10)} ~ ${scoreTo.toISOString().slice(0, 10)} (${scoreWindowDays}天)`
        );
        setSelectedMemberEmail((previous) => {
          if (previous && board.leaderboard.some((item) => item.memberEmail === previous)) {
            return previous;
          }
          return board.leaderboard[0]?.memberEmail ?? "";
        });
      } catch (loadError) {
        if (cancelled) {
          return;
        }
        setError(loadError instanceof Error ? loadError.message : "看板加载失败");
        setSummary(null);
        setPeriods([]);
        setMembers([]);
        setMemberPeriods([]);
        setLeaderboard([]);
        setSelectedMemberEmail("");
      } finally {
        if (!cancelled) {
          setLoading(false);
        }
      }
    }

    loadDashboard().catch(() => undefined);
    return () => {
      cancelled = true;
    };
  }, [projectId, branchId, groupBy, fullCycle, days, scoreWindowDays]);

  useEffect(() => {
    let cancelled = false;

    async function loadMemberDetail() {
      if (!projectId || !selectedMemberEmail) {
        setMemberDetailSummary(null);
        setMemberDetailPeriods([]);
        setMemberDetailScore(null);
        setMemberDetailRank(null);
        setMemberDetailError("");
        return;
      }

      setMemberDetailLoading(true);
      setMemberDetailError("");

      try {
        const selectedProjectId = Number(projectId);
        const selectedBranchId = branchId === "all" ? undefined : Number(branchId);
        const detail = await fetchMemberEvolutionStats({
          projectId: selectedProjectId,
          memberEmail: selectedMemberEmail,
          branchId: selectedBranchId,
          groupBy,
          full: fullCycle,
          days: fullCycle ? undefined : days
        });

        if (cancelled) {
          return;
        }

        setMemberDetailSummary(detail.summary);
        setMemberDetailPeriods(detail.periods);
        setMemberDetailScore(detail.score);
        setMemberDetailRank(detail.rank);
      } catch (loadError) {
        if (cancelled) {
          return;
        }
        setMemberDetailSummary(null);
        setMemberDetailPeriods([]);
        setMemberDetailScore(null);
        setMemberDetailRank(null);
        setMemberDetailError(loadError instanceof Error ? loadError.message : "成员钻取加载失败");
      } finally {
        if (!cancelled) {
          setMemberDetailLoading(false);
        }
      }
    }

    loadMemberDetail().catch(() => undefined);
    return () => {
      cancelled = true;
    };
  }, [projectId, branchId, groupBy, fullCycle, days, selectedMemberEmail]);

  const selectedProject = useMemo(
    () => projects.find((item) => String(item.id) === projectId) ?? null,
    [projects, projectId]
  );

  const totalChangedLines = useMemo(
    () => (summary ? summary.totalAdditions + summary.totalDeletions : 0),
    [summary]
  );

  const evolutionPoints = useMemo(
    () =>
      periods.map((item) => ({
        label: item.period,
        changedLines: sumChangedLines(item),
        commits: item.totalCommits,
        activeMembers: item.activeMembers
      })),
    [periods]
  );

  const topMembersByLines = useMemo(() => {
    return [...members]
      .sort((a, b) => sumChangedLines(b) - sumChangedLines(a))
      .slice(0, Math.min(6, members.length));
  }, [members]);

  const memberTrendSeries = useMemo(() => {
    if (periods.length === 0 || topMembersByLines.length === 0) {
      return [] as Array<{ member: string; color: string; values: number[] }>;
    }

    const memberIndex = new Map<string, number>();
    topMembersByLines.forEach((member, index) => {
      memberIndex.set(member.memberEmail, index);
    });

    const periodIndex = new Map<string, number>();
    periods.forEach((item, index) => {
      periodIndex.set(item.period, index);
    });

    const rawSeries = topMembersByLines.map((member) => ({
      member: normalizeMemberName(member.memberName, member.memberEmail),
      color: memberSeriesColors[0],
      values: new Array(periods.length).fill(0)
    }));

    memberPeriods.forEach((item) => {
      const mIndex = memberIndex.get(item.memberEmail);
      const pIndex = periodIndex.get(item.period);
      if (mIndex === undefined || pIndex === undefined) {
        return;
      }
      rawSeries[mIndex].values[pIndex] += item.totalAdditions + item.totalDeletions;
    });

    return rawSeries.map((item, index) => ({
      ...item,
      color: memberSeriesColors[index % memberSeriesColors.length]
    }));
  }, [periods, topMembersByLines, memberPeriods]);

  const contributionDonutSlices = useMemo(
    () =>
      topMembersByLines.map((member, index) => ({
        label: normalizeMemberName(member.memberName, member.memberEmail),
        value: sumChangedLines(member),
        color: memberSeriesColors[index % memberSeriesColors.length]
      })),
    [topMembersByLines]
  );

  const memberDetailPoints = useMemo(
    () =>
      memberDetailPeriods.map((item) => ({
        label: item.period,
        changedLines: item.totalAdditions + item.totalDeletions,
        commits: item.totalCommits,
        activeMembers: 1
      })),
    [memberDetailPeriods]
  );

  return (
    <main className="dashboard-root">
      <section className="hero-panel">
        <div>
          <h1 className="page-title">Project Evolution Atlas</h1>
          <p className="page-subtitle">
            {selectedProject ? selectedProject.name : "请选择项目"} · {branchId === "all" ? "全部分支" : "指定分支"} · {periodLabel}
          </p>
        </div>

        <div className="control-row">
          <label className="select-wrap">
            项目
            <select value={projectId} onChange={(event) => setProjectId(event.target.value)}>
              {projects.length === 0 ? <option value="">暂无项目</option> : null}
              {projects.map((project) => (
                <option key={project.id} value={String(project.id)}>
                  {project.name}
                </option>
              ))}
            </select>
          </label>

          <label className="select-wrap">
            分支
            <select value={branchId} onChange={(event) => setBranchId(event.target.value)} disabled={!projectId}>
              <option value="all">全部分支</option>
              {branches.map((branch) => (
                <option key={branch.id} value={String(branch.id)}>
                  {branch.name}
                </option>
              ))}
            </select>
          </label>

          <label className="select-wrap">
            粒度
            <select value={groupBy} onChange={(event) => setGroupBy(event.target.value as GroupBy)}>
              <option value="daily">按天</option>
              <option value="weekly">按周</option>
              <option value="monthly">按月</option>
              <option value="yearly">按年</option>
            </select>
          </label>

          <label className="checkbox-wrap">
            <input type="checkbox" checked={fullCycle} onChange={(event) => setFullCycle(event.target.checked)} />
            完整周期
          </label>

          {!fullCycle ? (
            <label className="select-wrap">
              窗口（天）
              <input
                className="days-input"
                type="number"
                min={1}
                max={3650}
                value={days}
                onChange={(event) => {
                  const next = Number(event.target.value);
                  if (!Number.isNaN(next)) {
                    setDays(Math.max(1, Math.min(3650, next)));
                  }
                }}
              />
            </label>
          ) : null}
        </div>
      </section>

      {!fullCycle ? (
        <section className="chip-row">
          {quickDays.map((value) => (
            <button key={value} className={`chip ${days === value ? "active" : ""}`} onClick={() => setDays(value)}>
              最近 {value} 天
            </button>
          ))}
        </section>
      ) : null}

      {error ? <section className="status-panel error">接口异常：{error}</section> : null}
      {loading ? <section className="status-panel">数据加载中...</section> : null}

      <section className="summary-grid">
        <article className="metric-card">
          <div className="metric-label">提交总数</div>
          <div className="metric-value">{formatNumber(summary?.totalCommits ?? 0)}</div>
        </article>
        <article className="metric-card">
          <div className="metric-label">改动行数</div>
          <div className="metric-value">{formatNumber(totalChangedLines)}</div>
        </article>
        <article className="metric-card">
          <div className="metric-label">活跃成员</div>
          <div className="metric-value">{formatNumber(summary?.activeMembers ?? 0)}</div>
        </article>
        <article className="metric-card">
          <div className="metric-label">活跃周期</div>
          <div className="metric-value">{formatNumber(summary?.activePeriods ?? 0)}</div>
        </article>
      </section>

      <section className="insight-grid">
        <article className="panel trend-panel">
          <div className="panel-head">
            <h2>项目代码演进趋势</h2>
            <span className="panel-note">改动行数与提交次数</span>
          </div>
          <EvolutionLineChart points={evolutionPoints} />
        </article>

        <article className="panel">
          <div className="panel-head">
            <h2>成员贡献占比</h2>
            <span className="panel-note">按改动行数 Top6</span>
          </div>
          <ContributionDonut title="Member share" slices={contributionDonutSlices} />
        </article>
      </section>

      <section className="panel">
        <div className="panel-head">
          <h2>成员贡献演进</h2>
          <span className="panel-note">Top6 成员在各周期的改动行数</span>
        </div>
        <MemberTrendChart
          periods={periods.map((item) => item.period)}
          series={memberTrendSeries}
        />
      </section>

      <section className="panel">
        <div className="panel-head">
          <h2>成员生命周期钻取</h2>
          <span className="panel-note">点击榜单行或下拉选择成员</span>
        </div>

        <div className="control-row">
          <label className="select-wrap">
            成员
            <select
              value={selectedMemberEmail}
              onChange={(event) => setSelectedMemberEmail(event.target.value)}
              disabled={leaderboard.length === 0}
            >
              {leaderboard.length === 0 ? <option value="">暂无成员</option> : null}
              {leaderboard.map((item) => (
                <option key={item.memberEmail} value={item.memberEmail}>
                  {normalizeMemberName(item.memberName, item.memberEmail)}
                </option>
              ))}
            </select>
          </label>
        </div>

        {memberDetailError ? <p className="empty-state">成员钻取加载失败：{memberDetailError}</p> : null}
        {memberDetailLoading ? <p className="empty-state">成员钻取数据加载中...</p> : null}

        {!memberDetailLoading && memberDetailSummary ? (
          <>
            <div className="evolution-summary">
              <span>成员：{normalizeMemberName(memberDetailSummary.memberName, memberDetailSummary.memberEmail)}</span>
              <span>提交：{formatNumber(memberDetailSummary.totalCommits)}</span>
              <span>改动行：{formatNumber(memberDetailSummary.totalAdditions + memberDetailSummary.totalDeletions)}</span>
              <span>活跃周期：{formatNumber(memberDetailSummary.activePeriods)}</span>
              <span>评分：{memberDetailScore === null ? "-" : memberDetailScore.toFixed(1)}</span>
              <span>排名：{memberDetailRank === null ? "-" : `#${memberDetailRank}`}</span>
            </div>
            <EvolutionLineChart points={memberDetailPoints} />
          </>
        ) : null}
      </section>

      <section className="insight-grid">
        <article className="panel">
          <div className="panel-head">
            <h2>成员评分榜</h2>
            <span className="panel-note">评分窗口：{scorePeriodLabel}</span>
          </div>
          <div className="score-window-row">
            {scoreQuickDays.map((value) => (
              <button
                key={value}
                className={`chip ${scoreWindowDays === value ? "active" : ""}`}
                onClick={() => setScoreWindowDays(value)}
              >
                最近 {value} 天
              </button>
            ))}
            <label className="select-wrap score-window-input">
              自定义天数
              <input
                className="days-input"
                type="number"
                min={1}
                max={3650}
                value={scoreWindowDays}
                onChange={(event) => {
                  const next = Number(event.target.value);
                  if (!Number.isNaN(next)) {
                    setScoreWindowDays(Math.max(1, Math.min(3650, next)));
                  }
                }}
              />
            </label>
          </div>
          <table className="table">
            <thead>
              <tr>
                <th>排名</th>
                <th>成员</th>
                <th>提交</th>
                <th>文件</th>
                <th>新增</th>
                <th>删除</th>
                <th>活跃天</th>
                <th>评分</th>
              </tr>
            </thead>
            <tbody>
              {leaderboard.length === 0 ? (
                <tr>
                  <td colSpan={8}>当前筛选条件没有成员数据。</td>
                </tr>
              ) : (
                leaderboard.map((item, index) => (
                  <tr
                    key={item.memberEmail}
                    className={selectedMemberEmail === item.memberEmail ? "row-active" : "row-clickable"}
                    onClick={() => setSelectedMemberEmail(item.memberEmail)}
                  >
                    <td>#{index + 1}</td>
                    <td>
                      <div className="member-name">{normalizeMemberName(item.memberName, item.memberEmail)}</div>
                      <small>{item.memberEmail}</small>
                    </td>
                    <td>{formatNumber(item.totalCommits)}</td>
                    <td>{formatNumber(item.totalFiles)}</td>
                    <td>{formatNumber(item.totalAdditions)}</td>
                    <td>{formatNumber(item.totalDeletions)}</td>
                    <td>{formatNumber(item.activeDays)}</td>
                    <td>
                      <span className={`tag ${item.score < 50 ? "warn" : ""}`}>{item.score.toFixed(1)}</span>
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </article>

        <article className="panel">
          <div className="panel-head">
            <h2>周期明细</h2>
            <span className="panel-note">
              首次提交 {formatDate(summary?.firstCommitAt ?? null)} · 最新提交 {formatDate(summary?.lastCommitAt ?? null)}
            </span>
          </div>

          <table className="table">
            <thead>
              <tr>
                <th>周期</th>
                <th>提交</th>
                <th>成员</th>
                <th>文件</th>
                <th>改动行数</th>
              </tr>
            </thead>
            <tbody>
              {periods.length === 0 ? (
                <tr>
                  <td colSpan={5}>当前筛选条件没有周期数据。</td>
                </tr>
              ) : (
                periods.map((item) => (
                  <tr key={item.period}>
                    <td>{item.period}</td>
                    <td>{formatNumber(item.totalCommits)}</td>
                    <td>{formatNumber(item.activeMembers)}</td>
                    <td>{formatNumber(item.totalFiles)}</td>
                    <td>{formatNumber(sumChangedLines(item))}</td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </article>
      </section>
    </main>
  );
}
