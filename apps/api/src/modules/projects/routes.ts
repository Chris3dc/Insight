import { listBranches, listProjects } from "@git-insight/db";
import type { FastifyInstance } from "fastify";
import { z } from "zod";

const listBranchesSchema = z.object({
  projectId: z.coerce.number().int().optional()
});

export async function registerProjectRoutes(app: FastifyInstance) {
  app.get("/projects", async () => {
    const projects = await listProjects();
    return { projects };
  });

  app.get("/branches", async (request, reply) => {
    const parsed = listBranchesSchema.safeParse(request.query);
    if (!parsed.success) {
      reply.status(400);
      return {
        error: "Invalid query params",
        details: parsed.error.flatten()
      };
    }

    const branches = await listBranches({
      projectId: parsed.data.projectId
    });
    return { branches };
  });
}
