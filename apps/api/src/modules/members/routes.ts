import { listMembers } from "@git-insight/db";
import type { FastifyInstance } from "fastify";
import { z } from "zod";

const listMembersSchema = z.object({
  from: z.coerce.date().optional(),
  to: z.coerce.date().optional()
});

export async function registerMemberRoutes(app: FastifyInstance) {
  app.get("/members", async (request, reply) => {
    const parsed = listMembersSchema.safeParse(request.query);
    if (!parsed.success) {
      reply.status(400);
      return {
        error: "Invalid query params",
        details: parsed.error.flatten()
      };
    }

    const now = new Date();
    const from = parsed.data.from ?? new Date(now.getTime() - 7 * 24 * 60 * 60 * 1000);
    const to = parsed.data.to ?? now;

    const members = await listMembers({ from, to });
    return { members };
  });
}
