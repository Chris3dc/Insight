import {
  queryDailyStats,
  queryEvolutionStats,
  queryLeaderboard,
  queryMemberEvolutionStats,
  queryProjectStats
} from "@git-insight/db";
import type { FastifyInstance } from "fastify";
import { z } from "zod";

const dailyQuerySchema = z.object({
  from: z.coerce.date().optional(),
  to: z.coerce.date().optional(),
  days: z.coerce.number().int().min(1).max(3650).optional(),
  full: z.coerce.boolean().optional(),
  projectId: z.coerce.number().int().optional(),
  branchId: z.coerce.number().int().optional()
});

const leaderboardQuerySchema = z.object({
  period: z.enum(["daily", "weekly", "monthly", "yearly"]).optional(),
  from: z.coerce.date().optional(),
  to: z.coerce.date().optional(),
  days: z.coerce.number().int().min(1).max(3650).optional(),
  full: z.coerce.boolean().optional(),
  projectId: z.coerce.number().int().optional(),
  branchId: z.coerce.number().int().optional()
});

const projectStatsQuerySchema = z.object({
  from: z.coerce.date().optional(),
  to: z.coerce.date().optional(),
  days: z.coerce.number().int().min(1).max(3650).optional(),
  full: z.coerce.boolean().optional(),
  period: z.enum(["daily", "weekly", "monthly", "yearly"]).optional(),
  projectId: z.coerce.number().int().optional(),
  branchId: z.coerce.number().int().optional()
});

const evolutionQuerySchema = z.object({
  from: z.coerce.date().optional(),
  to: z.coerce.date().optional(),
  days: z.coerce.number().int().min(1).max(3650).optional(),
  full: z.coerce.boolean().optional(),
  projectId: z.coerce.number().int(),
  branchId: z.coerce.number().int().optional(),
  groupBy: z.enum(["daily", "weekly", "monthly", "yearly"]).optional()
});

const memberEvolutionQuerySchema = z.object({
  from: z.coerce.date().optional(),
  to: z.coerce.date().optional(),
  days: z.coerce.number().int().min(1).max(3650).optional(),
  full: z.coerce.boolean().optional(),
  projectId: z.coerce.number().int(),
  branchId: z.coerce.number().int().optional(),
  groupBy: z.enum(["daily", "weekly", "monthly", "yearly"]).optional(),
  memberEmail: z.string().min(1)
});

function periodToDays(period: "daily" | "weekly" | "monthly" | "yearly" | undefined) {
  if (period === "daily") {
    return 1;
  }
  if (period === "monthly") {
    return 30;
  }
  if (period === "yearly") {
    return 365;
  }
  return 7;
}

function resolveRange(input: {
  from?: Date;
  to?: Date;
  days?: number;
  period?: "daily" | "weekly" | "monthly" | "yearly";
  full?: boolean;
}) {
  if (input.from && input.to) {
    const from = new Date(input.from);
    const to = new Date(input.to);
    const diffMs = to.getTime() - from.getTime();
    const days = Math.max(1, Math.ceil(diffMs / (24 * 60 * 60 * 1000)));
    return {
      from,
      to,
      label: `最近 ${days} 天`,
      days
    };
  }

  if (input.full) {
    const to = input.to ? new Date(input.to) : new Date();
    const from = input.from ? new Date(input.from) : new Date("1970-01-01T00:00:00.000Z");
    const diffMs = to.getTime() - from.getTime();
    const days = Math.max(1, Math.ceil(diffMs / (24 * 60 * 60 * 1000)));

    return {
      from,
      to,
      label: "完整周期",
      days
    };
  }

  const days = input.days ?? periodToDays(input.period);
  const to = input.to ? new Date(input.to) : new Date();
  const from = new Date(to);
  from.setUTCDate(from.getUTCDate() - days);

  return {
    from,
    to,
    label: `最近 ${days} 天`,
    days
  };
}

export async function registerStatsRoutes(app: FastifyInstance) {
  app.get("/stats/daily", async (request, reply) => {
    const parsed = dailyQuerySchema.safeParse(request.query);
    if (!parsed.success) {
      reply.status(400);
      return {
        error: "Invalid query params",
        details: parsed.error.flatten()
      };
    }

    const range = resolveRange({
      from: parsed.data.from,
      to: parsed.data.to,
      days: parsed.data.days,
      full: parsed.data.full,
      period: "weekly"
    });

    const rows = await queryDailyStats({
      from: range.from,
      to: range.to,
      projectId: parsed.data.projectId,
      branchId: parsed.data.branchId
    });

    return {
      periodLabel: range.label,
      from: range.from,
      to: range.to,
      days: range.days,
      rows
    };
  });

  app.get("/stats/leaderboard", async (request, reply) => {
    const parsed = leaderboardQuerySchema.safeParse(request.query);
    if (!parsed.success) {
      reply.status(400);
      return {
        error: "Invalid query params",
        details: parsed.error.flatten()
      };
    }

    const range = resolveRange({
      from: parsed.data.from,
      to: parsed.data.to,
      days: parsed.data.days,
      full: parsed.data.full,
      period: parsed.data.period ?? "weekly"
    });

    const leaderboard = await queryLeaderboard({
      from: range.from,
      to: range.to,
      projectId: parsed.data.projectId,
      branchId: parsed.data.branchId
    });

    return {
      periodLabel: range.label,
      from: range.from,
      to: range.to,
      days: range.days,
      leaderboard
    };
  });

  app.get("/stats/projects", async (request, reply) => {
    const parsed = projectStatsQuerySchema.safeParse(request.query);
    if (!parsed.success) {
      reply.status(400);
      return {
        error: "Invalid query params",
        details: parsed.error.flatten()
      };
    }

    const range = resolveRange({
      from: parsed.data.from,
      to: parsed.data.to,
      days: parsed.data.days,
      full: parsed.data.full,
      period: parsed.data.period ?? "weekly"
    });

    const projects = await queryProjectStats({
      from: range.from,
      to: range.to,
      projectId: parsed.data.projectId,
      branchId: parsed.data.branchId
    });

    return {
      periodLabel: range.label,
      from: range.from,
      to: range.to,
      days: range.days,
      projects
    };
  });

  app.get("/stats/evolution", async (request, reply) => {
    const parsed = evolutionQuerySchema.safeParse(request.query);
    if (!parsed.success) {
      reply.status(400);
      return {
        error: "Invalid query params",
        details: parsed.error.flatten()
      };
    }

    const groupBy = parsed.data.groupBy ?? "weekly";
    const range = resolveRange({
      from: parsed.data.from,
      to: parsed.data.to,
      days: parsed.data.days,
      full: parsed.data.full,
      period: groupBy
    });

    const evolution = await queryEvolutionStats({
      from: range.from,
      to: range.to,
      projectId: parsed.data.projectId,
      branchId: parsed.data.branchId,
      groupBy
    });

    return {
      periodLabel: range.label,
      from: range.from,
      to: range.to,
      days: range.days,
      groupBy,
      ...evolution
    };
  });

  app.get("/stats/member-evolution", async (request, reply) => {
    const parsed = memberEvolutionQuerySchema.safeParse(request.query);
    if (!parsed.success) {
      reply.status(400);
      return {
        error: "Invalid query params",
        details: parsed.error.flatten()
      };
    }

    const groupBy = parsed.data.groupBy ?? "weekly";
    const range = resolveRange({
      from: parsed.data.from,
      to: parsed.data.to,
      days: parsed.data.days,
      full: parsed.data.full,
      period: groupBy
    });

    const [memberEvolution, board] = await Promise.all([
      queryMemberEvolutionStats({
        from: range.from,
        to: range.to,
        groupBy,
        memberEmail: parsed.data.memberEmail,
        projectId: parsed.data.projectId,
        branchId: parsed.data.branchId
      }),
      queryLeaderboard({
        from: range.from,
        to: range.to,
        projectId: parsed.data.projectId,
        branchId: parsed.data.branchId
      })
    ]);

    const rankIndex = board.findIndex((item) => item.memberEmail === parsed.data.memberEmail);
    const rank = rankIndex >= 0 ? rankIndex + 1 : null;
    const score = rankIndex >= 0 ? board[rankIndex].score : null;

    return {
      periodLabel: range.label,
      from: range.from,
      to: range.to,
      days: range.days,
      groupBy,
      rank,
      score,
      ...memberEvolution
    };
  });
}
